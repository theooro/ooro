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

    @Test fun commandsArePolledOftenWithJitterAndBackOffWhileFailing() {
        val random = Random(3)
        assertTrue(List(1_000) { commandPollDelayMillis(0, random) }.all { it in 15_000 until 18_000 })
        assertTrue(commandPollDelayMillis(1, random) in 30_000 until 33_000)
        assertTrue(commandPollDelayMillis(2, random) in 60_000 until 63_000)
        assertTrue(commandPollDelayMillis(50, random) in 90_000 until 93_000)
    }
}
