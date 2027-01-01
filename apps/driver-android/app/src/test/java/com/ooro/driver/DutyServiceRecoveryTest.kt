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

    @Test fun dutyEndedOnThisPhoneNeverResumesWhileTheServerStillReportsIt() {
        assertFalse(DutyServiceRecoveryPolicy.shouldStart("ended-duty", null, setOf("ended-duty")))
        assertTrue(DutyServiceRecoveryPolicy.shouldStart("next-duty", null, setOf("ended-duty")))
    }
}
