package com.ooro.driver

import com.ooro.driver.location.LocationQualityPolicy
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LocationQualityPolicyTest {
    @Test fun acceptsFreshFiniteLocationWithinAccuracyBoundary() {
        assertTrue(LocationQualityPolicy.accept(12.5f, 1_000))
        assertTrue(LocationQualityPolicy.accept(10_000f, 60_000))
    }

    @Test fun rejectsStaleFutureInvalidAndVeryLowConfidenceFixes() {
        assertFalse(LocationQualityPolicy.accept(12f, 60_001))
        assertFalse(LocationQualityPolicy.accept(12f, -1))
        assertFalse(LocationQualityPolicy.accept(Float.NaN, 0))
        assertFalse(LocationQualityPolicy.accept(10_001f, 0))
        assertFalse(LocationQualityPolicy.accept(-1f, 0))
    }
}
