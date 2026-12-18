package com.ooro.screenplayer.kiosk

import android.content.Context
import android.os.PowerManager

/** Screen power operations are deliberately narrow and never imply AC power control. */
object ScreenPowerController {
    fun sleep(context: Context): Boolean {
        if (!OoroDeviceAdminReceiver.canManagePower(context)) return false
        return runCatching {
            context.getSystemService(android.app.admin.DevicePolicyManager::class.java).lockNow()
            true
        }.getOrDefault(false)
    }

    fun wake(context: Context): Boolean = runCatching {
        val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
            ?.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK or android.content.Intent.FLAG_ACTIVITY_CLEAR_TOP or android.content.Intent.FLAG_ACTIVITY_SINGLE_TOP)
        launch?.let(context::startActivity)
        val power = context.getSystemService(PowerManager::class.java)
        @Suppress("DEPRECATION")
        val lock = power.newWakeLock(PowerManager.SCREEN_BRIGHT_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP, "Ooro:commandWake")
        lock.acquire(3_000L)
        true
    }.getOrDefault(false)
}
