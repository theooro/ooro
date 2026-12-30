package com.ooro.screenplayer

import com.ooro.screenplayer.trustedtime.*
import org.junit.Assert.*
import org.junit.Test
import java.time.Instant

class TrustedTimePolicyTest {
    private class FakeTime(
        var wall: Instant = Instant.parse("2026-06-01T12:00:00Z"),
        var elapsed: Long = 50_000L,
        var boot: String? = "boot-42",
    ) : TrustedTimeEnvironment {
        override fun wallClockInstant() = wall
        override fun elapsedRealtimeMillis() = elapsed
        override fun bootIdentity() = boot
    }

    private val serverTime = Instant.parse("2026-06-01T12:00:00Z")
    private fun anchor(time: FakeTime = FakeTime(), server: Instant = serverTime) =
        TrustedTimePolicy.createAnchor(server, time.elapsed, time.boot, "device-1", "screen-1", null).getOrThrow()

    @Test fun offlineScheduleTimeIgnoresWallClockFarAheadOrBehind() {
        val time = FakeTime()
        val saved = anchor(time)
        time.elapsed += 60 * 60 * 1_000L
        time.wall = Instant.parse("2040-01-01T00:00:00Z")
        val ahead = TrustedTimePolicy.resolve(saved, time.elapsed, time.boot, "device-1", "screen-1")
        time.wall = Instant.parse("2001-01-01T00:00:00Z")
        val behind = TrustedTimePolicy.resolve(saved, time.elapsed, time.boot, "device-1", "screen-1")
        val expected = serverTime.plusSeconds(60 * 60L)
        assertEquals(expected, (ahead as TrustedTimeResult.Known).instant)
        assertEquals(expected, (behind as TrustedTimeResult.Known).instant)
    }

    @Test fun elapsedRealtimeAdvancesTrustedUtcDuringOfflinePlayback() {
        val time = FakeTime()
        val saved = anchor(time)
        val atAnchor = TrustedTimePolicy.resolve(saved, time.elapsed, time.boot, "device-1", "screen-1") as TrustedTimeResult.Known
        time.elapsed += 5_123L
        val later = TrustedTimePolicy.resolve(saved, time.elapsed, time.boot, "device-1", "screen-1") as TrustedTimeResult.Known
        assertEquals(5_123L, later.ageMillis)
        assertEquals(atAnchor.instant.plusMillis(5_123L), later.instant)
    }

    @Test fun rebootAndMonotonicResetInvalidatePersistedAnchor() {
        val time = FakeTime()
        val saved = anchor(time)
        assertEquals(TrustedTimeUnknownReason.BOOT_CHANGED,
            (TrustedTimePolicy.resolve(saved, time.elapsed + 1, "boot-43", "device-1", "screen-1") as TrustedTimeResult.Unknown).reason)
        assertEquals(TrustedTimeUnknownReason.MONOTONIC_CLOCK_RESET,
            (TrustedTimePolicy.resolve(saved, time.elapsed - 1, time.boot, "device-1", "screen-1") as TrustedTimeResult.Unknown).reason)
    }

    @Test fun malformedCorruptExpiredAndWrongIdentityAnchorsFailClosed() {
        val time = FakeTime()
        val saved = anchor(time)
        assertEquals(TrustedTimeUnknownReason.INTEGRITY_CHECK_FAILED,
            (TrustedTimePolicy.resolve(saved.copy(elapsedRealtimeMillis = saved.elapsedRealtimeMillis + 1), time.elapsed, time.boot, "device-1", "screen-1") as TrustedTimeResult.Unknown).reason)
        assertEquals(TrustedTimeUnknownReason.MALFORMED_ANCHOR,
            (TrustedTimePolicy.resolve(saved.copy(formatVersion = 999), time.elapsed, time.boot, "device-1", "screen-1") as TrustedTimeResult.Unknown).reason)
        assertEquals(TrustedTimeUnknownReason.ANCHOR_TOO_OLD,
            (TrustedTimePolicy.resolve(saved, time.elapsed + MAX_TRUSTED_TIME_ANCHOR_AGE_MILLIS + 1, time.boot, "device-1", "screen-1") as TrustedTimeResult.Unknown).reason)
        assertEquals(TrustedTimeUnknownReason.DEVICE_IDENTITY_MISMATCH,
            (TrustedTimePolicy.resolve(saved, time.elapsed, time.boot, "device-2", "screen-1") as TrustedTimeResult.Unknown).reason)
        assertEquals(TrustedTimeUnknownReason.NO_ANCHOR,
            (TrustedTimePolicy.resolve(null, time.elapsed, time.boot, "device-1", "screen-1") as TrustedTimeResult.Unknown).reason)
    }

    @Test fun serverTimeRollbackIsRejectedInsteadOfReplacingAnchor() {
        val time = FakeTime()
        val saved = anchor(time)
        val result = TrustedTimePolicy.createAnchor(serverTime.minusMillis(1), time.elapsed + 10, time.boot, "device-1", "screen-1", saved)
        assertTrue(result.isFailure)
        assertTrue(result.exceptionOrNull()?.message.orEmpty().contains(TrustedTimeUnknownReason.SERVER_TIME_ROLLBACK.name))
        val derivedNow = serverTime.plusSeconds(60)
        val sameOldSample = TrustedTimePolicy.createAnchor(serverTime, time.elapsed + 60_000L, time.boot,
            "device-1", "screen-1", saved, derivedNow)
        assertTrue("a repeated but older response Date must not move trusted schedule time backwards", sameOldSample.isFailure)
    }

    @Test fun reconnectWithNewerAuthenticatedServerTimeRefreshesAnchor() {
        val time = FakeTime()
        val first = anchor(time)
        time.elapsed += 60_000L
        val refreshedServerTime = serverTime.plusSeconds(60)
        val refreshed = TrustedTimePolicy.createAnchor(refreshedServerTime, time.elapsed, time.boot,
            "device-1", "screen-1", first).getOrThrow()
        assertEquals(refreshedServerTime,
            (TrustedTimePolicy.resolve(refreshed, time.elapsed, time.boot, "device-1", "screen-1") as TrustedTimeResult.Known).instant)
        assertNotEquals(first.integritySha256, refreshed.integritySha256)
    }

    @Test fun resolverRequiresExpectedDeviceAndScreenIdentity() {
        val time = FakeTime()
        val saved = anchor(time)
        assertEquals(TrustedTimeUnknownReason.DEVICE_IDENTITY_MISMATCH,
            (TrustedTimePolicy.resolve(saved, time.elapsed, time.boot, "device-1", "another-screen") as TrustedTimeResult.Unknown).reason)
    }

    @Test fun missingServerTimeOrBootIdentityCannotCreateAnchor() {
        val time = FakeTime()
        assertTrue(TrustedTimePolicy.createAnchor(null, time.elapsed, time.boot, "device-1", "screen-1", null).isFailure)
        assertTrue(TrustedTimePolicy.createAnchor(serverTime, time.elapsed, null, "device-1", "screen-1", null).isFailure)
    }
}
