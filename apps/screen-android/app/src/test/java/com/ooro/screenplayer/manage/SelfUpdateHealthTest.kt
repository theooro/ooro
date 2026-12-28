package com.ooro.screenplayer.manage

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SelfUpdateHealthTest {
    @Test fun anUpdatedPlayerIsHealthyOnlyAfterItHasSyncedSinceTheUpdate() {
        assertFalse(selfUpdateHealthy(lastSyncAtMillis = null, installedAtMillis = 1_000))
        assertFalse(selfUpdateHealthy(lastSyncAtMillis = 999, installedAtMillis = 1_000))
        assertFalse(selfUpdateHealthy(lastSyncAtMillis = 1_000, installedAtMillis = 1_000))
        assertTrue(selfUpdateHealthy(lastSyncAtMillis = 1_001, installedAtMillis = 1_000))
    }
}
