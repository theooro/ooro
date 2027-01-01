package com.ooro.screenplayer.data

import android.util.Log
import androidx.room.withTransaction
import com.ooro.screenplayer.model.ProofOfPlay
import com.ooro.screenplayer.repository.proofPayload
import java.time.Instant
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONObject

/**
 * Repeats a write that storage refuses, such as on a full disk, until it is kept. Every write here is one
 * transaction, so a refused one left nothing behind. If the process ends first, [PlaybackJournal.recover] reports the play.
 */
internal suspend fun <T> persistEventually(wait: suspend (Long) -> Unit = { delay(it) }, write: suspend () -> T): T {
    var pause = 1_000L
    while (true) {
        try {
            return write()
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            Log.e("OoroPlayback", "playback record not saved; retrying reason=${error.javaClass.simpleName}")
        }
        wait(pause)
        pause = (pause * 2).coerceAtMost(60_000L)
    }
}

/**
 * The durable side of a play: STARTED here, then exactly one proof (completed, interrupted, failed or
 * unknown). Only a completed play keeps a reserved delivery.
 */
class PlaybackJournal(private val db: OoroDatabase) {
    /** False means the grant is exhausted and nothing may be shown. */
    suspend fun begin(play: ProofOfPlay, bootCount: Int?, reserve: Boolean): Boolean = db.withTransaction {
        val grant = play.deliveryGrantId
        val revision = play.deliveryQuotaRevision
        if (reserve && (grant == null || revision == null || !db.deliveryQuotaDao().consumeOnce(grant, revision, play.eventId))) false
        else {
            db.playbackJournalDao().put(PlaybackJournalEntity(play.eventId, proofPayload(play), 0L, bootCount))
            true
        }
    }

    suspend fun checkpoint(eventId: String, playedMs: Long) = db.playbackJournalDao().checkpoint(eventId, playedMs)

    suspend fun finish(proof: ProofOfPlay) = db.withTransaction {
        db.proofDao().add(ProofEntity(proof.eventId, proofPayload(proof)))
        if (!proof.success) release(proof.eventId, proof.deliveryGrantId)
        db.playbackJournalDao().delete(proof.eventId)
    }

    /** For a delivery recorded after it was shown: reservation and proof commit together. */
    suspend fun recordShown(proof: ProofOfPlay, bootCount: Int?, reserve: Boolean): Boolean = db.withTransaction {
        begin(proof, bootCount, reserve).also { if (it) finish(proof) }
    }

    /** The play never reached the screen. */
    suspend fun abandon(eventId: String) = db.withTransaction {
        val row = db.playbackJournalDao().find(eventId) ?: return@withTransaction
        release(eventId, JSONObject(row.payload).optString("deliveryGrantId"))
        db.playbackJournalDao().delete(eventId)
    }

    /** Call before any new play: whatever is still STARTED was cut off by a restart. */
    suspend fun recover(currentBootCount: Int?): Int = db.withTransaction {
        val rows = db.playbackJournalDao().all()
        rows.forEach { row ->
            val payload = JSONObject(row.payload)
            val played = row.playedMs.coerceIn(0L, payload.optLong("expectedDurationMs", row.playedMs))
            payload.put("success", false)
                .put("failureReason", if (row.bootCount != null && currentBootCount != null && row.bootCount != currentBootCount) "UNKNOWN_POWER_LOSS" else "UNKNOWN_PROCESS_DEATH")
                .put("actualPlayedMs", played)
                .put("endedAt", Instant.parse(payload.getString("startedAt")).plusMillis(played).toString())
            db.proofDao().add(ProofEntity(row.eventId, payload.toString()))
            release(row.eventId, payload.optString("deliveryGrantId"))
            db.playbackJournalDao().delete(row.eventId)
        }
        rows.size
    }

    private suspend fun release(eventId: String, grantId: String?) {
        if (grantId.isNullOrBlank() || db.deliveryQuotaDao().hasReceipt(eventId) == null) return
        db.deliveryQuotaDao().deleteReceipt(eventId)
        db.deliveryQuotaDao().restore(grantId)
    }
}
