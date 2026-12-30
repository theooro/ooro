package com.ooro.screenplayer.sync

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CommandAckRefusalTest {
    @Test fun onlyAFinalAnswerStopsTheRetry() {
        for (code in listOf("COMMAND_EXPIRED", "COMMAND_CLOSED", "NOT_FOUND")) assertTrue(ackRefusedForGood("RESTART_APP", code))
        // A state conflict can be two answers crossing, so it is tried again.
        for (code in listOf(null, "COMMAND_STATE_CONFLICT", "UNAUTHORIZED", "INTERNAL_ERROR")) assertFalse(ackRefusedForGood("RESTART_APP", code))
        assertFalse(ackRefusedForGood("UNPAIR", "COMMAND_EXPIRED"))
    }
}
