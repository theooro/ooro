package com.ooro.screenplayer

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class StartupFrameTelemetryTest {
    @Test fun onlyTheFirstVisibleFrameAfterEachResumeIsMeasuredAsStartup() {
        RuntimeDiagnostics.markActivityResumed(100)
        assertEquals(250L, RuntimeDiagnostics.activityResumeDeltaMs(350))
        assertTrue(RuntimeDiagnostics.markFirstVisibleFrameForActivity())
        assertFalse(RuntimeDiagnostics.markFirstVisibleFrameForActivity())

        RuntimeDiagnostics.markActivityResumed(500)
        assertEquals(10L, RuntimeDiagnostics.activityResumeDeltaMs(510))
        assertTrue(RuntimeDiagnostics.markFirstVisibleFrameForActivity())
    }
}
