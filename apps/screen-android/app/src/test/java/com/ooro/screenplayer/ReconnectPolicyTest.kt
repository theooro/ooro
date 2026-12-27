package com.ooro.screenplayer

import kotlin.random.Random
import org.junit.Assert.assertTrue
import org.junit.Test

class ReconnectPolicyTest {
    @Test fun aFleetIsSpreadOutAndScheduleGoesBeforeHistory() {
        val random = Random(7)
        val sync = List(1_000) { recoverySyncDelayMillis(random) }
        val proof = List(1_000) { recoveryProofDelayMillis(random) }
        assertTrue(sync.all { it in 0 until 10_000 })
        assertTrue(proof.all { it in 10_000 until 30_000 })
        assertTrue("every screen waits for the schedule window first", proof.min() >= sync.max())
        // No single second carries more than a fifth again of an even share.
        assertTrue(sync.groupingBy { it / 1_000 }.eachCount().values.max() <= 125)
    }

    @Test fun aServerDelayIsHonouredAndBounded() {
        assertTrue(busyRetryDelayMillis(3, Random(1)) in 3_000 until 5_000)
        assertTrue(busyRetryDelayMillis(9_999, Random(1)) in 60_000 until 62_000)
    }
}
