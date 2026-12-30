package com.ooro.driver

import com.ooro.driver.location.LocationSamplingPolicy
import org.junit.Assert.assertEquals
import org.junit.Test

class LocationSamplingPolicyTest {
    @Test fun finePermissionUsesOneSecondRequestsWhenMoving() {
        assertEquals(1_000L, LocationSamplingPolicy.intervalMillis(true, 1.0f, null))
        assertEquals(1_000L, LocationSamplingPolicy.intervalMillis(true, null, 1.4f))
    }

    @Test fun finePermissionAdaptsToStationaryCadence() {
        assertEquals(15_000L, LocationSamplingPolicy.intervalMillis(true, 0.2f, null))
        assertEquals(15_000L, LocationSamplingPolicy.intervalMillis(true, null, null))
        assertEquals(15_000L, LocationSamplingPolicy.intervalMillis(true, Float.NaN, Float.POSITIVE_INFINITY))
    }

    @Test fun coarsePermissionKeepsConservativeCadence() {
        assertEquals(30_000L, LocationSamplingPolicy.intervalMillis(false, 12f, 12f))
    }
}
