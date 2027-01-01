package com.ooro.screenplayer.sync

import android.app.ActivityManager
import android.app.admin.DevicePolicyManager
import android.content.Context
import android.os.Build
import android.os.StatFs
import android.os.SystemClock
import android.provider.Settings
import com.ooro.screenplayer.BuildConfig
import com.ooro.screenplayer.PlaybackControl
import com.ooro.screenplayer.data.OoroDatabase
import com.ooro.screenplayer.kiosk.OoroDeviceAdminReceiver
import com.ooro.screenplayer.lastManifestSyncAt
import com.ooro.screenplayer.manage.ManagementSync
import com.ooro.screenplayer.model.DeviceCredentials
import com.ooro.screenplayer.networkInfo
import com.ooro.screenplayer.offlineAuthorizationRemainingMillis
import com.ooro.screenplayer.OfflineAuthorization
import java.time.Instant
import org.json.JSONArray
import org.json.JSONObject

/** What a command may ask of the device itself. */
internal interface DeviceControl {
    fun canReboot(): Boolean
    fun bootCount(): Int?
    fun reboot()
    /** Approved releases this screen has still to install, or null when device management is not set up. */
    suspend fun updatesAvailable(): Int?
    fun canCheckUpdates(): Boolean
}

internal class AndroidDeviceControl(private val context: Context) : DeviceControl {
    // Android lets only the device owner restart the device. Nothing here falls back to a shell.
    override fun canReboot() = OoroDeviceAdminReceiver.canManagePower(context) && bootCount() != null
    override fun bootCount(): Int? = runCatching { Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT) }.getOrNull()
    override fun reboot() = context.getSystemService(DevicePolicyManager::class.java).reboot(OoroDeviceAdminReceiver.component(context))
    override fun canCheckUpdates() = ManagementSync(context).enrolled
    override suspend fun updatesAvailable(): Int? = ManagementSync(context).updatesAvailable()
}

/** Sent with every heartbeat, so the server never queues what this screen cannot do. */
internal fun supportedCommands(control: DeviceControl): List<String> = everyPlayerCommand +
    listOfNotNull("REBOOT_DEVICE".takeIf { control.canReboot() }, "CHECK_UPDATES".takeIf { control.canCheckUpdates() })
internal fun supportedCommands(context: Context) = runCatching { supportedCommands(AndroidDeviceControl(context)) }.getOrDefault(everyPlayerCommand)
private val everyPlayerCommand = listOf("SYNC_MANIFEST", "REFRESH_MANIFEST", "HEALTH_CHECK", "RESTART_PLAYER", "UNPAIR", "TEMPORARY_DIM",
    "WINDOW_SCHEDULE", "PAUSE_PLAYBACK", "RESUME_PLAYBACK", "RETRIEVE_DIAGNOSTICS", "START_SESSION", "STOP_SESSION")

/** Facts measured now. What this device does not expose is left out, never estimated. No secrets, addresses or locations. */
internal suspend fun collectDeviceDiagnostics(context: Context, credentials: DeviceCredentials, control: DeviceControl): JSONObject {
    val db = OoroDatabase.get(context)
    val network = networkInfo(context)
    val storage = StatFs(context.filesDir.absolutePath)
    val memory = ActivityManager.MemoryInfo().also { context.getSystemService(ActivityManager::class.java).getMemoryInfo(it) }
    val manifest = db.manifestDao().active()?.takeIf { it.authorizationScreenId == credentials.screenId }
    val assets = java.io.File(context.filesDir, "creative-cache").listFiles { file -> file.isFile && !file.name.startsWith(".") && !file.name.endsWith(".part") }.orEmpty()
    return JSONObject()
        .put("collectedAt", Instant.now().toString())
        .put("appVersion", BuildConfig.VERSION_NAME).put("androidVersion", Build.VERSION.RELEASE).put("apiLevel", Build.VERSION.SDK_INT)
        .put("manufacturer", Build.MANUFACTURER).put("model", Build.MODEL)
        .put("deviceOwner", OoroDeviceAdminReceiver.isOwner(context)).put("deviceManagementEnrolled", control.canCheckUpdates())
        .put("bootCount", control.bootCount()).put("uptimeMs", SystemClock.elapsedRealtime())
        .put("networkType", network.type).put("validatedInternet", network.internet)
        .put("storageFreeBytes", storage.availableBytes).put("storageTotalBytes", storage.totalBytes)
        .put("memoryAvailableBytes", memory.availMem).put("memoryLow", memory.lowMemory)
        .put("manifestVersion", manifest?.version).put("lastManifestSyncAt", lastManifestSyncAt(context)?.let { Instant.ofEpochMilli(it).toString() })
        .put("playbackAuthorized", manifest?.let {
            val lease = OfflineAuthorization(it.authorizationScreenId ?: return@let false, it.authorizationReceivedElapsedMillis ?: return@let false,
                it.authorizationBootCount ?: return@let false, it.authorizationDurationMillis ?: return@let false, it.authorizationServerTimeUtcMillis ?: return@let false)
            offlineAuthorizationRemainingMillis(lease, credentials.screenId, SystemClock.elapsedRealtime(), control.bootCount()) > 0L
        } ?: false)
        .put("advertisementShowing", PlaybackControl.showing.value).put("playbackPaused", PlaybackControl.isPaused(context, credentials.screenId))
        .put("rideSessionOpen", PlaybackControl.session(context, credentials.screenId) != null)
        .put("pendingProofs", db.proofDao().pendingCount()).put("quarantinedProofs", db.proofDao().quarantinedCount())
        .put("cachedAssets", assets.size).put("cachedAssetBytes", assets.sumOf { it.length() })
        .put("recentErrors", JSONArray(db.errorDao().recent(5).map(::sanitizedCommandError)))
}
