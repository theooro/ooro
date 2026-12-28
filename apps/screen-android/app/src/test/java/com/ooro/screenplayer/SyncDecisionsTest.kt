package com.ooro.screenplayer

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class SyncDecisionsTest {
    private val fallbackManifest = com.ooro.screenplayer.model.DeviceManifest(0, "screen-test", "Asia/Kolkata", emptyList(), null)

    @Test fun aRevocationIsAppliedEvenWhenAnotherAssetCannotBeDownloaded() {
        assertTrue(canCommitDownloadedManifest(requiredCount = 2, verifiedCount = 1, revokesActiveContent = true))
        assertFalse(canCommitDownloadedManifest(requiredCount = 2, verifiedCount = 1, revokesActiveContent = false))
        assertTrue(revokesContent(activeItemIds = listOf("a", "b"), incomingItemIds = listOf("b", "c")))
        assertFalse(revokesContent(activeItemIds = listOf("a"), incomingItemIds = listOf("a", "c")))
        assertFalse(revokesContent(activeItemIds = emptyList(), incomingItemIds = listOf("a")))
    }

    @Test fun aBackgroundSyncDoesNotThrowStaffOutOfTheirScreen() {
        val setup = ScreenState.Setup("Enter a new pairing code.", true)
        assertSame(setup, stateAfterSync(setup, repairMode = true, manifest = fallbackManifest))
        assertEquals(ScreenState.Admin(fallbackManifest), stateAfterSync(ScreenState.Admin(null), repairMode = false, manifest = fallbackManifest))
        assertEquals(ScreenState.Player(fallbackManifest), stateAfterSync(ScreenState.Preparing, repairMode = false, manifest = fallbackManifest))
    }
}
