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
    enum class PermissionAction { KEEP, RESTART_WITH_NEW_PRECISION, STOP }
    fun permissionAction(hasCoarseOrFine: Boolean, hasFine: Boolean, previousFine: Boolean): PermissionAction = when {
        !hasCoarseOrFine -> PermissionAction.STOP
        hasFine != previousFine -> PermissionAction.RESTART_WITH_NEW_PRECISION
        else -> PermissionAction.KEEP
    }
}

/** Suppresses exact replays and near-identical cross-provider callbacks from one transition. */
class LocationObservationDeduplicator(private val capacity: Int = 64) {
    private data class Observation(val elapsedRealtimeNanos: Long, val latitude: Double, val longitude: Double, val source: String)
    private val observations = ArrayDeque<Observation>()
    init { require(capacity in 1..1024) }

    @Synchronized fun firstOccurrence(elapsedRealtimeNanos: Long, latitude: Double, longitude: Double, source: String): Boolean {
        if (elapsedRealtimeNanos <= 0L || !latitude.isFinite() || latitude !in -90.0..90.0 ||
            !longitude.isFinite() || longitude !in -180.0..180.0) return false
        val duplicate = observations.any { previous ->
            if (previous.elapsedRealtimeNanos == elapsedRealtimeNanos) return@any true
            if (previous.source == source || kotlin.math.abs(previous.elapsedRealtimeNanos - elapsedRealtimeNanos) > CROSS_PROVIDER_WINDOW_NANOS) return@any false
            distanceMeters(previous.latitude, previous.longitude, latitude, longitude) <= CROSS_PROVIDER_DISTANCE_METERS
        }
        if (duplicate) return false
        observations.addLast(Observation(elapsedRealtimeNanos, latitude, longitude, source))
        while (observations.size > capacity) observations.removeFirst()
        return true
    }

    private fun distanceMeters(latA: Double, lonA: Double, latB: Double, lonB: Double): Double {
        val meanLatitude = Math.toRadians((latA + latB) / 2.0)
        val north = Math.toRadians(latB - latA) * METERS_PER_RADIAN
        val east = Math.toRadians(lonB - lonA) * METERS_PER_RADIAN * kotlin.math.cos(meanLatitude)
        return kotlin.math.sqrt(north * north + east * east)
    }

    private companion object {
        const val CROSS_PROVIDER_WINDOW_NANOS = 2_000_000_000L
        const val CROSS_PROVIDER_DISTANCE_METERS = 5.0
        const val METERS_PER_RADIAN = 6_371_000.0
    }
}
