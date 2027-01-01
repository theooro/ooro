package com.ooro.driver.sync

import com.ooro.driver.data.DutyLocationDao
import com.ooro.driver.domain.DutyLocationSample
import com.ooro.driver.network.ApiException
import com.ooro.driver.network.UploadReceipt
import java.time.Instant

private const val BATCH = 100

/**
 * Sends everything queued, one duty session at a time. A record leaves the queue only when the server
 * names it: accepted, or refused for good (kept on the phone with the reason). Sending is not enough.
 * Returns true if something should be tried again soon.
 */
suspend fun uploadDutyLocations(queue: DutyLocationDao, send: suspend (String, List<DutyLocationSample>) -> UploadReceipt, refused: (sessionId: String) -> Unit): Boolean {
    var retry = false
    for (session in queue.pendingSessions()) {
        try {
            while (true) {
                val points = queue.pendingFor(session, BATCH)
                if (points.isEmpty()) break
                val receipt = send(session, points.map { DutyLocationSample(it.id, it.dutySessionId, Instant.parse(it.timestamp), it.latitude, it.longitude, it.accuracyMeters, it.speedMps, it.bearing, it.assignmentEpoch, it.source) })
                val ids = points.map { it.id }.toSet()
                val accepted = ids.intersect(receipt.accepted)
                val rejected = receipt.rejected.filterKeys { it in ids }
                if (accepted.isNotEmpty()) queue.markSynced(accepted.toList())
                rejected.entries.groupBy({ it.value }, { it.key }).forEach { (reason, group) -> queue.reject(group, reason) }
                // Records the server did not mention stay queued; do not spin on them.
                if (accepted.size + rejected.size < ids.size) { retry = true; break }
            }
        } catch (answer: ApiException) {
            when (answer.status) {
                // The released API answers this for any ended session, and another driver's session looks
                // the same. Neither says anything about the records, so they stay queued.
                404 -> Unit
                // Not allowed just now (consent or account): keep the records and stop collecting more.
                403 -> refused(session)
                else -> retry = true
            }
        } catch (failure: java.io.IOException) {
            retry = true
        }
    }
    return retry
}
