package com.ooro.deviceagent.install

import android.app.*
import android.content.*
import android.content.pm.PackageManager
import android.content.pm.PackageInstaller
import android.os.Build
import com.ooro.deviceagent.data.AgentDatabase
import com.ooro.deviceagent.data.AgentDatabaseProvider
import com.ooro.deviceagent.data.InstallStateEntity
import com.ooro.deviceagent.model.Release
import com.ooro.deviceagent.network.sha256
import kotlinx.coroutines.runBlocking
import java.io.File
import java.security.MessageDigest

data class ApkValidation(val packageName: String, val versionCode: Long, val versionName: String, val minSdk: Int, val targetSdk: Int, val certificateSha256: String)
internal data class ApkArchiveMetadata(val packageName: String, val versionCode: Long, val versionName: String, val minSdk: Int, val targetSdk: Int, val certificateSha256: String)

fun installerCallbackState(status: Int): String = when (status) {
    PackageInstaller.STATUS_SUCCESS -> "INSTALLER_SUCCEEDED"
    PackageInstaller.STATUS_PENDING_USER_ACTION -> "USER_APPROVAL_REQUIRED"
    else -> "FAILED"
}

internal fun validateReleaseMetadata(release: Release, archive: ApkArchiveMetadata, deviceSdk: Int, installedVersionCode: Long? = null) {
    if (archive.packageName != release.packageName) error("APK_PACKAGE_MISMATCH")
    if (archive.versionCode != release.versionCode) error("APK_VERSION_MISMATCH")
    if (archive.versionName != release.versionName) error("APK_VERSION_NAME_MISMATCH")
    if (archive.minSdk != release.minSdk || archive.targetSdk != release.targetSdk || archive.targetSdk < archive.minSdk) error("APK_SDK_METADATA_MISMATCH")
    if (deviceSdk < release.minSdk) error("APK_MIN_SDK_UNSUPPORTED")
    if (installedVersionCode != null && release.versionCode < installedVersionCode) error("APK_DOWNGRADE_BLOCKED")
    if (!archive.certificateSha256.equals(release.certificateSha256, true)) error("APK_CERTIFICATE_MISMATCH")
}

internal fun validateReleaseArtifactIntegrity(release: Release, actualSizeBytes: Long, actualSha256: String) {
    if (actualSizeBytes != release.sizeBytes) error("APK_SIZE_MISMATCH")
    if (!actualSha256.equals(release.sha256, true)) error("APK_SHA256_MISMATCH")
}

internal fun installerRequiresUserAction(isDeviceOwner: Boolean): Boolean = !isDeviceOwner

internal fun silentInstallCapabilityEligible(isDeviceOwner: Boolean, sdkInt: Int): Boolean = isDeviceOwner && sdkInt >= 26

fun supportsSilentPackageInstall(context: Context): Boolean = silentInstallCapabilityEligible(
    context.getSystemService(android.app.admin.DevicePolicyManager::class.java).isDeviceOwnerApp(context.packageName),
    Build.VERSION.SDK_INT,
)

internal fun singleSignerCertificateSha256(certificates: List<ByteArray>): String {
    if (certificates.isEmpty()) error("APK_SIGNATURE_MISSING")
    if (certificates.size != 1) error("APK_MULTIPLE_SIGNERS_UNSUPPORTED")
    return MessageDigest.getInstance("SHA-256").digest(certificates.single()).joinToString("") { "%02x".format(it) }
}

fun installedPackageMatches(context: Context, release: Release): Boolean {
    val info = runCatching { context.packageManager.getPackageInfo(release.packageName, if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else @Suppress("DEPRECATION") PackageManager.GET_SIGNATURES) }.getOrNull() ?: return false
    val versionCode = if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else @Suppress("DEPRECATION") info.versionCode.toLong()
    if (versionCode < release.versionCode) return false
    val certificate = installedPackageCertificateSha256(context, release.packageName) ?: return false
    return certificate.equals(release.certificateSha256, true)
}

fun installedPackageCertificateSha256(context: Context, packageName: String): String? {
    val info = runCatching { context.packageManager.getPackageInfo(packageName, if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else @Suppress("DEPRECATION") PackageManager.GET_SIGNATURES) }.getOrNull() ?: return null
    val signers = if (Build.VERSION.SDK_INT >= 28) info.signingInfo?.apkContentsSigners else @Suppress("DEPRECATION") info.signatures
    return runCatching { singleSignerCertificateSha256(signers.orEmpty().map { it.toByteArray() }) }.getOrNull()
}

fun validateApk(context: Context, file: File, release: Release): ApkValidation {
    if (!file.exists()) error("APK_SIZE_MISMATCH")
    val actualSha256 = sha256(file)
    validateReleaseArtifactIntegrity(release, file.length(), actualSha256)
    val info = context.packageManager.getPackageArchiveInfo(file.absolutePath, if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES) ?: error("APK_PACKAGE_INVALID")
    val packageName = info.packageName ?: error("APK_PACKAGE_MISSING")
    val versionCode = if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else info.versionCode.toLong()
    val versionName = info.versionName ?: ""
    val installed = runCatching { context.packageManager.getPackageInfo(release.packageName, 0) }.getOrNull()
    val installedVersion = installed?.let { if (Build.VERSION.SDK_INT >= 28) it.longVersionCode else @Suppress("DEPRECATION") it.versionCode.toLong() }
    val minSdk = info.applicationInfo?.minSdkVersion ?: 0
    val targetSdk = info.applicationInfo?.targetSdkVersion ?: 0
    if (Build.VERSION.SDK_INT >= 28) {
        val cert = singleSignerCertificateSha256(info.signingInfo?.apkContentsSigners.orEmpty().map { it.toByteArray() })
        validateReleaseMetadata(release, ApkArchiveMetadata(packageName, versionCode, versionName, minSdk, targetSdk, cert), Build.VERSION.SDK_INT, installedVersion)
        return ApkValidation(packageName, versionCode, versionName, minSdk, targetSdk, cert)
    }
    @Suppress("DEPRECATION")
    val legacySigners = info.signatures.orEmpty().map { it.toByteArray() }
    val cert = singleSignerCertificateSha256(legacySigners)
    validateReleaseMetadata(release, ApkArchiveMetadata(packageName, versionCode, versionName, minSdk, targetSdk, cert), Build.VERSION.SDK_INT, installedVersion)
    return ApkValidation(packageName, versionCode, versionName, minSdk, targetSdk, cert)
}

class ApkInstaller(private val context: Context, private val db: AgentDatabase) {
    fun install(targetId: String, file: File, release: Release): Int {
        val packageInstaller = context.packageManager.packageInstaller
        val isOwner = context.getSystemService(android.app.admin.DevicePolicyManager::class.java).isDeviceOwnerApp(context.packageName)
        if (!supportsSilentPackageInstall(context)) error("INSTALLER_CAPABILITY_UNAVAILABLE")
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
            setAppPackageName(release.packageName); setSize(file.length())
            if (Build.VERSION.SDK_INT >= 31) setRequireUserAction(
                if (installerRequiresUserAction(isOwner)) PackageInstaller.SessionParams.USER_ACTION_REQUIRED else PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED,
            )
        }
        val sessionId = packageInstaller.createSession(params)
        db.installStates().let { dao -> runBlocking { dao.put(InstallStateEntity(targetId, "INSTALLATION_REQUESTED", sessionId, file.absolutePath)) } }
        val session = packageInstaller.openSession(sessionId)
        session.use { current -> file.inputStream().use { input -> current.openWrite("base.apk", 0, file.length()).use { output -> input.copyTo(output); output.flush(); current.fsync(output) } }; val intent = Intent(context, InstallResultReceiver::class.java).setAction(InstallResultReceiver.ACTION).putExtra("targetId", targetId).putExtra("sessionId", sessionId); val pending = PendingIntent.getBroadcast(context, sessionId, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE); current.commit(pending.intentSender) }
        return sessionId
    }
}

class InstallResultReceiver : BroadcastReceiver() {
    companion object {
        const val ACTION = "com.ooro.deviceagent.INSTALL_RESULT"
        const val PENDING_APPROVAL_ACTION = "com.ooro.deviceagent.INSTALL_APPROVAL_PENDING"
        private const val APPROVAL_PREFS = "install_approval"
        private const val APPROVAL_URI = "uri"
    }
    override fun onReceive(context: Context, intent: Intent) {
        val sessionId = intent.getIntExtra("sessionId", -1); val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE); val message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)
        val dao = AgentDatabaseProvider.get(context).installStates()
        runBlocking {
            dao.bySession(sessionId)?.let { current ->
                if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                    dao.put(current.copy(state = "PENDING_USER_ACTION", updatedAt = System.currentTimeMillis(), error = message ?: "PENDING_USER_ACTION_REQUIRED"))
                    intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)?.let { approvalIntent ->
                        context.getSharedPreferences(APPROVAL_PREFS, Context.MODE_PRIVATE).edit()
                            .putString(APPROVAL_URI, approvalIntent.toUri(Intent.URI_INTENT_SCHEME)).apply()
                        context.sendBroadcast(Intent(PENDING_APPROVAL_ACTION).setPackage(context.packageName))
                    }
                } else {
                    val state = installerCallbackState(status)
                    dao.put(current.copy(state = state, updatedAt = System.currentTimeMillis(), error = message ?: if (state == "FAILED") "INSTALL_FAILED" else null))
                }
            }
        }
        com.ooro.deviceagent.sync.WorkScheduler.enqueue(context)
    }
}
