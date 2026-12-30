package com.ooro.screenplayer

import org.junit.Assert.*
import org.junit.Test
import java.time.Instant

class BrightnessTest {
    private val policy = WindowPolicy(40, 90, 80, 50, 360, 1080)
    @Test fun transitionsAtKolkataBoundaries() {
        assertEquals(50, policy.at(Instant.parse("2026-01-01T00:29:59Z")))
        assertEquals(80, policy.at(Instant.parse("2026-01-01T00:30:00Z")))
        assertEquals(50, policy.at(Instant.parse("2026-01-01T12:30:00Z")))
    }
    @Test fun temporaryDimCannotOutliveMonotonicDeadline() {
        assertTrue(dimExpired(Instant.EPOCH, Instant.EPOCH.plusSeconds(120), 121000, 120000))
        assertTrue(dimExpired(Instant.EPOCH.plusSeconds(120), Instant.EPOCH.plusSeconds(120), 1, 120000))
        assertFalse(dimExpired(Instant.EPOCH, Instant.EPOCH.plusSeconds(120), 119999, 120000))
        assertTrue(dimExpired(null, Instant.EPOCH.plusSeconds(120), 0, 120000))
    }
    @Test fun neverBlackOutOrBrightenOnDim() {
        assertEquals(40, dimLevel(42, 40))
        assertEquals(70, dimLevel(80, 40))
        assertNull(dimLevel(30, 40))
        assertNull(dimLevel(50, 0))
        assertTrue(runCatching { policy.copy(night = 39) }.isFailure)
        assertTrue(runCatching { policy.copy(day = 91) }.isFailure)
        assertTrue(runCatching { policy.copy(end = 360) }.isFailure)
    }
}
