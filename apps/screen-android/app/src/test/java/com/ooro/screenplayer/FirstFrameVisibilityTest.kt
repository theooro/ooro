package com.ooro.screenplayer

import com.ooro.screenplayer.player.FirstFrameState
import com.ooro.screenplayer.player.FirstFrameVisibility
import com.ooro.screenplayer.player.KEEP_VIDEO_PLACEHOLDER_THRESHOLD_MS
import com.ooro.screenplayer.player.keepsVideoPlaceholderVisible
import com.ooro.screenplayer.player.keepsImagePlaceholderVisible
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class FirstFrameVisibilityTest {
    @Test fun placeholderRemainsUntilMedia3ConfirmsRenderedFrame() {
        val visibility = FirstFrameVisibility()
        visibility.begin(100)
        assertTrue(keepsVideoPlaceholderVisible(visibility.state))
        assertEquals(750L, visibility.rendered(850))
        assertEquals(FirstFrameState.RENDERED, visibility.state)
        assertFalse(keepsVideoPlaceholderVisible(visibility.state))
    }

    @Test fun delayedFrameIsReportedAtPhysicalCaptureThresholdWithoutWallClockSleep() {
        val visibility = FirstFrameVisibility()
        visibility.begin(1_000)
        assertNull(visibility.markSlow(1_000 + KEEP_VIDEO_PLACEHOLDER_THRESHOLD_MS - 1))
        assertEquals(KEEP_VIDEO_PLACEHOLDER_THRESHOLD_MS, visibility.markSlow(1_000 + KEEP_VIDEO_PLACEHOLDER_THRESHOLD_MS))
        assertEquals(FirstFrameState.SLOW, visibility.state)
        assertTrue(keepsVideoPlaceholderVisible(visibility.state))
        assertEquals(5_250L, visibility.rendered(6_250))
        assertFalse(keepsVideoPlaceholderVisible(visibility.state))
    }

    @Test fun failedBeforeFirstFrameNeverTransitionsToVisiblePlayback() {
        val visibility = FirstFrameVisibility()
        visibility.begin(20)
        assertEquals(900L, visibility.failed(920))
        assertEquals(FirstFrameState.FAILED, visibility.state)
        assertTrue(keepsVideoPlaceholderVisible(visibility.state))
        assertNull(visibility.rendered(1_000))
    }

    @Test fun imagePlaceholderStaysUpAfterDecodeUntilComposeDrawsTheImage() {
        assertTrue(keepsImagePlaceholderVisible(imageDecoded = false, firstDrawCompleted = false))
        assertTrue(keepsImagePlaceholderVisible(imageDecoded = true, firstDrawCompleted = false))
        assertFalse(keepsImagePlaceholderVisible(imageDecoded = true, firstDrawCompleted = true))
        assertTrue(keepsImagePlaceholderVisible(imageDecoded = false, firstDrawCompleted = true))
    }
}
