package com.ooro.driver.location

/** Raw acceptance is deliberately separate from any live, routing, or commercial eligibility. */
object LocationQualityPolicy {
    const val MAX_RAW_FIX_AGE_MILLIS = 10 * 60_000L
    const val MAX_RAW_ACCURACY_METERS = 10_000f
    const val LIVE_MAX_AGE_MILLIS = 15_000L
    const val LIVE_MAX_ACCURACY_METERS = 100f
    const val ROUTE_MAX_AGE_MILLIS = 30_000L
    const val ROUTE_MAX_ACCURACY_METERS = 50f
    const val RADIUS_MAX_AGE_MILLIS = 5_000L
    const val RADIUS_MAX_ACCURACY_METERS = 20f

    data class Assessment(
        val rawAccepted: Boolean,
        val liveMapEligible: Boolean,
        val routeAnalysisEligible: Boolean,
        val radiusQualityCandidate: Boolean,
    )

    fun assess(latitude: Double, longitude: Double, hasAccuracy: Boolean, accuracyMeters: Float, ageMillis: Long): Assessment {
        val validCoordinates = latitude.isFinite() && latitude in -90.0..90.0 &&
            longitude.isFinite() && longitude in -180.0..180.0
        val validAccuracy = hasAccuracy && accuracyMeters.isFinite() && accuracyMeters in 0f..MAX_RAW_ACCURACY_METERS
        val rawAccepted = validCoordinates && validAccuracy && ageMillis in 0L..MAX_RAW_FIX_AGE_MILLIS
        return Assessment(
            rawAccepted = rawAccepted,
            liveMapEligible = rawAccepted && ageMillis <= LIVE_MAX_AGE_MILLIS && accuracyMeters <= LIVE_MAX_ACCURACY_METERS,
            routeAnalysisEligible = rawAccepted && ageMillis <= ROUTE_MAX_AGE_MILLIS && accuracyMeters <= ROUTE_MAX_ACCURACY_METERS,
            // This only describes candidate sensor quality. Backend permits and proof policy remain mandatory.
            radiusQualityCandidate = rawAccepted && ageMillis <= RADIUS_MAX_AGE_MILLIS && accuracyMeters <= RADIUS_MAX_ACCURACY_METERS,
        )
    }
}

/** A callback from a stopped/replaced duty session cannot persist under the new active capture. */
object LocationCaptureGate {
    fun accepts(callbackGeneration: Long, activeGeneration: Long, callbackDutyId: String?, activeDutyId: String?, callbackDriverId: String?, activeDriverId: String?, callbackAssignmentEpoch: String?, activeAssignmentEpoch: String?): Boolean =
        callbackGeneration == activeGeneration && callbackDutyId != null && callbackDutyId == activeDutyId &&
            callbackDriverId != null && callbackDriverId == activeDriverId && callbackAssignmentEpoch == activeAssignmentEpoch
}

object LocationProviderPolicy {
    enum class FusedState { AVAILABLE, UNAVAILABLE, PLAY_SERVICES_MISSING, REGISTRATION_FAILED }
    fun shouldUseNativeFallback(locationEngineEnabled: Boolean, fusedUnavailable: Boolean, hasFinePermission: Boolean): Boolean =
        locationEngineEnabled && fusedUnavailable && hasFinePermission

    fun shouldUseNativeFallback(locationEngineEnabled: Boolean, fusedState: FusedState, hasFinePermission: Boolean): Boolean =
        locationEngineEnabled && fusedState != FusedState.AVAILABLE && hasFinePermission

    enum class PermissionAction { KEEP, RESTART_WITH_NEW_PRECISION, STOP }
    fun permissionAction(hasCoarseOrFine: Boolean, hasFine: Boolean, previousFine: Boolean): PermissionAction = when {
        !hasCoarseOrFine -> PermissionAction.STOP
        hasFine != previousFine -> PermissionAction.RESTART_WITH_NEW_PRECISION
        else -> PermissionAction.KEEP
    }
}

/** Elapsed time comes from the location provider's monotonic clock, so exact replayed fixes compare safely. */
class LocationObservationDeduplicator(private val capacity: Int = 64) {
    private val timestamps = LinkedHashSet<Long>()
    init { require(capacity in 1..1024) }

    @Synchronized fun firstOccurrence(elapsedRealtimeNanos: Long): Boolean {
        if (elapsedRealtimeNanos <= 0L || elapsedRealtimeNanos in timestamps) return false
        timestamps.add(elapsedRealtimeNanos)
        while (timestamps.size > capacity) timestamps.remove(timestamps.first())
        return true
    }
}
