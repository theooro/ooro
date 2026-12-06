package com.ooro.deviceagent.kiosk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class KioskPolicyControllerTest {
    @Test fun policyIsAppliedOnlyWhenDeviceOsIsDeviceOwnerAndScreenPlayerIsInstalled() {
        var calls = 0
        assertEquals(KioskPolicyResult.NOT_DEVICE_OWNER, applyKioskPolicyIfOwner(false, true) { calls++ })
        assertEquals(KioskPolicyResult.SCREEN_PLAYER_NOT_INSTALLED, applyKioskPolicyIfOwner(true, false) { calls++ })
        assertEquals(0, calls)
        assertEquals(KioskPolicyResult.APPLIED, applyKioskPolicyIfOwner(true, true) { calls++ })
        assertEquals(1, calls)
    }

    @Test fun policyExceptionsAreReportedAsFailureWithoutEscapingTheOperation() {
        val result = applyKioskPolicyIfOwner(true, true) { throw SecurityException("policy rejected") }
        assertEquals(KioskPolicyResult.FAILED, result)
    }

    @Test fun screenPlayerStartsLockTaskOnlyWhenAndroidReportsAllowlisted() {
        assertTrue(lockTaskStartPermitted(29, true))
        assertFalse(lockTaskStartPermitted(29, false))
        assertFalse(lockTaskStartPermitted(22, true))
    }
}
