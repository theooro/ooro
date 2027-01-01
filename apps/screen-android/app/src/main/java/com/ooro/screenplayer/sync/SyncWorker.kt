package com.ooro.screenplayer.sync

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import com.ooro.screenplayer.api.ApiProvider
import com.ooro.screenplayer.api.DeviceApi
import com.ooro.screenplayer.model.DeviceCredentials
import com.ooro.screenplayer.BuildConfig
import com.ooro.screenplayer.ManifestRefreshBus
import com.ooro.screenplayer.data.DeviceStore
import com.ooro.screenplayer.model.PlayerStatus
import com.ooro.screenplayer.data.OoroDatabase
import com.ooro.screenplayer.data.ProofEntity
import com.ooro.screenplayer.data.AuthorizationRevocationAttempt
import com.ooro.screenplayer.data.retryAuthorizationRevocation
import com.ooro.screenplayer.model.ProofOfPlay
import com.ooro.screenplayer.acknowledgedProofEventIds
import org.json.JSONObject
import java.time.Instant
import android.util.Log
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import com.ooro.screenplayer.location.LocationReporter
import androidx.work.Constraints
import androidx.room.withTransaction
import androidx.work.ExistingWorkPolicy
import androidx.work.BackoffPolicy
import androidx.work.WorkRequest
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.delay
import kotlin.random.Random
import com.ooro.screenplayer.MAX_BUSY_WAITS_PER_RUN
import com.ooro.screenplayer.MAX_PROOF_BATCHES_PER_RUN
import com.ooro.screenplayer.busyRetryDelayMillis
import com.ooro.screenplayer.proofBatchPauseMillis
import com.ooro.screenplayer.api.DeviceApiException
import com.ooro.screenplayer.manage.ManagementSync
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.CancellationException

/** A server acknowledgement may only remove proofs from the batch sent in that request. */
internal fun acknowledgedProofIds(attemptedEventIds: Set<String>, acceptedEventIds: Set<String>): Set<String> =
    acknowledgedProofEventIds(attemptedEventIds, acceptedEventIds)

internal data class ProofBatchAcknowledgement(val acknowledged: Set<String>, val remaining: Set<String>)
internal fun resolveProofAcknowledgement(attempted: Set<String>, accepted: Set<String>): ProofBatchAcknowledgement {
    val acknowledged = acknowledgedProofIds(attempted, accepted)
    return ProofBatchAcknowledgement(acknowledged, attempted - acknowledged)
}

internal fun retryProofFailure(error: Throwable): Boolean = error !is CancellationException

private fun safeProofFailure(error: Throwable): String = when (error) {
    is com.ooro.screenplayer.api.DeviceApiException -> "kind=${error.kind} status=${error.status ?: "none"} endpoint=${error.endpoint}"
    else -> "reason=${error::class.java.simpleName}"
}

/** Test seam for exercising the production worker with isolated Room and fake API dependencies. */
internal object SyncWorkerDependencies {
    var credentials: ((Context) -> DeviceCredentials?)? = null
    var database: ((Context) -> OoroDatabase)? = null
    var api: ((Context, DeviceStore) -> DeviceApi)? = null
    var validatedInternet: ((Context) -> Boolean)? = null
    fun reset() { credentials = null; database = null; api = null; validatedInternet = null }
}

object ProofSyncScheduler {
    private const val WORK_NAME = "ooro-proof-sync-v5"
    private val LEGACY_WORK_NAMES = arrayOf("ooro-proof-sync", "ooro-proof-sync-v2", "ooro-proof-sync-v3", "ooro-proof-sync-v4")

    /** [replacePending] drops a retry that is backing off, which a recovered network must not wait for. */
    fun enqueue(context: Context, reason: String, delayMillis: Long = 0L, replacePending: Boolean = false) {
        // Do not gate the proof queue on Android's validated-network capability.
        // A local API reached through ADB reverse is intentionally not validated,
        // and hosted outages must be handled by the worker's retry/backoff path.
        // The periodic heartbeat remains network-constrained in OoroApplication.
        val request = OneTimeWorkRequestBuilder<SyncWorker>()
            .setInitialDelay(delayMillis, TimeUnit.MILLISECONDS)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, WorkRequest.MIN_BACKOFF_MILLIS, TimeUnit.MILLISECONDS)
            .build()
        val policy = if (replacePending) ExistingWorkPolicy.REPLACE else ExistingWorkPolicy.KEEP
        WorkManager.getInstance(context).enqueueUniqueWork(WORK_NAME, policy, request)
        Log.i("OoroScreen", "proof sync enqueued reason=$reason work=$WORK_NAME")
    }

    fun cancelLegacy(context: Context) {
        val work = WorkManager.getInstance(context)
        LEGACY_WORK_NAMES.forEach(work::cancelUniqueWork)
        work.cancelUniqueWork("ooro-startup-sync")
        work.cancelUniqueWork("ooro-connectivity-recovery")
        work.cancelUniqueWork("ooro-diagnostic-retry")
    }
}

/** Enqueue only after persistence succeeds so a worker can never race the insert. */
internal suspend fun recordProofThenSchedule(record: suspend () -> Unit, schedule: () -> Unit) {
    record()
    schedule()
}

class SyncWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    companion object {
        const val SCHEDULED_HEARTBEAT = "scheduledHeartbeat"
        private val workerMutex = Mutex()
        internal const val MAX_STALE_PROOF_BATCHES_PER_RUN = 5

        /** Runs the scheduled work now, for example after enrollment or an installer result. */
        fun enqueueNow(context: Context) {
            WorkManager.getInstance(context).enqueueUniqueWork("ooro-manage-now", ExistingWorkPolicy.REPLACE,
                OneTimeWorkRequestBuilder<SyncWorker>().setInputData(androidx.work.workDataOf(SCHEDULED_HEARTBEAT to true)).build())
        }
    }

    override suspend fun doWork(): Result {
        val result = workerMutex.withLock { doWorkLocked() }
        // Outside the proof lock: an application download must never hold up play history.
        if (inputData.getBoolean(SCHEDULED_HEARTBEAT, false)) ManagementSync(applicationContext).full()
        return result
    }

    private suspend fun doWorkLocked(): Result {
        com.ooro.screenplayer.RuntimeDiagnostics.increment(com.ooro.screenplayer.RuntimeDiagnostics.Counter.WORKER_RUN)
        val attempt = runAttemptCount
        Log.i("OoroScreen", "proof worker started attempt=$attempt")
        val store = DeviceStore(applicationContext)
        return try {
            val db = SyncWorkerDependencies.database?.invoke(applicationContext) ?: OoroDatabase.get(applicationContext)
            if (store.authorizationRevocationPending()) {
                val cleanup = retryAuthorizationRevocation(store) { db.manifestDao().invalidateAuthorization() }
                if (cleanup is AuthorizationRevocationAttempt.Pending) return Result.retry()
                if (cleanup is AuthorizationRevocationAttempt.Cleared) {
                    Log.i("OoroScreen", "authorization cleanup completed; refreshing local screen state")
                    ManifestRefreshBus.request()
                }
            }
            val credentials = (SyncWorkerDependencies.credentials?.invoke(applicationContext) ?: store.credentials()) ?: run {
                Log.w("OoroScreen", "proof worker skipped credentials unavailable attempt=$attempt")
                return Result.success()
            }
            val validated = SyncWorkerDependencies.validatedInternet?.invoke(applicationContext) ?: run {
                val connectivity = applicationContext.getSystemService(ConnectivityManager::class.java)
                val activeNetwork = connectivity?.activeNetwork
                activeNetwork?.let { network -> connectivity.getNetworkCapabilities(network)?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) } == true
            }
            if (!validated) {
                Log.i("OoroScreen", "proof worker deferred; Android has no validated internet attempt=$attempt")
                return Result.retry()
            }
            val api = SyncWorkerDependencies.api?.invoke(applicationContext, store) ?: ApiProvider(store).api
            val pendingCount = db.proofDao().pendingCount()
            if (!shouldRunWorkerNetworkCheck(inputData.getBoolean(SCHEDULED_HEARTBEAT, false), pendingCount)) {
                Log.i("OoroScreen", "proof worker skipped empty queue periodic=false")
                return Result.success()
            }
            Log.i("OoroScreen", "proof worker pending count=$pendingCount attempt=$attempt")
            if (pendingCount == 0) {
                if (inputData.getBoolean(SCHEDULED_HEARTBEAT, false)) {
                    val reportHealth: suspend (com.ooro.screenplayer.model.DeviceCredentials) -> Unit = {
                        api.heartbeat(it, PlayerStatus.READY, db.manifestDao().active()?.version ?: 0, com.ooro.screenplayer.model.HeartbeatTelemetry(LocationReporter(applicationContext).latest(), supportedCommands = supportedCommands(applicationContext)))
                    }
                    runCatching { reportHealth(credentials) }.onSuccess { Log.i("OoroScreen", "proof worker scheduled heartbeat accepted attempt=$attempt") }
                        .onFailure { error -> Log.w("OoroScreen", "proof worker scheduled heartbeat failed attempt=$attempt ${safeProofFailure(error)}") }
                    runCatching { CommandProcessor(applicationContext, api, store, reportHealth = reportHealth).poll() }
                        .onFailure { error -> Log.w("OoroScreen", "proof worker scheduled command poll failed attempt=$attempt ${safeProofFailure(error)}") }
                }
                runCatching { com.ooro.screenplayer.pulse.ScreenPulse(applicationContext, db).sync(credentials, api) }
                Log.i("OoroScreen", "proof worker completed no pending proofs attempt=$attempt")
                return Result.success()
            }
            // With queued events, upload immediately. Do not put heartbeat or command
            // polling ahead of this request; those calls have their own retry paths.
            // WorkManager adds no jitter to its backoff, so screens that failed together add their own.
            if (attempt > 0) delay(Random.nextLong(5_000L))
            var batches = 0
            var busyWaits = 0
            while (true) {
                try {
                    val outcome = uploadNextBatch(db, api, credentials, attempt)
                    if (outcome != null) return outcome
                    if (++batches >= MAX_PROOF_BATCHES_PER_RUN || db.proofDao().pendingCount() == 0) break
                    delay(proofBatchPauseMillis())
                } catch (error: DeviceApiException) {
                    val wait = error.retryAfterSeconds
                    if (error.status != 503 || wait == null || ++busyWaits > MAX_BUSY_WAITS_PER_RUN) throw error
                    delay(busyRetryDelayMillis(wait))
                }
            }
            Log.i("OoroScreen", "proof worker completed batches=$batches attempt=$attempt")
            Result.success()
        } catch (error: Throwable) {
            if (!retryProofFailure(error)) throw error
            Log.w("OoroScreen", "proof worker failed attempt=$attempt retry=${retryProofFailure(error)} ${safeProofFailure(error)}; local rows retained")
            Result.retry()
        }
    }

    /** Uploads the oldest batch. Null means it was fully settled and the run may continue. */
    private suspend fun uploadNextBatch(db: OoroDatabase, api: DeviceApi, credentials: DeviceCredentials, attempt: Int): Result? {
            var rows = db.proofDao().pending(50)
            var uploadRows: List<ProofEntity> = emptyList()
            var staleCount = 0
            var staleBatches = 0
            while (rows.isNotEmpty() && uploadRows.isEmpty()) {
                val batch = classifyProofRows(rows, credentials.screenId, credentials.deviceId)
                val staleRows = batch.staleRows
                if (staleRows.isNotEmpty()) {
                    staleBatches++
                    staleCount += staleRows.size
                    db.proofDao().quarantine(staleRows.map { it.eventId })
                    Log.w("OoroScreen", "proof worker retained stale history in quarantine rows=${staleRows.size} expectedScreen=${credentials.screenId} expectedDevice=${credentials.deviceId}")
                }
                uploadRows = batch.uploadRows
                if (uploadRows.isEmpty()) {
                    val remaining = db.proofDao().pendingCount()
                    rows = if (shouldContinueStaleProofScan(uploadRows.size, remaining, staleBatches, MAX_STALE_PROOF_BATCHES_PER_RUN)) {
                        db.proofDao().pending(50)
                    } else emptyList()
                }
            }
            if (uploadRows.isEmpty()) {
                val remaining = db.proofDao().pendingCount()
                Log.i("OoroScreen", "proof worker stale scan finished batches=$staleBatches quarantined=$staleCount remaining=$remaining limitReached=${staleBatches >= MAX_STALE_PROOF_BATCHES_PER_RUN}")
                return Result.success()
            }
            Log.i("OoroScreen", "proof worker selected rows=${uploadRows.size} stale=$staleCount attempt=$attempt")
            val events = uploadRows.map { row ->
                val j = JSONObject(row.payload)
                ProofOfPlay(eventId = row.eventId, screenId = j.getString("screenId"), deviceId = j.getString("deviceId"), campaignId = j.getString("campaignId"), creativeId = j.getString("creativeId"), scheduleItemId = j.getString("scheduleItemId"), startedAt = Instant.parse(j.getString("startedAt")), endedAt = Instant.parse(j.getString("endedAt")), expectedDurationMs = j.optLong("expectedDurationMs"), actualPlayedMs = j.optLong("actualPlayedMs"), success = j.getBoolean("success"), failureReason = j.optString("failureReason").takeIf { it.isNotBlank() }, appVersion = j.getString("appVersion"), assetId = j.optString("assetId").takeIf { it.isNotBlank() }, slot = j.optString("slot", "MAIN"), deliveryGrantId = j.optString("deliveryGrantId").takeIf { it.isNotBlank() && it != "null" }, deliveryQuotaRevision = j.optInt("deliveryQuotaRevision", -1).takeIf { it > 0 }, manifestVersion = j.optLong("manifestVersion", -1L).takeIf { it >= 0L }, timingVerified = j.optBoolean("timingVerified", true))
            }
            Log.i("OoroScreen", "proof upload starting batch=${events.size} attempt=$attempt")
            val upload = api.uploadProof(credentials, events)
            Log.i("OoroScreen", "proof upload acknowledged accepted=${upload.accepted} batch=${events.size} attempt=$attempt")
            val selectedIds = uploadRows.map { it.eventId }.toSet()
            val acknowledgement = resolveProofAcknowledgement(selectedIds, upload.acceptedEventIds)
            val acknowledgedIds = acknowledgement.acknowledged
            // Refused for good: keep the record on the screen, out of the way of later proofs.
            val refusedIds = upload.rejectedEventIds.intersect(selectedIds) - acknowledgedIds
            if (refusedIds.isNotEmpty()) {
                db.proofDao().quarantine(refusedIds.toList())
                Log.w("OoroScreen", "proof upload refused rows=${refusedIds.size}; retained in quarantine")
            }
            if (acknowledgedIds.isEmpty() && upload.accepted > 0) {
                Log.w("OoroScreen", "proof upload acknowledgment missing event IDs accepted=${upload.accepted} selected=${events.size}; retaining local rows")
            }
            if (acknowledgedIds.isNotEmpty()) {
                db.withTransaction {
                    db.proofDao().delete(acknowledgedIds.toList())
                    db.deliveryQuotaDao().acknowledgeConsumptions(acknowledgedIds.toList())
                }
            }
            Log.i("OoroScreen", "proof local acknowledgment deleted=${acknowledgedIds.size} remaining=${db.proofDao().pendingCount()} attempt=$attempt")
            if (shouldRetryProofBatch(events.size, acknowledgedIds.size)) {
                Log.w("OoroScreen", "proof upload partial acknowledgment accepted=${upload.accepted} acknowledged=${acknowledgedIds.size} selected=${events.size}; retaining unacknowledged rows")
                return Result.retry()
            }
            return null
    }

}

internal fun shouldRunWorkerNetworkCheck(isScheduledHeartbeat: Boolean, pendingProofCount: Int): Boolean =
    isScheduledHeartbeat || pendingProofCount > 0

internal data class ProofBatchClassification(val uploadRows: List<ProofEntity>, val staleRows: List<ProofEntity>)

internal fun classifyProofRows(rows: List<ProofEntity>, expectedScreenId: String, expectedDeviceId: String): ProofBatchClassification {
    val (uploadRows, staleRows) = rows.partition { row ->
        val payload = JSONObject(row.payload)
        payload.optString("screenId") == expectedScreenId && payload.optString("deviceId") == expectedDeviceId
    }
    return ProofBatchClassification(uploadRows, staleRows)
}

internal fun shouldContinueStaleProofScan(uploadCount: Int, pendingCount: Int, scannedBatches: Int, maxBatches: Int): Boolean =
    uploadCount == 0 && pendingCount > 0 && scannedBatches < maxBatches

internal fun shouldRetryProofBatch(selectedCount: Int, acknowledgedCount: Int): Boolean =
    acknowledgedCount < selectedCount
