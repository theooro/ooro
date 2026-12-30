package com.ooro.driver

import android.app.Application
import android.content.Context
import android.location.Location
import androidx.room.Room
import androidx.room.withTransaction
import androidx.test.core.app.ApplicationProvider
import com.ooro.driver.data.DriverDatabase
import com.ooro.driver.data.PulseQueueEntity
import com.ooro.driver.network.DriverApi
import com.ooro.driver.network.MockDriverApi
import com.ooro.driver.pulse.*
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.time.Instant
import java.util.UUID

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class)
class PulseNativeTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val db = Room.inMemoryDatabaseBuilder(context, DriverDatabase::class.java).allowMainThreadQueries().build()
    private var clock = Instant.parse("2026-12-30T00:00:00Z").toEpochMilli()
    private lateinit var settings: PulseSettings
    private lateinit var pulse: PulseNative
    private val granted = PulseConsent("GRANTED", 1, "synthetic-hash", true, "Optional", "Synthetic wording", true)
    @Before fun prepare() {
        context.getSharedPreferences("driver_pulse", Context.MODE_PRIVATE).edit().clear().commit()
        settings = PulseSettings(context) { clock }
        settings.remember("alice", granted)
        pulse = PulseNative(db, settings, enabled = true) { clock }
    }
    @After fun close() = db.close()
    private fun fix() = Location("gps").apply { latitude = 12.9; longitude = 77.5; accuracy = 5f; speed = 4f }
    private suspend fun capture(owner: String = "alice", current: String = owner) = pulse.capture(owner, { current }, "duty-synthetic", "synthetic-installation", fix(), Instant.ofEpochMilli(clock))
    private fun api(answer: (JSONObject) -> PulseReceipt): DriverApi = object : DriverApi by MockDriverApi() {
        override suspend fun pulseConsent() = granted
        override suspend fun sendPulseBatch(payload: String) = answer(JSONObject(payload))
    }
    @Test fun pilotIsOffByDefaultAndNoPointCanCaptureWithoutCurrentFreshConsent() = runBlocking {
        assertFalse(BuildConfig.PULSE_ENABLED)
        assertFalse(PulseNative(db, settings).capture("alice", { "alice" }, "duty", "installation", fix(), Instant.ofEpochMilli(clock)))
        assertFalse(capture("bob"))
        clock += PulseSettings.CONSENT_FRESH_MS + 1
        assertFalse(capture())
        settings.remember("alice", granted)
        assertFalse(capture(current = "bob"))
        assertEquals(0, db.pulse().count())
    }
    @Test fun nativeCapturePreservesUnknownAccuracyAndRejectsImpossibleCoordinates() = runBlocking {
        assertTrue(capture())
        val batch = db.pulse().pending("alice", 10).single()
        val sample = JSONObject(batch.payload).getJSONArray("samples").getJSONObject(0)
        assertEquals(4.0, sample.getDouble("speedMps"), 0.001)
        assertFalse("unreported speed accuracy is absent, never zero", sample.has("speedAccuracyMps"))
        assertFalse("unreported bearing is absent", sample.has("bearingDeg"))
        assertNull(pulseLocation(fix().apply { latitude = 100.0 }, Instant.ofEpochMilli(clock), 1, UUID.randomUUID().toString()))
    }
    @Test fun retryUsesIdenticalPayloadAndOnlyMatchingBackendReceiptRemovesIt() = runBlocking {
        capture()
        val before = db.pulse().pending("alice", 10).single()
        val attempts = mutableListOf<String>()
        val server = api { row ->
            attempts += row.toString()
            val status = if (attempts.size < 3) "RETRY" else "STORED"
            PulseReceipt(if (attempts.size == 1) "wrong-batch" else row.getString("batchId"), "server-receipt", mapOf(before.eventId to (status to null)))
        }
        assertTrue(pulse.upload("alice", { "alice" }, server))
        assertTrue(pulse.upload("alice", { "alice" }, server))
        assertFalse(pulse.upload("alice", { "alice" }, server))
        assertEquals(3, attempts.size)
        assertEquals(1, attempts.toSet().size)
        assertEquals(0, db.pulse().count())
    }
    @Test fun permanentRejectionStaysQuarantinedAndAnotherDriversQueueIsNeverSent() = runBlocking {
        capture()
        settings.remember("bob", granted)
        capture("bob")
        val point = db.pulse().pending("alice", 10).single()
        val server = api { row ->
            assertEquals(point.batchId, row.getString("batchId"))
            PulseReceipt(point.batchId, "receipt", mapOf(point.eventId to ("REJECTED" to "OUTSIDE_SESSION")))
        }
        assertFalse(pulse.upload("alice", { "alice" }, server))
        assertEquals(2, db.pulse().count())
        assertTrue(db.pulse().pending("alice", 10).isEmpty())
        assertEquals(1, db.pulse().pending("bob", 10).size)
    }
    @Test fun offlineWithdrawalStopsImmediatelyAndRetriesBeforeAnyFurtherUpload() = runBlocking {
        capture()
        settings.remember("bob", granted); capture("bob")
        val offline = object : DriverApi by MockDriverApi() { override suspend fun withdrawPulseConsent() { throw java.io.IOException("offline") } }
        try { pulse.withdraw("alice", offline); fail("network must fail") } catch (_: java.io.IOException) { }
        assertFalse(settings.collectable("alice"))
        assertTrue(settings.pendingWithdrawal("alice"))
        assertEquals(0, db.pulse().countFor("alice"))
        assertEquals(1, db.pulse().countFor("bob"))
        var withdrawals = 0
        val online = object : DriverApi by MockDriverApi() {
            override suspend fun withdrawPulseConsent() { withdrawals++ }
            override suspend fun pulseConsent(): PulseConsent = error("pending withdrawal comes first")
            override suspend fun sendPulseBatch(payload: String): PulseReceipt = error("withdrawn data must not upload")
        }
        assertFalse(pulse.upload("alice", { "alice" }, online))
        assertEquals(1, withdrawals)
        assertFalse(settings.pendingWithdrawal("alice"))
    }
    @Test fun queueHasHardStorageBoundAndExpiryIsDriverScopedAndVisible() = runBlocking {
        db.withTransaction { repeat(PulseNative.MAX_QUEUE) { db.pulse().add(PulseQueueEntity("full-$it", "event-$it", "bob", "{}", clock)) } }
        assertFalse(capture())
        assertEquals(PulseNative.MAX_QUEUE, db.pulse().count())
        db.pulse().deleteFor("bob")
        capture(); settings.remember("bob", granted); capture("bob")
        clock += PulseNative.RETENTION_MS + 1
        pulse.expire("alice")
        assertEquals(1, settings.expired("alice"))
        assertEquals(0, db.pulse().countFor("alice"))
        assertEquals(1, db.pulse().countFor("bob"))
    }    @Test fun disablingPilotStillPurgesExpiredRawDataWithoutUploadingIt() = runBlocking {
        capture(); settings.remember("bob", granted); capture("bob")
        clock += PulseNative.RETENTION_MS + 1
        val disabled = PulseNative(db, settings, enabled = false) { clock }
        val neverSend = api { error("disabled pilot must never send") }
        assertFalse(disabled.upload("alice", { "alice" }, neverSend))
        assertEquals(0, db.pulse().count())
        assertEquals(1, settings.expired("alice"))
        assertEquals(1, settings.expired("bob"))
    }

}
