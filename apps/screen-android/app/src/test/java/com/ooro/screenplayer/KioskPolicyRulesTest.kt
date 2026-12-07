package com.ooro.screenplayer

import com.ooro.screenplayer.kiosk.lockTaskStartPermitted
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class KioskPolicyRulesTest {
    @Test fun lockTaskStartsOnlyAfterAndroidConfirmsAllowlisting() {
        assertTrue(lockTaskStartPermitted(29, allowlisted = true))
        assertFalse(lockTaskStartPermitted(29, allowlisted = false))
        assertFalse(lockTaskStartPermitted(22, allowlisted = true))
    }
}
