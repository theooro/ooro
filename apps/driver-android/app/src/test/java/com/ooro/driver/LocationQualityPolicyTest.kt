package com.ooro.driver

import com.ooro.driver.location.LocationQualityPolicy
import com.ooro.driver.location.LocationCaptureGate
import com.ooro.driver.location.LocationObservationDeduplicator
import com.ooro.driver.location.LocationProviderPolicy
import com.ooro.driver.location.LocationProviderLifecycle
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

    @Test fun permissionRevocationStopsAndPrecisionChangeRestartsCollection() {
        assertEquals(LocationProviderPolicy.PermissionAction.STOP, LocationProviderPolicy.permissionAction(false, false, true))
        assertEquals(LocationProviderPolicy.PermissionAction.RESTART_WITH_NEW_PRECISION, LocationProviderPolicy.permissionAction(true, false, true))
        assertEquals(LocationProviderPolicy.PermissionAction.RESTART_WITH_NEW_PRECISION, LocationProviderPolicy.permissionAction(true, true, false))
        assertEquals(LocationProviderPolicy.PermissionAction.KEEP, LocationProviderPolicy.permissionAction(true, true, true))
        val lifecycle = LocationProviderLifecycle()
        lifecycle.begin(8, locationEngineEnabled = true, hasFinePermission = true)
        assertTrue(lifecycle.registrationFailed(8))
        if (LocationProviderPolicy.permissionAction(false, false, true) == LocationProviderPolicy.PermissionAction.STOP) lifecycle.stop()
        assertFalse("permission revocation stops native collection", lifecycle.acceptsNativeCallback(8))
    }

    @Test fun providerLifecycleFallsBackOnRegistrationFailureAndStopsOnRecoveryOrShutdown() {
        val lifecycle = LocationProviderLifecycle()
        lifecycle.begin(1, locationEngineEnabled = false, hasFinePermission = true)
        assertFalse(lifecycle.registrationFailed(1))
        assertFalse(lifecycle.acceptsNativeCallback(1))

        lifecycle.begin(2, locationEngineEnabled = true, hasFinePermission = false)
        assertFalse(lifecycle.fusedUnavailable(2))
        assertFalse(lifecycle.acceptsNativeCallback(2))

        lifecycle.begin(3, locationEngineEnabled = true, hasFinePermission = true)
        assertTrue(lifecycle.registrationFailed(3))
        assertTrue(lifecycle.acceptsNativeCallback(3))
        assertTrue(lifecycle.fusedAvailable(3))
        assertFalse("a delayed native callback after Fused recovery is ignored", lifecycle.acceptsNativeCallback(3))

        assertTrue(lifecycle.fusedUnavailable(3))
        assertTrue(lifecycle.acceptsNativeCallback(3))
        lifecycle.stop()
        assertFalse("service shutdown invalidates native callbacks", lifecycle.acceptsNativeCallback(3))
        assertFalse("late provider events cannot restart fallback after shutdown", lifecycle.fusedUnavailable(3))
    }

    @Test fun newCaptureGenerationInvalidatesOldProviderCallbacks() {
        val lifecycle = LocationProviderLifecycle()
        lifecycle.begin(10, locationEngineEnabled = true, hasFinePermission = true)
        assertTrue(lifecycle.registrationFailed(10))
        lifecycle.begin(11, locationEngineEnabled = true, hasFinePermission = true)
        assertFalse(lifecycle.acceptsNativeCallback(10))
        assertFalse(lifecycle.fusedAvailable(10))
        assertFalse(lifecycle.fusedUnavailable(10))
        assertFalse(lifecycle.acceptsNativeCallback(11))
    }

    @Test fun providerTransitionReplayIsDeduplicatedByMonotonicObservationTime() {
        val seen = LocationObservationDeduplicator()
        assertTrue(seen.firstOccurrence(1_000_000_000L, 12.0, 77.0, "FUSED"))
        assertFalse(seen.firstOccurrence(1_000_000_000L, 12.0, 77.0, "FUSED"))
        assertFalse(seen.firstOccurrence(0L, 12.0, 77.0, "FUSED"))
        assertTrue(seen.firstOccurrence(2_000_000_000L, 12.0, 77.0, "FUSED"))
    }

    @Test fun crossProviderTransitionDeduplicatesNearbyCallbacksButKeepsDistinctObservations() {
        val seen = LocationObservationDeduplicator()
        assertTrue(seen.firstOccurrence(1_000_000_000L, 12.0, 77.0, "FUSED"))
        assertFalse(seen.firstOccurrence(1_100_000_000L, 12.00001, 77.00001, "NATIVE_GNSS"))
        assertTrue("a distinct one-second moving sample is retained", seen.firstOccurrence(2_000_000_000L, 12.00004, 77.0, "NATIVE_GNSS"))
        assertTrue("the next moving sample is retained", seen.firstOccurrence(3_000_000_000L, 12.00008, 77.0, "FUSED"))
    }
}
