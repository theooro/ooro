package com.ooro.screenplayer.kiosk

import android.app.Activity
import android.app.admin.DeviceAdminReceiver
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.os.Build
import android.util.Log

class OoroDeviceAdminReceiver : DeviceAdminReceiver() {
    companion object {
        fun component(context: Context) = ComponentName(context, OoroDeviceAdminReceiver::class.java)
        fun isOwner(context: Context): Boolean = context.getSystemService(DevicePolicyManager::class.java).isDeviceOwnerApp(context.packageName)
        fun initialize(context: Context, activity: Activity) {
            val dpm = context.getSystemService(DevicePolicyManager::class.java)
            val allowlisted = Build.VERSION.SDK_INT >= 23 && runCatching { dpm.isLockTaskPermitted(context.packageName) }.getOrDefault(false)
            if (lockTaskStartPermitted(Build.VERSION.SDK_INT, allowlisted)) {
                runCatching { activity.startLockTask() }
                    .onFailure { Log.w("OoroKiosk", "allowlisted Lock Task start failed", it) }
            }
        }

        /** Screen Player is not the policy controller; power policy belongs to DeviceOS/OEM DPC. */
        @Suppress("UNUSED_PARAMETER")
        fun canManagePower(context: Context): Boolean = false

        @Suppress("UNUSED_PARAMETER")
        fun reboot(context: Context) {
            throw UnsupportedOperationException("device reboot is controlled by DeviceOS/OEM policy, not Screen Player")
        }
    }
}
