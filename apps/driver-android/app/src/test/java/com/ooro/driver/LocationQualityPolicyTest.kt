package com.ooro.driver

import com.ooro.driver.location.LocationQualityPolicy
import com.ooro.driver.location.LocationCaptureGate
import com.ooro.driver.location.LocationObservationDeduplicator
import com.ooro.driver.location.LocationProviderPolicy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LocationQualityPolicyTest {
    @Test fun rawStorageDoesNotMakeLowQualityPointsEligibleForLiveOrRouteUse() {
        val weak = LocationQualityPolicy.assess(12.5, 77.5, true, 10_000f, 60_000)
        assertTrue(weak.rawAccepted)
        assertFalse(weak.liveMapEligible)
        assertFalse(weak.routeAnalysisEligible)
        assertFalse(weak.radiusQualityCandidate)
        val strong = LocationQualityPolicy.assess(12.5, 77.5, true, 12.5f, 1_000)
        assertTrue(strong.rawAccepted)
        assertTrue(strong.liveMapEligible)
        assertTrue(strong.routeAnalysisEligible)
        assertTrue(strong.radiusQualityCandidate)
    }

    @Test fun rejectsStaleFutureInvalidAndVeryLowConfidenceFixes() {
        assertFalse(LocationQualityPolicy.assess(12.0, 77.0, true, 12f, 600_001).rawAccepted)
        assertFalse(LocationQualityPolicy.assess(12.0, 77.0, true, 12f, -1).rawAccepted)
        assertFalse(LocationQualityPolicy.assess(91.0, 77.0, true, 12f, 0).rawAccepted)
        assertFalse(LocationQualityPolicy.assess(12.0, Double.NaN, true, 12f, 0).rawAccepted)
        assertFalse(LocationQualityPolicy.assess(12.0, 77.0, false, 12f, 0).rawAccepted)
        assertFalse(LocationQualityPolicy.assess(12.0, 77.0, true, Float.NaN, 0).rawAccepted)
        assertFalse(LocationQualityPolicy.assess(12.0, 77.0, true, -1f, 0).rawAccepted)
        assertFalse(LocationQualityPolicy.assess(12.0, 77.0, true, 10_001f, 0).rawAccepted)
    }

    @Test fun delayedCallbacksCannotCrossGenerationDutyOrDriverChanges() {
        assertTrue(LocationCaptureGate.accepts(4, 4, "duty-a", "duty-a", "driver-a", "driver-a", "shift-a", "shift-a"))
        assertFalse(LocationCaptureGate.accepts(4, 5, "duty-a", "duty-a", "driver-a", "driver-a", "shift-a", "shift-a"))
        assertFalse(LocationCaptureGate.accepts(4, 4, "duty-a", "duty-b", "driver-a", "driver-a", "shift-a", "shift-a"))
        assertFalse(LocationCaptureGate.accepts(4, 4, "duty-a", "duty-a", "driver-a", "driver-b", "shift-a", "shift-a"))
        assertFalse(LocationCaptureGate.accepts(4, 4, "duty-a", "duty-a", "driver-a", "driver-a", "shift-a", "shift-b"))
    }

    @Test fun fallbackRequiresEnabledPilotFinePermissionAndFusedFailure() {
        assertTrue(LocationProviderPolicy.shouldUseNativeFallback(true, true, true))
        assertFalse(LocationProviderPolicy.shouldUseNativeFallback(false, true, true))
        assertFalse(LocationProviderPolicy.shouldUseNativeFallback(true, false, true))
        assertFalse(LocationProviderPolicy.shouldUseNativeFallback(true, true, false))
        assertTrue(LocationProviderPolicy.shouldUseNativeFallback(true, LocationProviderPolicy.FusedState.PLAY_SERVICES_MISSING, true))
        assertTrue(LocationProviderPolicy.shouldUseNativeFallback(true, LocationProviderPolicy.FusedState.REGISTRATION_FAILED, true))
        assertTrue(LocationProviderPolicy.shouldUseNativeFallback(true, LocationProviderPolicy.FusedState.UNAVAILABLE, true))
        assertFalse(LocationProviderPolicy.shouldUseNativeFallback(true, LocationProviderPolicy.FusedState.AVAILABLE, true))
        assertFalse(LocationProviderPolicy.shouldUseNativeFallback(true, LocationProviderPolicy.FusedState.PLAY_SERVICES_MISSING, false))
    }

    @Test fun permissionRevocationStopsAndPrecisionChangeRestartsCollection() {
        assertEquals(LocationProviderPolicy.PermissionAction.STOP, LocationProviderPolicy.permissionAction(false, false, true))
        assertEquals(LocationProviderPolicy.PermissionAction.RESTART_WITH_NEW_PRECISION, LocationProviderPolicy.permissionAction(true, false, true))
        assertEquals(LocationProviderPolicy.PermissionAction.RESTART_WITH_NEW_PRECISION, LocationProviderPolicy.permissionAction(true, true, false))
        assertEquals(LocationProviderPolicy.PermissionAction.KEEP, LocationProviderPolicy.permissionAction(true, true, true))
    }

    @Test fun providerTransitionReplayIsDeduplicatedByMonotonicObservationTime() {
        val seen = LocationObservationDeduplicator()
        assertTrue(seen.firstOccurrence(1_000_000_000L))
        assertFalse(seen.firstOccurrence(1_000_000_000L))
        assertFalse(seen.firstOccurrence(0L))
        assertTrue(seen.firstOccurrence(2_000_000_000L))
    }
}
