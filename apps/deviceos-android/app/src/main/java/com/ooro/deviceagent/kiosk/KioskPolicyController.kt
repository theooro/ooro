package com.ooro.deviceagent.kiosk

import android.app.ActivityManager
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build

internal const val SCREEN_PLAYER_PACKAGE = "com.ooro.screenplayer"

enum class KioskPolicyResult { APPLIED, NOT_DEVICE_OWNER, SCREEN_PLAYER_NOT_INSTALLED, FAILED }

internal fun applyKioskPolicyIfOwner(isDeviceOwner: Boolean, screenPlayerInstalled: Boolean, apply: () -> Unit): KioskPolicyResult {
    if (!isDeviceOwner) return KioskPolicyResult.NOT_DEVICE_OWNER
    if (!screenPlayerInstalled) return KioskPolicyResult.SCREEN_PLAYER_NOT_INSTALLED
    return try {
        apply()
        KioskPolicyResult.APPLIED
    } catch (_: SecurityException) {
        KioskPolicyResult.FAILED
    } catch (_: RuntimeException) {
        KioskPolicyResult.FAILED
    }
}

internal fun lockTaskStartPermitted(sdkInt: Int, allowlisted: Boolean): Boolean = sdkInt >= 23 && allowlisted

data class KioskPolicyStatus(
    val deviceOwner: Boolean,
    val ownerIdentity: String,
    val agentAllowlisted: Boolean,
    val screenPlayerAllowlisted: Boolean,
    val homeHandler: String,
    val lockTaskActive: Boolean,
)

class KioskPolicyController(private val context: Context) {
    private val dpm get() = context.getSystemService(DevicePolicyManager::class.java)
    private val admin get() = DeviceOsAdminReceiver.component(context)

    fun apply(): KioskPolicyResult {
        val isOwner = DeviceOsAdminReceiver.isDeviceOwner(context)
        val screenPlayerInstalled = try {
            if (Build.VERSION.SDK_INT >= 33) context.packageManager.getPackageInfo(SCREEN_PLAYER_PACKAGE, PackageManager.PackageInfoFlags.of(0))
            else @Suppress("DEPRECATION") context.packageManager.getPackageInfo(SCREEN_PLAYER_PACKAGE, 0)
            true
        } catch (_: PackageManager.NameNotFoundException) { false }

        return applyKioskPolicyIfOwner(isOwner, screenPlayerInstalled) {
            dpm.setLockTaskPackages(admin, arrayOf(context.packageName, SCREEN_PLAYER_PACKAGE))
            if (Build.VERSION.SDK_INT >= 28) dpm.setLockTaskFeatures(admin, DevicePolicyManager.LOCK_TASK_FEATURE_NONE)
            dpm.setKeyguardDisabled(admin, true)
            dpm.addPersistentPreferredActivity(
                admin,
                IntentFilterHome.create(),
                ComponentName(SCREEN_PLAYER_PACKAGE, "$SCREEN_PLAYER_PACKAGE.MainActivity"),
            )
            if (Build.VERSION.SDK_INT >= 23) {
                dpm.setPermissionGrantState(admin, SCREEN_PLAYER_PACKAGE, android.Manifest.permission.ACCESS_COARSE_LOCATION, DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED)
            }
        }
    }

    fun status(): KioskPolicyStatus {
        val owner = DeviceOsAdminReceiver.isDeviceOwner(context)
        val ownerIdentity = if (owner) context.packageName else ownerIdentityFromSystem()
        val homeIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
        val home = runCatching { context.packageManager.resolveActivity(homeIntent, PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo?.packageName }
            .getOrNull() ?: "Unknown"
        val lockState = context.getSystemService(ActivityManager::class.java).lockTaskModeState
        return KioskPolicyStatus(
            deviceOwner = owner,
            ownerIdentity = ownerIdentity,
            agentAllowlisted = Build.VERSION.SDK_INT >= 23 && runCatching { dpm.isLockTaskPermitted(context.packageName) }.getOrDefault(false),
            screenPlayerAllowlisted = Build.VERSION.SDK_INT >= 23 && runCatching { dpm.isLockTaskPermitted(SCREEN_PLAYER_PACKAGE) }.getOrDefault(false),
            homeHandler = home,
            lockTaskActive = lockState != ActivityManager.LOCK_TASK_MODE_NONE,
        )
    }

    private fun ownerIdentityFromSystem(): String = "Not exposed to DeviceOS unless this agent is Device Owner"
}

private object IntentFilterHome {
    fun create() = android.content.IntentFilter(Intent.ACTION_MAIN).apply {
        addCategory(Intent.CATEGORY_HOME)
        addCategory(Intent.CATEGORY_DEFAULT)
    }
}
