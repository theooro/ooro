package com.ooro.screenplayer.manage

import android.content.Context
import com.ooro.screenplayer.lastManifestSyncAt
import android.app.ActivityManager
import android.content.pm.PackageInfo
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.StatFs
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import com.ooro.screenplayer.BuildConfig

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

internal const val MANAGEMENT_COMMAND_INTERVAL_MILLIS = 60_000L

/** Device management, run by the player's own worker and command loop. Failures stay in here. */
class ManagementSync(context: Context) {
    private val applicationContext = context.applicationContext
    private val store = ManagementStore(applicationContext)
    private val db by lazy { InstallStateDbProvider.get(applicationContext) }
    private val api = ManagementApi()

    val enrolled: Boolean get() = store.credentials() != null

    /** The cheap part: outstanding commands only. */
    suspend fun commands(): Boolean = guarded { credentials -> pollCommands(applicationContext, credentials, api) }

    /** Commands, inventory heartbeat and any approved application update. */
    suspend fun full(): Boolean = guarded { credentials ->
        // Each part fails on its own: a stuck command or one bad release must not stop the rest.
        isolated { pollCommands(applicationContext, credentials, api) }
        val targets = api.state(credentials)
        api.heartbeat(credentials, inventoryJson(applicationContext), capabilities(applicationContext))
        for (target in targets) isolated { process(credentials, target) }
        // Last, because nothing after it in this pass may use the replaced credential.
        renewManagementCredential(store, credentials, api::rotateCredential)
    }

    /** Asks the server which approved releases are not installed yet. Installing them stays with [full] and its rules. */
    suspend fun updatesAvailable(): Int? {
        if (!enrolled) return null
        var count: Int? = null
        guarded { credentials -> count = api.state(credentials).count { !deploymentWorkDeferred(it.campaignState) && !installedPackageMatches(applicationContext, it.release) } }
        return checkNotNull(count) { "OORO did not answer the update check" }.also { if (it > 0) com.ooro.screenplayer.sync.SyncWorker.enqueueNow(applicationContext) }
    }

    private suspend fun isolated(block: suspend () -> Unit) {
        try { block() } catch (error: kotlinx.coroutines.CancellationException) { throw error }
        catch (error: Exception) {
            if (isCredentialTerminal(error)) throw error
            android.util.Log.w("OoroManage", "management step failed", error)
        }
    }

    /** False means try again later; nothing thrown here may reach playback. */
    private suspend fun guarded(block: suspend (ManagementCredentials) -> Unit): Boolean = withContext(Dispatchers.IO) {
        lock.withLock {
            val credentials = store.credentials() ?: return@withLock true
            try {
                block(credentials); true
            } catch (error: kotlinx.coroutines.CancellationException) {
                throw error
            } catch (error: Throwable) {
                if (isCredentialTerminal(error)) { store.clear(); true }
                else { android.util.Log.w("OoroManage", "management sync failed", error); false }
            }
        }
    }

    private suspend fun process(credentials: ManagementCredentials, target: DeploymentTarget) {
        if (!target.id.matches(Regex("^[0-9a-fA-F-]{36}$")) || !runCatching { java.util.UUID.fromString(target.id) }.isSuccess) return
        if (deploymentWorkDeferred(target.campaignState)) return
        if (!supportsSilentPackageInstall(applicationContext)) {
            val state = db.installStates().get(target.id)
            if (state?.state !in setOf("HEALTHY", "QUARANTINED")) {
                db.installStates().put(InstallStateEntity(target.id, "QUARANTINED", error = "INSTALLER_CAPABILITY_UNAVAILABLE"))
                runCatching {
                    api.report(credentials, target.id, "QUARANTINED", "${target.id}:${target.attemptNumber}:installer-capability-unavailable", JSONObject().put("errorCode", "INSTALLER_CAPABILITY_UNAVAILABLE").put("errorMessage", "Verified Device Owner silent-install capability is unavailable"))
                }.onFailure { if (isCredentialTerminal(it)) store.clear() }
            }
            return
        }
        target.nextAttemptAt?.let { runCatching { java.time.Instant.parse(it) }.getOrNull()?.let { next -> if (next.isAfter(java.time.Instant.now())) return } }
        if (target.release.packageName == applicationContext.packageName && !installedPackageMatches(applicationContext, target.release) && !withinMaintenanceWindow(target.maintenanceWindowStart, target.maintenanceWindowEnd)) return
        // A replaced player reports nothing until it has proved it still works. A build that cannot
        // sync stays unconfirmed on the server; Android allows no downgrade, so recovery is a newer build.
        if (target.release.packageName == applicationContext.packageName && installedPackageMatches(applicationContext, target.release) &&
            !updatedPlayerIsHealthy(applicationContext, applicationContext.packageManager.getPackageInfo(applicationContext.packageName, 0).lastUpdateTime)
        ) return
        validateReleaseMetadata(target.release, android.os.Build.VERSION.SDK_INT)
        val dao = db.installStates(); val existing = dao.get(target.id); val id = "${target.id}:${target.attemptNumber}"
        val retryingLocalFailure = reopensLocalFailureForRetry(existing?.state.orEmpty(), target.state)
        if (target.state == "RETRY_WAIT") {
            api.report(credentials, target.id, "ASSIGNED", "$id:assigned")
            if (retryingLocalFailure) dao.put(InstallStateEntity(target.id, "ASSIGNED", localPath = existing?.localPath))
        }
        if (existing?.state == "HEALTHY") {
            // An earlier version marked this healthy before the server had accepted the report.
            if (target.state == "HEALTH_CHECK" && installedPackageMatches(applicationContext, target.release)) api.report(credentials, target.id, "HEALTHY", "$id:healthy-confirmed", healthyReport(target))
            return
        }
        if (existing?.state in setOf("USER_APPROVAL_REQUIRED", "PENDING_USER_ACTION")) {
            runCatching {
                api.report(credentials, target.id, "PENDING_USER_ACTION", "$id:pending-user-action", JSONObject().put("installerStatus", "PENDING_USER_ACTION").put("installerMessage", existing?.error ?: "User action is required to complete installation"))
            }.onFailure { if (isCredentialTerminal(it)) store.clear() }
            return
        }
        if (existing?.state in setOf("FAILED", "VALIDATION_FAILED") && !retryingLocalFailure) {
            if (target.state == "FAILED" || target.state == "RETRY_WAIT") return
            val errorCode = existing?.error ?: "INSTALL_FAILED"
            runCatching {
                api.report(credentials, target.id, "FAILED", "$id:installer-failed", JSONObject().put("errorCode", errorCode).put("errorMessage", errorCode).put("installerStatus", errorCode))
            }.onFailure { if (isCredentialTerminal(it)) store.clear() }
            return
        }
        if (existing?.state == "INSTALLER_SUCCEEDED") {
            val installedMatches = installedPackageMatches(applicationContext, target.release)
            if (installationConfirmationState(installedMatches) == "INSTALLED_CONFIRMED") {
                dao.put(InstallStateEntity(target.id, installationConfirmationState(installedMatches), existing.sessionId, existing.localPath))
                runCatching { api.report(credentials, target.id, "INSTALLED", "$id:installed", JSONObject().put("installerStatus", "SUCCESS").put("installedVersionCode", target.release.versionCode)) }
                    .onFailure { if (isCredentialTerminal(it)) store.clear() }
            } else {
                dao.put(InstallStateEntity(target.id, installationConfirmationState(installedMatches), existing.sessionId, existing.localPath, error = "INSTALLATION_NOT_CONFIRMED"))
                runCatching { api.report(credentials, target.id, "FAILED", "$id:install-unconfirmed", JSONObject().put("errorCode", "INSTALLATION_NOT_CONFIRMED").put("installerStatus", "FAILED")) }
                    .onFailure { if (isCredentialTerminal(it)) store.clear() }
            }
            return
        }
        if (existing?.state in setOf("INSTALLED_CONFIRMED", "INSTALLED") && target.state in setOf("INSTALLING", "PENDING_USER_ACTION")) {
            runCatching {
                api.report(credentials, target.id, "INSTALLED", "$id:installed", JSONObject().put("installerStatus", "SUCCESS"))
            }.onFailure { if (isCredentialTerminal(it)) store.clear() }
        }
        if (existing?.state in setOf("INSTALLATION_REQUESTED", "INSTALLING")) {
            val sessionInfo = existing?.sessionId?.let { runCatching { applicationContext.packageManager.packageInstaller.getSessionInfo(it) }.getOrNull() }

            if (sessionInfo?.isActive == true) return
            if (installedPackageMatches(applicationContext, target.release)) {
                dao.put(InstallStateEntity(target.id, "INSTALLED_CONFIRMED", existing?.sessionId, existing?.localPath))
                runCatching { api.report(credentials, target.id, "INSTALLED", "$id:recovered-installed", JSONObject().put("installerStatus", "RECOVERED_AFTER_RESTART").put("installedVersionCode", target.release.versionCode)) }.onFailure { if (isCredentialTerminal(it)) store.clear() }
            } else {
                val errorCode = if (sessionInfo == null) "INSTALL_SESSION_MISSING" else "INSTALL_SESSION_INACTIVE"
                dao.put(InstallStateEntity(target.id, "FAILED", existing?.sessionId, existing?.localPath, error = errorCode))
                runCatching { api.report(credentials, target.id, "FAILED", "$id:recovered-failed", JSONObject().put("errorCode", errorCode).put("installerStatus", errorCode)) }.onFailure { if (isCredentialTerminal(it)) store.clear() }
            }
            return
        }
        if (existing == null && installedPackageMatches(applicationContext, target.release)) {
            dao.put(InstallStateEntity(target.id, "HEALTH_CHECK"))
            api.report(credentials, target.id, "HEALTH_CHECK", "$id:already-compliant", JSONObject().put("healthStatus", "HEALTHY").put("installedVersionCode", target.release.versionCode).put("installedCertificateSha256", installedPackageCertificateSha256(applicationContext, target.release.packageName)).put("installerStatus", "ALREADY_COMPLIANT"))
            api.report(credentials, target.id, "HEALTHY", "$id:already-healthy", healthyReport(target))
            dao.put(InstallStateEntity(target.id, "HEALTHY"))
            return
        }
        if (existing?.state in setOf("INSTALLED", "INSTALLED_CONFIRMED", "HEALTH_CHECK")) {
            api.report(credentials, target.id, "HEALTH_CHECK", "$id:health-check")

            val packageInfo = runCatching { applicationContext.packageManager.getPackageInfo(target.release.packageName, 0) }.getOrNull()
            val installedVersion = packageInfo?.let { if (android.os.Build.VERSION.SDK_INT >= 28) it.longVersionCode else @Suppress("DEPRECATION") it.versionCode.toLong() }
            if (installedVersion != null && installedPackageMatches(applicationContext, target.release)) {
                dao.put(InstallStateEntity(target.id, "INSTALLED_CONFIRMED", localPath = existing?.localPath)); api.report(credentials, target.id, "HEALTHY", "$id:healthy", org.json.JSONObject().put("healthStatus", "HEALTHY").put("installedVersionCode", installedVersion).put("installedCertificateSha256", installedPackageCertificateSha256(applicationContext, target.release.packageName)))

            } else {
                dao.put(InstallStateEntity(target.id, "FAILED", localPath = existing?.localPath, error = "HEALTH_CHECK_VERSION_MISMATCH")); api.report(credentials, target.id, "FAILED", "$id:health-failed", org.json.JSONObject().put("errorCode", "HEALTH_CHECK_VERSION_MISMATCH").put("healthStatus", "FAILED"))
            }
            return
        }
        val dir = File(applicationContext.filesDir, "deviceos-apks").apply { mkdirs() }
        val apk = File(dir, "${target.release.id}-${target.id}.apk")
        val stagedApk = File(dir, "${target.release.id}-${target.id}.apk.part")
        try {
            if (retryingLocalFailure && existing?.state == "VALIDATION_FAILED") apk.delete()
            stageArtifact(apk, stagedApk, download = { destination ->
                dao.put(InstallStateEntity(target.id, "DOWNLOADING", localPath = apk.absolutePath)); api.report(credentials, target.id, "DOWNLOADING", "$id:downloading")
                if (StatFs(applicationContext.filesDir.absolutePath).availableBytes < target.release.sizeBytes * 2) error("INSUFFICIENT_STORAGE")
                api.download(credentials, target.release.id, destination, target.release.sizeBytes)
                api.report(credentials, target.id, "DOWNLOADED", "$id:downloaded", JSONObject().put("bytesDownloaded", destination.length()))
            }, validate = { validateApk(applicationContext, it, target.release) })
            dao.put(InstallStateEntity(target.id, "VERIFIED", localPath = apk.absolutePath)); api.report(credentials, target.id, "VERIFIED", "$id:verified", JSONObject().put("checksumVerified", true).put("packageVerified", true).put("versionVerified", true).put("signingIdentityVerified", true))
            val sessionId = ApkInstaller(applicationContext, db).install(target.id, apk, target.release); api.report(credentials, target.id, "INSTALLING", "$id:installing", JSONObject().put("installerSessionId", sessionId.toString()))
        } catch (error: Throwable) {
            // A dropped connection is not an installation failure: keep the partial download and try again later.
            if (isTransient(error)) return
            if (stagedApk.exists()) stagedApk.delete()
            if (isCredentialTerminal(error)) {
                store.clear()
                return
            }
            val code = error.message?.take(120) ?: "INSTALL_FAILED"
            val localFailureState = if (isReleaseValidationFailure(code)) "VALIDATION_FAILED" else "FAILED"
            dao.put(InstallStateEntity(target.id, localFailureState, localPath = apk.absolutePath, error = code))
            runCatching { api.report(credentials, target.id, "FAILED", "$id:failed", JSONObject().put("errorCode", code).put("errorMessage", error.message ?: "Installation failed").put("installerStatus", code)) }.onFailure { reportError -> if (isCredentialTerminal(reportError)) store.clear() }
        }
    }

    private fun healthyReport(target: DeploymentTarget) = JSONObject().put("healthStatus", "HEALTHY").put("installedVersionCode", target.release.versionCode).put("installedCertificateSha256", installedPackageCertificateSha256(applicationContext, target.release.packageName)).put("installerStatus", "ALREADY_COMPLIANT")

    private companion object { val lock = Mutex() }
}

/** Downloads beside the final name and promotes only a validated file. */
internal inline fun stageArtifact(apk: File, part: File, download: (File) -> Unit, validate: (File) -> Unit): File {
    if (!apk.exists()) {
        download(part)
        validate(part)
        if (!part.renameTo(apk)) error("APK_STAGE_PROMOTION_FAILED")
    }
    validate(apk)
    return apk
}

/** A failure keeps the present credential and is tried again later. The server ends the old one only once the new one is used. */
internal fun renewManagementCredential(store: ManagementStore, credentials: ManagementCredentials, rotate: (ManagementCredentials) -> ManagementCredentials) {
    if (store.credentials() != credentials || !store.renewalDue()) return
    store.recordRenewalAttempt()
    try {
        android.util.Log.i("OoroManage", "management credential renewed=${store.renew(credentials, rotate(credentials))}")
    } catch (error: Exception) {
        if (isCredentialTerminal(error)) throw error
        android.util.Log.w("OoroManage", "management credential not renewed reason=${error.javaClass.simpleName}")
    }
}

internal fun updatedPlayerIsHealthy(context: Context, installedAtMillis: Long): Boolean =
    selfUpdateHealthy(lastManifestSyncAt(context), installedAtMillis)

internal fun selfUpdateHealthy(lastSyncAtMillis: Long?, installedAtMillis: Long): Boolean =
    lastSyncAtMillis != null && lastSyncAtMillis > installedAtMillis

internal fun isTransient(error: Throwable): Boolean = error is TransportException || error.message.orEmpty().let { it.startsWith("API_5") || it.startsWith("API_429") }

internal fun isCredentialTerminal(error: Throwable): Boolean {
    return error.message?.uppercase()?.contains("API_401") == true
}

internal fun withinMaintenanceWindow(start: String?, end: String?): Boolean {
    if (start == null && end == null) return true
    if (start == null || end == null) return false
    val now = java.time.Instant.now()
    val from = runCatching { java.time.Instant.parse(start) }.getOrNull() ?: return false
    val until = runCatching { java.time.Instant.parse(end) }.getOrNull() ?: return false
    return !until.isBefore(from) && !now.isBefore(from) && !now.isAfter(until)
}

internal fun restartInstallSessionRequiresReconciliation(sessionExists: Boolean, sessionActive: Boolean): Boolean = !sessionExists || !sessionActive

internal fun reopensLocalFailureForRetry(localState: String, targetState: String): Boolean = localState in setOf("FAILED", "VALIDATION_FAILED") && targetState in setOf("ASSIGNED", "RETRY_WAIT")
internal fun isReleaseValidationFailure(code: String): Boolean = code.startsWith("APK_") || code.startsWith("RELEASE_URL_")
internal fun installationConfirmationState(installedPackageMatches: Boolean): String = if (installedPackageMatches) "INSTALLED_CONFIRMED" else "FAILED"
internal fun deploymentWorkDeferred(campaignState: String): Boolean = campaignState != "ACTIVE"


fun capabilities(context: Context): JSONObject = context.resources.displayMetrics.let { display ->
    baseCapabilities(context)
        .put("widgets", JSONArray(com.ooro.screenplayer.widgets.WidgetType.values().map { it.name }))
        .put("display", JSONObject().put("widthPx", display.widthPixels).put("heightPx", display.heightPixels).put("densityDpi", display.densityDpi))
}

private fun baseCapabilities(context: Context): JSONObject { val cm = context.getSystemService(ConnectivityManager::class.java); val network = cm.activeNetwork; val caps = network?.let(cm::getNetworkCapabilities); val stat = StatFs(context.filesDir.absolutePath); val memory = ActivityManager.MemoryInfo().also { context.getSystemService(ActivityManager::class.java).getMemoryInfo(it) }; val loadAverage = runCatching { java.io.File("/proc/loadavg").bufferedReader().use { it.readLine().substringBefore(' ').toDouble() } }.getOrNull(); val owner = context.getSystemService(android.app.admin.DevicePolicyManager::class.java).isDeviceOwnerApp(context.packageName); return JSONObject().put("deviceOwner", owner).put("installerCapabilities", JSONObject().put("silentPackageInstallEligible", supportsSilentPackageInstall(context)).put("mode", if (supportsSilentPackageInstall(context)) "DEVICE_OWNER_PACKAGE_INSTALLER" else "UNAVAILABLE")).put("androidSdkInt", android.os.Build.VERSION.SDK_INT).put("buildFingerprint", android.os.Build.FINGERPRINT).put("networkConnected", caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true).put("networkType", when { caps?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true -> "WIFI"; caps?.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) == true -> "CELLULAR"; else -> "OTHER" }).put("storageFreeBytes", stat.availableBytes).put("storageTotalBytes", stat.totalBytes).put("memoryAvailableBytes", memory.availMem).put("memoryTotalBytes", memory.totalMem).put("lowMemory", memory.lowMemory).put("cpuLoad1m", loadAverage).put("cpuProcessorCount", Runtime.getRuntime().availableProcessors()).put("observationMode", !owner) }


fun inventoryJson(context: Context): JSONArray { val values = JSONArray(); val flags = if (android.os.Build.VERSION.SDK_INT >= 28) android.content.pm.PackageManager.GET_SIGNING_CERTIFICATES else @Suppress("DEPRECATION") android.content.pm.PackageManager.GET_SIGNATURES; val packages = if (android.os.Build.VERSION.SDK_INT >= 33) context.packageManager.getInstalledPackages(android.content.pm.PackageManager.PackageInfoFlags.of(flags.toLong())) else @Suppress("DEPRECATION") context.packageManager.getInstalledPackages(flags); packages.filter { it.packageName != context.packageName }.forEach { info -> values.put(JSONObject().put("packageName", info.packageName).put("versionCode", if (android.os.Build.VERSION.SDK_INT >= 28) info.longVersionCode else @Suppress("DEPRECATION") info.versionCode.toLong()).put("versionName", info.versionName).put("certificateSha256", packageCertificateSha256(info)).put("installSource", "PACKAGE_MANAGER")) }; return values }

private fun packageCertificateSha256(info: PackageInfo): String? { val signer = if (android.os.Build.VERSION.SDK_INT >= 28) info.signingInfo?.apkContentsSigners?.firstOrNull() else @Suppress("DEPRECATION") info.signatures?.firstOrNull(); return signer?.let { java.security.MessageDigest.getInstance("SHA-256").digest(it.toByteArray()).joinToString("") { byte -> "%02x".format(byte) } } }
