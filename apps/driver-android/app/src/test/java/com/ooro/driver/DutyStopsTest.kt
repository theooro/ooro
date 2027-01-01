package com.ooro.driver

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.ooro.driver.domain.DutySessionSummary
import com.ooro.driver.duty.DutyStops
import com.ooro.driver.network.DriverApi
import com.ooro.driver.network.MockDriverApi
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class DutyStopsTest {
    private val context get() = ApplicationProvider.getApplicationContext<Context>()

    @Test fun aStopIsKeptPerDriverUntilOoroConfirmsIt() = runBlocking {
        DutyStops.request(context, "driver-a", "duty-1")
        assertEquals(setOf("duty-1"), DutyStops.pending(context, "driver-a"))
        assertTrue("another driver on this phone is not held up", DutyStops.pending(context, "driver-b").isEmpty())
        assertTrue(DutyStops.flush(context, "driver-a", MockDriverApi()))
        assertTrue(DutyStops.pending(context, "driver-a").isEmpty())
    }

    @Test fun aStopThatCannotReachOoroStaysInForceAndIsSentLater() = runBlocking {
        val offline = object : DriverApi by MockDriverApi() {
            override suspend fun stopDuty(sessionId: String, reason: String, idempotencyKey: String): DutySessionSummary = throw java.io.IOException("offline")
        }
        DutyStops.request(context, "driver-c", "duty-2")
        assertFalse(DutyStops.flush(context, "driver-c", offline))
        assertEquals(setOf("duty-2"), DutyStops.pending(context, "driver-c"))
        assertTrue(DutyStops.flush(context, "driver-c", MockDriverApi()))
        assertTrue(DutyStops.pending(context, "driver-c").isEmpty())
    }
}
