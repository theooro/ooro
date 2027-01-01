package com.ooro.driver.duty

import android.content.Context
import com.ooro.driver.network.DriverApi

/**
 * Duty the driver ended on this phone that OORO has not confirmed yet.
 * While a session is listed here nothing may resume tracking for it, whatever the server still reports.
 */
object DutyStops {
    private fun prefs(context: Context) = context.getSharedPreferences("driver_duty_stops", Context.MODE_PRIVATE)
    private fun key(driverId: String?) = "stop:$driverId"
    fun pending(context: Context, driverId: String?): Set<String> = prefs(context).getStringSet(key(driverId), emptySet()).orEmpty()
    @Synchronized fun request(context: Context, driverId: String?, sessionId: String) { prefs(context).edit().putStringSet(key(driverId), pending(context, driverId) + sessionId).commit() }
    @Synchronized fun confirm(context: Context, driverId: String?, sessionId: String) { prefs(context).edit().putStringSet(key(driverId), pending(context, driverId) - sessionId).commit() }

    /** Sends what is waiting; stopping an ended session is harmless. True when nothing is left. */
    suspend fun flush(context: Context, driverId: String?, api: DriverApi): Boolean {
        for (id in pending(context, driverId)) runCatching { api.stopDuty(id, "DRIVER_ENDED", "android-duty-stop-$id") }.onSuccess { confirm(context, driverId, id) }
        return pending(context, driverId).isEmpty()
    }
}
