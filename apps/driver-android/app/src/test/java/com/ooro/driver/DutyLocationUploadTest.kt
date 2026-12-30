package com.ooro.driver

import com.ooro.driver.data.DutyLocationDao
import com.ooro.driver.data.DutyLocationEntity
import com.ooro.driver.domain.DutyLocationSample
import com.ooro.driver.network.ApiException
import com.ooro.driver.network.UploadReceipt
import com.ooro.driver.network.uploadReceipt
import com.ooro.driver.network.mobilityEventsReceipt
import com.ooro.driver.sync.uploadDutyLocations
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private class Queue(vararg rows: DutyLocationEntity) : DutyLocationDao {
    val rows = rows.associateBy { it.id }.toMutableMap()
    private fun open() = rows.values.filter { !it.synced && it.rejectedReason == null }.sortedBy { it.timestamp }
    private fun change(ids: List<String>, to: (DutyLocationEntity) -> DutyLocationEntity) = ids.forEach { rows[it] = to(rows.getValue(it)) }
    override suspend fun add(sample: DutyLocationEntity) { rows[sample.id] = sample }
    override suspend fun pending(limit: Int) = open().take(limit)
    override suspend fun pendingSessions() = open().map { it.dutySessionId }.distinct()
    override suspend fun pendingFor(session: String, limit: Int) = open().filter { it.dutySessionId == session }.take(limit)
    override suspend fun reject(ids: List<String>, reason: String) = change(ids) { it.copy(rejectedReason = reason) }
    override suspend fun markSynced(ids: List<String>) = change(ids) { it.copy(synced = true) }
    override suspend fun discardUnsent() { rows.values.removeAll { !it.synced } }
}

private fun point(id: String, session: String = "one") = DutyLocationEntity(id, session, "2026-01-01T00:00:${id.takeLast(2)}Z", 12.9, 77.5, 8f, null, null)
private fun all(points: List<DutyLocationSample>) = UploadReceipt(points.map { it.id }.toSet(), emptyMap())

class DutyLocationUploadTest {
    @Test fun drainsTheWholeQueueNotOneBatch() = runBlocking {
        val queue = Queue(*(0 until 250).map { point("p%03d".format(it)).copy(timestamp = "2026-01-01T00:00:00Z") }.toTypedArray())
        assertFalse(uploadDutyLocations(queue, { _, points -> all(points) }, {}))
        assertTrue(queue.rows.values.all { it.synced })
    }

    @Test fun onlyWhatTheServerNamesLeavesTheQueue() = runBlocking {
        val queue = Queue(point("a01"), point("a02"), point("a03"))
        val retry = uploadDutyLocations(queue, { _, _ -> UploadReceipt(setOf("a01"), mapOf("a02" to "INVALID")) }, {})
        assertTrue(retry)
        assertTrue(queue.rows.getValue("a01").synced)
        assertEquals("INVALID", queue.rows.getValue("a02").rejectedReason)
        assertFalse(queue.rows.getValue("a02").synced)
        assertEquals(listOf("a03"), queue.pending(10).map { it.id })
    }

    @Test fun nothingIsLostWhenTheSendFails() = runBlocking {
        for (failure in listOf<Exception>(java.io.IOException("offline"), ApiException(500, "error"), ApiException(401, "expired"), ApiException(422, "bad"), ApiException(404, "no route"))) {
            val queue = Queue(point("a01"))
            uploadDutyLocations(queue, { _, _ -> throw failure }, {})
            assertEquals("$failure", 1, queue.pending(10).size)
        }
    }

    @Test fun aRefusedSessionKeepsItsRecordsAndDoesNotHoldBackTheNext() = runBlocking {
        val queue = Queue(point("a01", "refused"), point("a02", "unknown"), point("a03", "good"))
        val stopped = mutableListOf<String>()
        uploadDutyLocations(queue, { session, points -> when (session) {
            "refused" -> throw ApiException(403, "consent", "CONSENT_REQUIRED")
            "unknown" -> throw ApiException(404, "gone", "NOT_FOUND")
            else -> all(points)
        } }, { stopped += it })
        assertEquals(listOf("refused"), stopped)
        assertEquals(listOf("a01", "a02"), queue.pending(10).map { it.id })
        assertEquals(null, queue.rows.getValue("a02").rejectedReason)
        assertTrue(queue.rows.getValue("a03").synced)
    }

    @Test fun readsPerRecordAnswersAndOlderServers() {
        assertEquals(UploadReceipt(setOf("a"), mapOf("b" to "INVALID")), uploadReceipt("""{"data":{"accepted":1,"acceptedIds":["a"],"rejected":[{"id":"b","reason":"INVALID"},{"id":null,"reason":"INVALID"}]}}""", listOf("a", "b")))
        assertEquals(UploadReceipt(setOf("a", "b"), emptyMap()), uploadReceipt("""{"data":{"accepted":2}}""", listOf("a", "b")))
    }

    @Test fun mobilityReceiptOnlyAcknowledgesExplicitResults() {
        assertEquals(UploadReceipt(setOf("accepted"), mapOf("stale" to "STALE_ASSIGNMENT")), mobilityEventsReceipt(
            """{"data":[{"eventId":"accepted","rideId":"r"},{"eventId":"stale","rejected":{"code":"STALE_ASSIGNMENT","message":"old assignment"}},{"eventId":"missing","error":"timeout"}]}""",
        ))
        assertEquals(UploadReceipt(emptySet(), emptyMap()), mobilityEventsReceipt("""{"data":[]}"""))
    }
}
