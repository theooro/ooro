package com.ooro.driver.location

/** Boundary checks for a device location fix. Raw coordinates are retained unchanged after acceptance. */
object LocationQualityPolicy {
    const val MAX_FIX_AGE_MILLIS = 60_000L
    const val MAX_HORIZONTAL_ACCURACY_METERS = 10_000f

    fun accept(accuracyMeters: Float, ageMillis: Long): Boolean =
        accuracyMeters.isFinite() && accuracyMeters in 0f..MAX_HORIZONTAL_ACCURACY_METERS &&
            ageMillis in 0L..MAX_FIX_AGE_MILLIS
}
