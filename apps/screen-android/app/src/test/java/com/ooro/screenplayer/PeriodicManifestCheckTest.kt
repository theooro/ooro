package com.ooro.screenplayer

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PeriodicManifestCheckTest {
    @Test fun checksAreLimitedToPairedScreensWithValidatedInternet() {
        assertFalse(shouldRunPeriodicManifestCheck(isPaired = false, hasValidatedInternet = true))
        assertFalse(shouldRunPeriodicManifestCheck(isPaired = true, hasValidatedInternet = false))
        assertFalse(shouldRunPeriodicManifestCheck(isPaired = false, hasValidatedInternet = false))
        assertTrue(shouldRunPeriodicManifestCheck(isPaired = true, hasValidatedInternet = true))
    }

    @Test fun intervalIsExactlyThreeMinutes() {
        assertTrue(PERIODIC_MANIFEST_CHECK_INTERVAL_MILLIS == 3 * 60 * 1_000L)
    }
}
