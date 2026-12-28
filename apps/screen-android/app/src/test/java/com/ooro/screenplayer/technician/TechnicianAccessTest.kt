package com.ooro.screenplayer.technician

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class TechnicianAccessTest {
    private val secret = "12345678901234567890123456789012".toByteArray()
    private val grant = TechnicianGrant(secret, listOf(recoveryEntry("ALPHA-RECOVERY-1", "c2FsdA==")))
    private var state = TechnicianState()
    private fun attempt(code: String, trusted: Long? = 1_800_000_000L, tick: Long = 1_000_000L, config: TechnicianGrant? = grant, boot: Int = 1): TechnicianResult {
        val (result, next) = verifyTechnician(code, config, state, trusted, tick, boot)
        state = next
        return result
    }

    @Test fun nothingOpensWithoutProvisionedSecurityConfiguration() {
        assertEquals(TechnicianResult.NOT_CONFIGURED, attempt("00000000", config = null))
        assertEquals(TechnicianResult.NOT_CONFIGURED, attempt("", config = null))
    }

    @Test fun aCodeIsGoodOnlyForItsOwnDeviceAndTimeWindow() {
        val code = technicianCode(secret, 1_800_000_000L)
        assertEquals(8, code.length)
        assertNotEquals(code, technicianCode("another-device-secret-000000000000".toByteArray(), 1_800_000_000L))
        assertEquals(TechnicianResult.GRANTED, attempt(code))
        state = TechnicianState()
        assertEquals("the previous window is still accepted", TechnicianResult.GRANTED, attempt(code, trusted = 1_800_000_000L + 600))
        state = TechnicianState()
        assertEquals(TechnicianResult.REFUSED, attempt(code, trusted = 1_800_000_000L + 1_200))
    }

    @Test fun theKnownVectorStaysStableForTheBackend() {
        // HMAC-SHA256 over the 10-minute counter, dynamically truncated, 8 digits.
        assertEquals("54337846", technicianCode(secret, 1_800_000_000L))
    }

    @Test fun withoutTrustedTimeOnlyASingleUseRecoveryCodeWorks() {
        assertEquals(TechnicianResult.REFUSED, attempt(technicianCode(secret, 1_800_000_000L), trusted = null))
        assertEquals(TechnicianResult.GRANTED, attempt("alpha-recovery-1", trusted = null))
        assertEquals(TechnicianResult.REFUSED, attempt("alpha-recovery-1", trusted = null))
    }

    @Test fun repeatedFailuresLockOutAndARebootDoesNotClearTheLock() {
        repeat(4) { assertEquals(TechnicianResult.REFUSED, attempt("99999999")) }
        assertEquals(TechnicianResult.LOCKED, attempt("99999999"))
        val good = technicianCode(secret, 1_800_000_000L)
        assertEquals(TechnicianResult.LOCKED, attempt(good, tick = 1_000_000L + 299_000))
        assertEquals("a restarted clock restarts the lock", TechnicianResult.LOCKED, attempt(good, tick = 5_000L, boot = 2))
        assertEquals(TechnicianResult.LOCKED, attempt(good, tick = 304_000L, boot = 2))
        assertEquals(TechnicianResult.GRANTED, attempt(good, tick = 305_000L, boot = 2))
        assertEquals(0, state.failures)
    }

    @Test fun eachFurtherLockLastsLonger() {
        repeat(5) { attempt("99999999") }
        repeat(5) { attempt("99999999", tick = 2_000_000L) }
        assertEquals(TechnicianResult.LOCKED, attempt("99999999", tick = 2_000_000L + 599_000))
    }

    @Test fun aSessionExpires() {
        assertFalse(technicianSessionExpired(openedAtTick = 1_000, nowTick = 600_999))
        assertTrue(technicianSessionExpired(openedAtTick = 1_000, nowTick = 601_000))
    }
}
