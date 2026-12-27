package com.ooro.driver

import android.content.Context
import com.ooro.driver.network.DriverApi

/** Withdrawals the server has not confirmed. Kept on the phone until it does. */
object PendingWithdrawals {
    private fun prefs(context: Context) = context.getSharedPreferences("driver_consent", Context.MODE_PRIVATE)
    private fun key(driverId: String?) = "withdraw:$driverId"
    private fun all(context: Context, driverId: String?) = prefs(context).getStringSet(key(driverId), emptySet()).orEmpty()
    fun add(context: Context, driverId: String?, purpose: String) { prefs(context).edit().putStringSet(key(driverId), all(context, driverId) + purpose).commit() }
    fun remove(context: Context, driverId: String?, purpose: String) { prefs(context).edit().putStringSet(key(driverId), all(context, driverId) - purpose).commit() }

    /** Sends what is waiting. True when nothing is left. */
    suspend fun flush(context: Context, driverId: String?, api: DriverApi): Boolean {
        for (purpose in all(context, driverId)) runCatching { api.withdrawConsent(purpose, "en") }.onSuccess { remove(context, driverId, purpose) }
        return all(context, driverId).isEmpty()
    }
}
