package com.ooro.driver.location

/** Fused-location request cadence for an active duty session. */
object LocationSamplingPolicy {
    const val MOVING_INTERVAL_MILLIS = 1_000L
    const val STATIONARY_INTERVAL_MILLIS = 15_000L
    const val COARSE_INTERVAL_MILLIS = 30_000L
    const val MOVEMENT_THRESHOLD_METERS_PER_SECOND = 1.0f

    fun intervalMillis(hasFinePermission: Boolean, measuredSpeedMps: Float?, inferredSpeedMps: Float?): Long {
        if (!hasFinePermission) return COARSE_INTERVAL_MILLIS
        val measuredMoving = measuredSpeedMps?.isFinite() == true && measuredSpeedMps >= MOVEMENT_THRESHOLD_METERS_PER_SECOND
        val inferredMoving = inferredSpeedMps?.isFinite() == true && inferredSpeedMps >= MOVEMENT_THRESHOLD_METERS_PER_SECOND
        return if (measuredMoving || inferredMoving) MOVING_INTERVAL_MILLIS else STATIONARY_INTERVAL_MILLIS
    }
}
