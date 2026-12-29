package com.ooro.screenplayer.boot

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.util.Log

/**
 * Observe boot and package replacement without starting a second, ordinary
 * MainActivity task. Android's HOME task lifecycle is responsible for opening
 * the selected launcher. An update removes that task, and Android may then
 * resume a launcher that was underneath, so ask for HOME again in that case.
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED &&
            intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return

        val home = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
        val selectedHome = context.packageManager
            .resolveActivity(home, PackageManager.MATCH_DEFAULT_ONLY)
            ?.activityInfo?.packageName
        Log.i("OoroScreen", "startup event=${intent.action} selectedHome=${selectedHome ?: "unknown"}")
        if (intent.action == Intent.ACTION_MY_PACKAGE_REPLACED && selectedHome == context.packageName) {
            // A Device Owner may start this from the background; elsewhere Android simply ignores it.
            runCatching { context.startActivity(home.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
        }
    }
}
