package com.ooro.screenplayer

import android.app.Application
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import androidx.work.ListenableWorker
import androidx.work.testing.TestListenableWorkerBuilder
import com.ooro.screenplayer.api.DeviceApi
import com.ooro.screenplayer.api.DeviceApiException
import com.ooro.screenplayer.api.DeviceFailureKind
import com.ooro.screenplayer.api.MockDeviceApi
import com.ooro.screenplayer.api.ProofUploadResult
import com.ooro.screenplayer.data.OoroDatabase
import com.ooro.screenplayer.data.ProofEntity
import com.ooro.screenplayer.model.DeviceCredentials
import com.ooro.screenplayer.model.ProofOfPlay
import com.ooro.screenplayer.sync.SyncWorker
import com.ooro.screenplayer.sync.SyncWorkerDependencies
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ProofBacklogTest {
    private val context = ApplicationProvider.getApplicationContext<Application>()
    private val db = Room.inMemoryDatabaseBuilder(context, OoroDatabase::class.java).allowMainThreadQueries().build()
    private val received = mutableListOf<String>()

    @After fun clean() { SyncWorkerDependencies.reset(); db.close() }

    private fun queue(count: Int) = runBlocking {
        repeat(count) { index ->
            val payload = JSONObject().put("screenId", "screen").put("deviceId", "device").put("campaignId", "c").put("creativeId", "v").put("scheduleItemId", "i")
                .put("startedAt", "2026-01-01T00:00:00Z").put("endedAt", "2026-01-01T00:00:10Z").put("success", true).put("appVersion", "1")
            db.proofDao().add(ProofEntity("proof-$index", payload.toString(), createdAt = index.toLong()))
        }
    }

    private fun run(upload: (Int, List<ProofOfPlay>) -> ProofUploadResult): ListenableWorker.Result {
        var calls = 0
        SyncWorkerDependencies.credentials = { DeviceCredentials("device", "screen", "workspace", "token", "Screen") }
        SyncWorkerDependencies.database = { db }
        SyncWorkerDependencies.validatedInternet = { true }
        SyncWorkerDependencies.api = { _, _ -> object : DeviceApi by MockDeviceApi() {
            override suspend fun uploadProof(credentials: DeviceCredentials, events: List<ProofOfPlay>) = upload(calls++, events)
        } }
        return runBlocking { TestListenableWorkerBuilder<SyncWorker>(context).build().doWork() }
    }

    private fun accept(events: List<ProofOfPlay>): ProofUploadResult {
        received += events.map { it.eventId }
        return ProofUploadResult(events.size, events.map { it.eventId }.toSet())
    }

    @Test fun aBacklogDrainsInOneRunAndABusyServerIsWaitedFor() {
        queue(130)
        val result = run { call, events ->
            if (call == 1) throw DeviceApiException(DeviceFailureKind.SERVER_UNAVAILABLE, 503, "/api/device/proof-of-play", retryAfterSeconds = 1)
            accept(events)
        }
        assertEquals(ListenableWorker.Result.success(), result)
        assertEquals((0 until 130).map { "proof-$it" }, received)
        assertEquals(0, runBlocking { db.proofDao().pendingCount() })
    }

    @Test fun nothingIsDroppedWhenTheServerFailsPartWay() {
        queue(130)
        val result = run { call, events ->
            if (call == 1) throw DeviceApiException(DeviceFailureKind.SERVER_UNAVAILABLE, 500, "/api/device/proof-of-play")
            accept(events)
        }
        assertEquals(ListenableWorker.Result.retry(), result)
        assertEquals(50, received.size)
        assertEquals(80, runBlocking { db.proofDao().pendingCount() })
    }

    @Test fun oneRunStopsAfterTenBatches() {
        queue(520)
        assertEquals(ListenableWorker.Result.success(), run { _, events -> accept(events) })
        assertEquals(500, received.size)
        assertEquals(20, runBlocking { db.proofDao().pendingCount() })
    }
}
