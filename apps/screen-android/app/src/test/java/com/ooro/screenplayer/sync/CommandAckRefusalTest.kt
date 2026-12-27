package com.ooro.screenplayer.sync

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CommandAckRefusalTest {
    @Test fun onlyAFinalAnswerStopsTheRetry() {
        assertTrue(ackRefusedForGood("RESTART_APP", 409))
        assertTrue(ackRefusedForGood("REFRESH_MANIFEST", 404))
        for (status in listOf(null, 401, 429, 500, 503)) assertFalse(ackRefusedForGood("RESTART_APP", status))
        assertFalse(ackRefusedForGood("UNPAIR", 409))
    }
}
