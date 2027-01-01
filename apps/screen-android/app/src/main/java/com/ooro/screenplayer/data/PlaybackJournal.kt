package com.ooro.screenplayer.data

import androidx.room.withTransaction
import com.ooro.screenplayer.model.ProofOfPlay
import com.ooro.screenplayer.repository.proofPayload
import java.time.Instant
import org.json.JSONObject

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

    /** Writes what starting this play would, and takes it back in the same transaction. Throws while storage refuses it. */
    suspend fun rehearse(play: ProofOfPlay, bootCount: Int?) = db.withTransaction {
        begin(play, bootCount, reserve = false)
        abandon(play.eventId)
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
