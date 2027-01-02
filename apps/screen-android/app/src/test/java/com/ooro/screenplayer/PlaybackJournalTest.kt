package com.ooro.screenplayer

import androidx.room.Room
import android.app.Application
import androidx.test.core.app.ApplicationProvider
import com.ooro.screenplayer.data.DeliveryQuotaEntity
import com.ooro.screenplayer.data.OoroDatabase
import com.ooro.screenplayer.data.PlaybackJournal
import com.ooro.screenplayer.data.PlayRecorder
import com.ooro.screenplayer.model.ProofOfPlay
import java.time.Instant
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class PlaybackJournalTest {
    private val context = ApplicationProvider.getApplicationContext<Application>()
    private val name = "journal-test.db"
    private var db = open()
    private fun open() = Room.databaseBuilder(context, OoroDatabase::class.java, name).build()
    /** What a power cut leaves: only what was committed. */
    private fun restart() { db.close(); db = open() }
    @After fun clean() { db.close(); context.deleteDatabase(name) }

    private val start = Instant.parse("2026-12-28T10:00:00Z")
    private fun play(id: String = "play-1") = ProofOfPlay(eventId = id, screenId = "screen", deviceId = "device", campaignId = "campaign",
        creativeId = "creative", scheduleItemId = "item", startedAt = start, endedAt = start, expectedDurationMs = 10_000,
        success = false, appVersion = "test", deliveryGrantId = "grant", deliveryQuotaRevision = 1)
    private suspend fun remaining() = db.deliveryQuotaDao().find("grant")!!.remainingPlays
    private suspend fun grant(plays: Int) = db.deliveryQuotaDao().put(DeliveryQuotaEntity("grant", "campaign", 1, plays, false))
    private suspend fun proofs() = db.proofDao().pending(10).map { JSONObject(it.payload) }

    @Test fun aPlayCutByPowerLossIsReportedUnknownAndGivesItsPlayBack() = runBlocking {
        grant(3)
        assertTrue(PlaybackJournal(db).begin(play(), bootCount = 7, reserve = true))
        PlaybackJournal(db).checkpoint("play-1", 4_000)
        assertEquals(2, remaining())
        restart()
        assertEquals(1, PlaybackJournal(db).recover(currentBootCount = 8))
        val proof = proofs().single()
        assertFalse(proof.getBoolean("success"))
        assertEquals("UNKNOWN_POWER_LOSS", proof.getString("failureReason"))
        assertEquals(4_000, proof.getLong("actualPlayedMs"))
        assertEquals("2026-12-28T10:00:04Z", proof.getString("endedAt"))
        assertEquals(3, remaining())
        restart()
        assertEquals(0, PlaybackJournal(db).recover(currentBootCount = 9))
        assertEquals(1, proofs().size)
        assertEquals(3, remaining())
    }

    @Test fun aSponsoredDisplayCutByPowerLossIsReportedUnknownInItsOwnSlot() = runBlocking {
        grant(3)
        assertTrue(PlaybackJournal(db).begin(play().copy(slot = "SPONSORED"), bootCount = 7, reserve = true))
        PlaybackJournal(db).checkpoint("play-1", 5_000)
        restart()
        PlaybackJournal(db).recover(currentBootCount = 8)
        val proof = proofs().single()
        assertEquals("SPONSORED", proof.getString("slot"))
        assertFalse(proof.getBoolean("success"))
        assertEquals("UNKNOWN_POWER_LOSS", proof.getString("failureReason"))
        assertEquals(5_000, proof.getLong("actualPlayedMs"))
        assertEquals("a play that was not completed is given back", 3, remaining())
    }

    @Test fun everyCommitIsForcedToDisk() {
        val writable = Room.databaseBuilder(context, OoroDatabase::class.java, "durable-test.db").addCallback(OoroDatabase.DURABLE).allowMainThreadQueries().build()
        try {
            val sqlite = writable.openHelper.writableDatabase
            sqlite.beginTransaction()
            try { sqlite.query("PRAGMA synchronous").use { it.moveToFirst(); assertEquals("FULL", 2, it.getInt(0)) } } finally { sqlite.endTransaction() }
        } finally { writable.close(); context.deleteDatabase("durable-test.db") }
    }

    @Test fun aProcessThatDiesWithoutARebootIsNamedAsSuch() = runBlocking {
        grant(1)
        PlaybackJournal(db).begin(play(), bootCount = 7, reserve = true)
        restart()
        PlaybackJournal(db).recover(currentBootCount = 7)
        assertEquals("UNKNOWN_PROCESS_DEATH", proofs().single().getString("failureReason"))
    }

    @Test fun onlyACompletedPlayKeepsItsReservation() = runBlocking {
        grant(3)
        val journal = PlaybackJournal(db)
        journal.begin(play("done"), 1, reserve = true)
        journal.finish(play("done").copy(success = true, actualPlayedMs = 10_000))
        journal.begin(play("cut"), 1, reserve = true)
        journal.finish(play("cut").copy(failureReason = "INTERRUPTED", actualPlayedMs = 2_000))
        assertEquals(2, remaining())
        restart()
        assertEquals(0, PlaybackJournal(db).recover(2))
        assertEquals(2, proofs().size)
    }

    @Test fun anExhaustedGrantStartsNothing() = runBlocking {
        grant(0)
        assertFalse(PlaybackJournal(db).begin(play(), 1, reserve = true))
        restart()
        assertEquals(0, PlaybackJournal(db).recover(2))
        assertTrue(proofs().isEmpty())
    }

    /** SQLite refuses to grow past max_page_count exactly as it does on a full disk. */
    @Test fun aFinishedPlayIsKeptOnceAFullDiskHasRoomAgain() = runBlocking {
        db.close()
        db = Room.inMemoryDatabaseBuilder(context, OoroDatabase::class.java).allowMainThreadQueries().build()
        fun limit(pages: String) = db.openHelper.writableDatabase.query("PRAGMA max_page_count = $pages").use { it.moveToFirst() }
        grant(3)
        val journal = PlaybackJournal(db)
        journal.begin(play(), 1, reserve = true)
        val finished = play().copy(success = true, actualPlayedMs = 10_000, appVersion = "x".repeat(200_000))
        limit("1")
        val refused = runCatching { journal.finish(finished) }.exceptionOrNull()
        // SQLite has already rolled back by itself; the simulator reports that second rollback instead of "disk is full".
        assertTrue("$refused", refused is android.database.sqlite.SQLiteException)
        assertEquals("nothing half written", 0, proofs().size)
        assertTrue("a start is refused too", runCatching { journal.rehearse(finished.copy(eventId = "play-2"), 1) }.exceptionOrNull() is android.database.SQLException)
        val waits = mutableListOf<Long>()
        kotlinx.coroutines.coroutineScope {
            val recorder = PlayRecorder(this, wait = { waits += it; if (waits.size == 3) limit("1000000") })
            recorder.record { journal.finish(finished) }
        }
        assertEquals(listOf(1_000L, 2_000L, 4_000L), waits)
        journal.rehearse(finished.copy(eventId = "play-2"), 1)
        assertTrue(proofs().single().getBoolean("success"))
        assertEquals(2, remaining())
        assertEquals(0, journal.recover(2))
    }

    @Test fun aStartThatNeverReachedTheScreenLeavesNoTrace() = runBlocking {
        grant(1)
        PlaybackJournal(db).begin(play(), 1, reserve = true)
        PlaybackJournal(db).abandon("play-1")
        assertEquals(1, remaining())
        assertEquals(0, PlaybackJournal(db).recover(2))
    }
}
