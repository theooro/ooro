package com.ooro.driver.sync

import android.content.Context
import android.content.Intent
import com.ooro.driver.duty.DriverDutyLocationService
import com.ooro.driver.network.ApiException
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import com.ooro.driver.data.DriverDatabase
import com.ooro.driver.data.SecureSessionStore
import com.ooro.driver.network.ApiProvider
import com.ooro.driver.domain.LocationSample
import com.ooro.driver.domain.NormalizedRideEvent
import com.ooro.driver.domain.RideEventType
import com.ooro.driver.domain.DutyLocationSample
import java.time.Instant

class DriverSyncWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val db = DriverDatabase.get(applicationContext)
        val session = SecureSessionStore(applicationContext)
        if (session.get() == null) return Result.success()
        var retry = false
        // Each queue is handled on its own, so a failure in one cannot hold back the others.
        suspend fun queue(send: suspend () -> Unit) { runCatching { send() }.onFailure { retry = true } }
        runCatching {
            val api = ApiProvider(object : com.ooro.driver.network.SecureTokenProvider { override fun token() = session.get()?.accessToken }).api
            queue { val events = db.rides().pendingEvents(50)
            if (events.isNotEmpty()) {
                dropIfRefused { api.sendRideEvents(events.map { NormalizedRideEvent(eventId = it.eventId, provider = it.provider, eventType = runCatching { RideEventType.valueOf(it.type) }.getOrDefault(RideEventType.UNKNOWN), timestamp = Instant.parse(it.timestamp), confidence = it.confidence, sourcePackage = it.sourcePackage, evidence = runCatching { com.ooro.driver.domain.EventEvidence.valueOf(it.evidence) }.getOrDefault(com.ooro.driver.domain.EventEvidence.UNKNOWN), diagnosticCode = it.diagnosticCode) }) }
                db.rides().markEventsSynced(events.map { it.eventId })
            } }
            queue { val locations = db.locations().pending(50)
            if (locations.isNotEmpty()) {
                dropIfRefused { api.sendLocations(locations.map { LocationSample(it.id, it.rideId, Instant.parse(it.timestamp), it.latitude, it.longitude, it.accuracyMeters, it.speedMps, it.bearing) }) }
                db.locations().markSynced(locations.map { it.id })
            } }
            queue { db.dutyLocations().pending(100).groupBy { it.dutySessionId }.forEach { (dutyId, points) ->
                try {
                    api.sendDutyLocations(dutyId, points.map { DutyLocationSample(it.id, it.dutySessionId, Instant.parse(it.timestamp), it.latitude, it.longitude, it.accuracyMeters, it.speedMps, it.bearing) })
                } catch (refused: ApiException) {
                    // The session ended or consent was withdrawn: retrying cannot succeed, and nor can more collecting.
                    if (refused.status != 403 && refused.status != 404) throw refused
                    if (DriverDutyLocationService.trackingSessionId == dutyId) applicationContext.stopService(Intent(applicationContext, DriverDutyLocationService::class.java))
                }
                db.dutyLocations().markSynced(points.map { it.id })
            } }
        }.onFailure { retry = true }
        return if (retry) Result.retry() else Result.success()
    }

    private suspend fun dropIfRefused(send: suspend () -> Unit) {
        try { send() } catch (refused: ApiException) { // These refusals are about the queued items themselves, so retrying them cannot succeed.
            if (refused.code != "CONSENT_REQUIRED" && refused.code != "DUTY_SESSION_REQUIRED") throw refused }
    }
}
