package com.ooro.screenplayer

import com.ooro.screenplayer.api.LinkedPhoneLocation
import com.ooro.screenplayer.api.linkedPhoneLocationEligible
import java.time.Instant
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LinkedPhoneLocationTest {
    private val now = Instant.parse("2026-12-31T12:00:00Z")
    private fun fix(
        observedAt: Instant = now.minusSeconds(2), accuracy: Double = 12.0,
        displayId: String = "display-a", epoch: String = "shift-a", source: String = "FUSED_HIGH_ACCURACY",
    ) = LinkedPhoneLocation(
        eventId = "event-a", driverId = "driver-a", installationId = "installation-a", displayId = displayId,
        vehicleId = "vehicle-a", shiftId = "shift-a", assignmentEpoch = epoch, observedAt = observedAt,
        latitude = 12.9716, longitude = 77.5946, accuracyM = accuracy, speedMps = 4.0,
        bearingDegrees = 80.0, source = source, sourceSequence = 4, expiresAt = observedAt.plusSeconds(15),
    )

    @Test fun acceptsOnlyFreshAccurateAssignmentBoundPhoneFixes() {
        assertTrue(linkedPhoneLocationEligible(fix(), "display-a", now))
        assertFalse(linkedPhoneLocationEligible(fix(accuracy = 101.0), "display-a", now))
        assertFalse(linkedPhoneLocationEligible(fix(observedAt = now.minusSeconds(16)), "display-a", now))
        assertFalse(linkedPhoneLocationEligible(fix(displayId = "display-b"), "display-a", now))
        assertFalse(linkedPhoneLocationEligible(fix(epoch = "old-shift"), "display-a", now))
        assertFalse(linkedPhoneLocationEligible(fix(source = "SCREEN_NATIVE"), "display-a", now))
    }
}
