package com.ooro.screenplayer.kiosk

import android.app.ActivityManager
import android.app.admin.DevicePolicyManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build

data class KioskRuntimeStatus(
    val screenPlayerIsDeviceOwner: Boolean,
    val ownerIdentity: String,
    val homeHandler: String,
    val screenPlayerAllowlisted: Boolean,
    val lockTaskActive: Boolean,
)

fun readKioskRuntimeStatus(context: Context): KioskRuntimeStatus {
    val dpm = context.getSystemService(DevicePolicyManager::class.java)
    val owner = dpm.isDeviceOwnerApp(context.packageName)
    val ownerIdentity = if (owner) context.packageName else "Not exposed to Screen Player by the public Android API"
    val home = runCatching {
        context.packageManager.resolveActivity(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME), PackageManager.MATCH_DEFAULT_ONLY)
            ?.activityInfo?.packageName
    }.getOrNull() ?: "Unknown"
    val allowed = Build.VERSION.SDK_INT >= 23 && runCatching { dpm.isLockTaskPermitted(context.packageName) }.getOrDefault(false)
    val lockTaskState = context.getSystemService(ActivityManager::class.java).lockTaskModeState
    return KioskRuntimeStatus(owner, ownerIdentity, home, allowed, lockTaskState != ActivityManager.LOCK_TASK_MODE_NONE)
}
