package com.ooro.driver.sync

import android.content.Context
import android.content.Intent
import com.ooro.driver.duty.DriverDutyLocationService
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import com.ooro.driver.data.DriverDatabase
import com.ooro.driver.data.SecureSessionStore
import com.ooro.driver.network.ApiProvider
import com.ooro.driver.domain.LocationSample
import com.ooro.driver.domain.NormalizedRideEvent
import com.ooro.driver.domain.RideEventType
import java.time.Instant

class DriverSyncWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val db = DriverDatabase.get(applicationContext)
        val pulse = com.ooro.driver.pulse.PulseNative(db, com.ooro.driver.pulse.PulseSettings(applicationContext))
        pulse.expireAll() // Optional retention also runs when the pilot is off or no account is signed in.
        val session = SecureSessionStore(applicationContext)
        val driverId = session.get()?.driverId ?: return Result.success()
        var retry = false
        // Each queue is handled on its own, so a failure in one cannot hold back the others.
        suspend fun queue(send: suspend () -> Unit) { runCatching { send() }.onFailure { retry = true } }
        runCatching {
            val api = ApiProvider(object : com.ooro.driver.network.SecureTokenProvider { // A sign-in by someone else during this run must not carry this driver's rows with it.
                override fun token() = session.get()?.takeIf { it.driverId == driverId }?.accessToken }).api
            queue { if (!com.ooro.driver.PendingWithdrawals.flush(applicationContext, session.get()?.driverId, api)) retry = true }
            queue { val events = db.rides().pendingEvents(driverId, 50)
            if (events.isNotEmpty()) {
                val missingEpoch = events.filter { it.assignmentEpoch.isNullOrBlank() }
                if (missingEpoch.isNotEmpty()) db.rides().quarantineEvents(missingEpoch.map { it.eventId }, "ASSIGNMENT_UNKNOWN")
                val ready = events - missingEpoch.toSet()
                if (ready.isNotEmpty()) {
                    val receipt = api.sendRideEvents(ready.map { NormalizedRideEvent(eventId = it.eventId, provider = it.provider, eventType = runCatching { RideEventType.valueOf(it.type) }.getOrDefault(RideEventType.UNKNOWN), timestamp = Instant.parse(it.timestamp), confidence = it.confidence, sourcePackage = it.sourcePackage, evidence = runCatching { com.ooro.driver.domain.EventEvidence.valueOf(it.evidence) }.getOrDefault(com.ooro.driver.domain.EventEvidence.UNKNOWN), diagnosticCode = it.diagnosticCode, dutySessionId = it.dutySessionId, assignmentEpoch = it.assignmentEpoch) })
                    val sentIds = ready.map { it.eventId }.toSet()
                    val accepted = receipt.accepted intersect sentIds
                    val rejected = receipt.rejected.filterKeys { it in sentIds }
                    if (accepted.isNotEmpty()) db.rides().markEventsSynced(accepted.toList())
                    rejected.entries.groupBy({ it.value }, { it.key }).forEach { (reason, ids) -> db.rides().quarantineEvents(ids, reason) }
                    if (accepted.size + rejected.size < ready.size) retry = true
                }
            } }
            queue { val locations = db.locations().pending(driverId, 50)
            if (locations.isNotEmpty()) {
                api.sendLocations(locations.map { LocationSample(it.id, it.rideId, Instant.parse(it.timestamp), it.latitude, it.longitude, it.accuracyMeters, it.speedMps, it.bearing) })
                db.locations().markSynced(locations.map { it.id })
            } }
            queue {
                if (uploadDutyLocations(db.dutyLocations(), api::sendDutyLocations) { dutyId ->
                        if (DriverDutyLocationService.trackingSessionId == dutyId) applicationContext.stopService(Intent(applicationContext, DriverDutyLocationService::class.java))
                    }) retry = true
            }
            // Optional analytics cannot hold back consent withdrawal, rides or duty uploads.
            queue { if (pulse.upload(driverId, { session.get()?.driverId }, api)) retry = true }
        }.onFailure { retry = true }
        return if (retry) Result.retry() else Result.success()
    }
}
