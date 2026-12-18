package com.ooro.screenplayer

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AudiencePlaybackUiContractTest {
    @Test fun emptyPlaybackUsesFallbackWhileEitherAuthorizedLaneKeepsContentVisible() {
        assertTrue(shouldShowFullScreenEmptyFallback(hasPrimaryCreative = false, hasSponsorCreative = false))
        assertFalse(shouldShowFullScreenEmptyFallback(hasPrimaryCreative = true, hasSponsorCreative = false))
        assertFalse(shouldShowFullScreenEmptyFallback(hasPrimaryCreative = false, hasSponsorCreative = true))
        assertFalse(shouldShowFullScreenEmptyFallback(hasPrimaryCreative = true, hasSponsorCreative = true))
    }
}
