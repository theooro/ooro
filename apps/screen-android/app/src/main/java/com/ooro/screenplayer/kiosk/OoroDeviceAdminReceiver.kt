package com.ooro.screenplayer.kiosk

import android.app.Activity
import android.app.admin.DeviceAdminReceiver
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import com.ooro.screenplayer.MainActivity

class OoroDeviceAdminReceiver : DeviceAdminReceiver() {
    companion object {
        fun component(context: Context) = ComponentName(context, OoroDeviceAdminReceiver::class.java)
        fun isOwner(context: Context): Boolean = context.getSystemService(DevicePolicyManager::class.java).isDeviceOwnerApp(context.packageName)
        fun canManagePower(context: Context): Boolean = isOwner(context) && context.getSystemService(DevicePolicyManager::class.java).isAdminActive(component(context))
        fun initialize(context: Context, activity: Activity) {
            val dpm = context.getSystemService(DevicePolicyManager::class.java)
            if (!dpm.isDeviceOwnerApp(context.packageName)) return
            // Home must be the player, or a silent self-update leaves the screen on the stock launcher.
            runCatching {
                val home = IntentFilter(Intent.ACTION_MAIN).apply { addCategory(Intent.CATEGORY_HOME); addCategory(Intent.CATEGORY_DEFAULT) }
                val player = ComponentName(context, MainActivity::class.java)
                dpm.clearPackagePersistentPreferredActivities(component(context), context.packageName)
                dpm.addPersistentPreferredActivity(component(context), home, player)
            }
            runCatching {
                dpm.setLockTaskPackages(component(context), arrayOf(context.packageName))
                if (!dpm.isLockTaskPermitted(context.packageName)) return
                if (Build.VERSION.SDK_INT >= 28) dpm.setLockTaskFeatures(component(context), DevicePolicyManager.LOCK_TASK_FEATURE_NONE)
                dpm.setKeyguardDisabled(component(context), true)
                activity.startLockTask()
            }
        }
    }
}
