package com.ooro.screenplayer

import android.os.SystemClock
import android.util.Log

/** Process-local startup timing; contains only stage names and manifest creative identifiers. */
internal object StartupTrace {
    @Volatile private var activityStartElapsedMs: Long = 0L

    fun activityStarted() {
        activityStartElapsedMs = SystemClock.elapsedRealtime()
        Log.i("OoroStartup", "stage=activity_start elapsedRealtimeMs=$activityStartElapsedMs")
    }

    fun elapsedMs(): Long {
        val started = activityStartElapsedMs
        return if (started > 0L) (SystemClock.elapsedRealtime() - started).coerceAtLeast(0L) else 0L
    }

    fun mark(stage: String, details: String = "") {
        Log.i("OoroStartup", "stage=$stage elapsedMs=${elapsedMs()}${if (details.isBlank()) "" else " $details"}")
    }
}
