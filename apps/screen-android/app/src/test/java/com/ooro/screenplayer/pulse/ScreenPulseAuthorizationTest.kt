package com.ooro.screenplayer.pulse

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import android.content.Context
import com.ooro.screenplayer.data.OoroDatabase
import com.ooro.screenplayer.data.ScreenPulseEntity
import com.ooro.screenplayer.api.DeviceApi
import com.ooro.screenplayer.model.DeviceCredentials
import com.ooro.screenplayer.model.DeviceManifest
import com.ooro.screenplayer.model.PlayerStatus
import com.ooro.screenplayer.model.PairRequest
import com.ooro.screenplayer.model.PairResponse
import com.ooro.screenplayer.model.ProofOfPlay
import com.ooro.screenplayer.api.ProofUploadResult
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class ScreenPulseAuthorizationTest {
    @Test fun trustedTimeCannotMoveBackwardsOrSurviveReboot() {
        val anchor = ScreenPulseTimeAnchor(serverTimeMillis = 1_000, elapsedMillis = 500, bootCount = 7)
        assertEquals(1_010L, anchor.now(510, 7))
        assertNull(anchor.now(499, 7))
        assertNull(anchor.now(510, 8))
        assertNull(ScreenPulseTimeAnchor(1_000, 500, -1).now(510, -1))
    }

    @Test fun leaseExpiresAgainstMonotonicClockAndWithdrawalClearsImmediately() {
        val context = JSONObject()
            .put("producer", JSONObject().put("id", "screen-device").put("type", "SCREEN_NATIVE"))
            .put("dutySessionId", "duty").put("shiftId", "assignment").put("consentVersion", 1)
            .put("serverTime", "2026-12-30T00:00:00Z")
            .put("expiresAt", "2026-12-30T00:00:20Z")
        val installed = ScreenPulseAuthorization.install("screen", context, 10_000)
        assertEquals(installed, ScreenPulseAuthorization.current(29_999))
        assertNull(ScreenPulseAuthorization.current(30_000))

        ScreenPulseAuthorization.install("screen", context, 40_000)
        ScreenPulseAuthorization.clear()
        assertNull(ScreenPulseAuthorization.current(40_001))
    }

    @Test(expected = IllegalArgumentException::class)
    fun rejectsLeaseLongerThanPrivacyBound() {
        val context = JSONObject()
            .put("producer", JSONObject().put("id", "screen-device").put("type", "SCREEN_NATIVE"))
            .put("dutySessionId", "duty").put("shiftId", "assignment").put("consentVersion", 1)
            .put("serverTime", "2026-12-30T00:00:00Z")
            .put("expiresAt", "2026-12-30T00:00:20.001Z")
        ScreenPulseAuthorization.install("screen", context, 10_000)
    }

    @Test fun localWithdrawalInvalidatesAnInFlightContextResponse() {
        val context = JSONObject()
            .put("producer", JSONObject().put("id", "screen-device").put("type", "SCREEN_NATIVE"))
            .put("dutySessionId", "duty").put("shiftId", "assignment").put("consentVersion", 1)
            .put("serverTime", "2026-12-30T00:00:00Z")
            .put("expiresAt", "2026-12-30T00:00:20Z")
        val inFlightGeneration = ScreenPulseAuthorization.withdrawalGeneration()
        ScreenPulseAuthorization.withdrawLocally {}
        assertNull(ScreenPulseAuthorization.installIfCurrent("screen", context, 10_000, inFlightGeneration, locallyAllowed = true))
        assertNull(ScreenPulseAuthorization.current(10_001))
        ScreenPulseAuthorization.allowLocally {}
    }

    @Test fun stopDuringBlockedContextRefreshCannotRestoreCaptureAuthority() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        context.getSharedPreferences("screen_pulse", Context.MODE_PRIVATE).edit().clear().commit()
        val db = Room.inMemoryDatabaseBuilder(context, OoroDatabase::class.java).allowMainThreadQueries().build()
        val started = CompletableDeferred<Unit>()
        val response = CompletableDeferred<JSONObject>()
        val api = object : DeviceApi {
            override suspend fun pulseContext(credentials: DeviceCredentials): JSONObject { started.complete(Unit); return response.await() }
            override suspend fun health() = Unit
            override suspend fun pair(request: PairRequest): PairResponse = error("unused")
            override suspend fun manifest(credentials: DeviceCredentials, correlationId: String?): DeviceManifest = error("unused")
            override suspend fun heartbeat(credentials: DeviceCredentials, status: PlayerStatus, manifestVersion: Long, telemetry: com.ooro.screenplayer.model.HeartbeatTelemetry) = Unit
            override suspend fun uploadProof(credentials: DeviceCredentials, events: List<ProofOfPlay>): ProofUploadResult = error("unused")
            override suspend fun unpair(credentials: DeviceCredentials) = Unit
        }
        try {
            val collector = ScreenPulse(context, db, enabled = true)
            val credentials = DeviceCredentials("screen-device", "screen", "workspace", "token", "Screen")
            val refresh = async(Dispatchers.Default) { runCatching { collector.refreshAuthorization(credentials, api) } }
            withTimeout(5_000) { started.await() }
            val stop = async(Dispatchers.Default) { collector.withdrawLocally("screen") }
            withTimeout(5_000) { while (collector.localCollectionAllowed()) kotlinx.coroutines.delay(1) }
            response.complete(JSONObject()
                .put("producer", JSONObject().put("id", credentials.deviceId).put("type", "SCREEN_NATIVE"))
                .put("dutySessionId", "duty").put("shiftId", "assignment").put("consentVersion", 1)
                .put("serverTime", "2026-12-30T00:00:00Z").put("expiresAt", "2026-12-30T00:00:20Z"))
            assertTrue(withTimeout(5_000) { refresh.await() }.isFailure)
            withTimeout(5_000) { stop.await() }
            assertNull(ScreenPulseAuthorization.current(Long.MAX_VALUE))
            assertFalse(collector.localCollectionAllowed())
        } finally {
            db.close()
            context.getSharedPreferences("screen_pulse", Context.MODE_PRIVATE).edit().clear().commit()
            ScreenPulseAuthorization.allowLocally {}
        }
    }

    @Test fun localWithdrawalPersistsAndQuarantinesQueuedObservations() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        context.getSharedPreferences("screen_pulse", Context.MODE_PRIVATE).edit().clear().commit()
        val db = Room.inMemoryDatabaseBuilder(context, OoroDatabase::class.java).allowMainThreadQueries().build()
        try {
            val collector = ScreenPulse(context, db)
            db.screenPulseDao().add(ScreenPulseEntity("batch", "event", "screen", "shift", "{}", 100L))
            assertTrue(collector.localCollectionAllowed())
            collector.withdrawLocally("screen")
            assertFalse(collector.localCollectionAllowed())
            assertTrue(db.screenPulseDao().pending("screen", "shift", 10).isEmpty())
            assertEquals(1, db.screenPulseDao().count())
            assertNull(ScreenPulseAuthorization.current(Long.MAX_VALUE))
            assertFalse(ScreenPulse(context, db).localCollectionAllowed())
        } finally {
            db.close()
            context.getSharedPreferences("screen_pulse", Context.MODE_PRIVATE).edit().clear().commit()
            ScreenPulseAuthorization.allowLocally {}
        }
    }
}
