package com.ooro.driver

import com.ooro.driver.duty.DutyServiceRecoveryPolicy
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DutyServiceRecoveryTest {
    @Test fun activeDutyRestartsAfterColdProcessOrAssignmentChange() {
        assertTrue(DutyServiceRecoveryPolicy.shouldStart("active-duty", null))
        assertTrue(DutyServiceRecoveryPolicy.shouldStart("new-duty", "previous-duty"))
        assertFalse(DutyServiceRecoveryPolicy.shouldStart("active-duty", "active-duty"))
        assertFalse(DutyServiceRecoveryPolicy.shouldStart(null, null))
        assertFalse(DutyServiceRecoveryPolicy.shouldStart("", null))
    }
}
