package com.ooro.screenplayer.data

import android.util.Log
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

/**
 * Writes finished plays in order, with one worker. When storage refuses one, such as on a full disk, [available]
 * turns false and no new play may start until a write has succeeded, so only what was already on screen can wait here.
 *
 * A refused record is tried again at once in the space [reserve] gives up, and the reserve must be held again before a
 * new play. Only if that fails too does a record wait in memory. A power cut then loses how the play ended, never that
 * it started: every play is in the journal before it is shown, and is reported as unknown.
 * Use from one thread.
 */
internal class PlayRecorder(private val scope: CoroutineScope, private val reserve: ProofReserve? = null, private val wait: suspend (Long) -> Unit = { delay(it) }) {
    private class Write(val probe: Boolean, val save: suspend () -> Unit)
    private val waiting = ArrayDeque<Write>()
    private var working = false
    private var pause = FIRST_PAUSE_MILLIS
    private val ready = MutableStateFlow(true)
    val available: StateFlow<Boolean> = ready
    val pending: Int get() = waiting.count { !it.probe }

    /** Sets the reserve aside. No play may start before it is held. */
    fun prepare() {
        if (reserve == null) return
        ready.value = false
        if (waiting.isEmpty()) add(Write(false) {})
    }

    /** False means this record could not be held either. */
    fun record(save: suspend () -> Unit): Boolean {
        if (waiting.size >= MAX_WAITING) {
            Log.e("OoroPlayback", "playback record lost: storage is unavailable and $MAX_WAITING records already wait")
            return false
        }
        add(Write(false, save))
        return true
    }

    /** Storage refused to start a play. [probe] must write as much as a play does and leave nothing behind. */
    fun refused(probe: suspend () -> Unit) {
        ready.value = false
        if (waiting.isEmpty()) add(Write(true, probe))
    }

    private fun add(write: Write) {
        waiting += write
        if (working) return
        working = true
        scope.launch { try { work(firstNeedsPause = write.probe) } finally { working = false } }
    }

    private suspend fun work(firstNeedsPause: Boolean) {
        if (firstNeedsPause) pauseThenSlowDown()
        while (true) {
            if (waiting.isEmpty()) {
                val held = reserve == null || reserve.hold()
                if (waiting.isNotEmpty()) continue
                if (held) break
                ready.value = false
                pauseThenSlowDown()
                continue
            }
            val next = waiting.first()
            try {
                next.save()
                // A probe is smaller than real use, so only a kept record returns to quick retries.
                if (!next.probe) pause = FIRST_PAUSE_MILLIS
            } catch (error: CancellationException) {
                throw error
            } catch (error: android.database.SQLException) {
                ready.value = false
                // A probe asks whether there is room for a play besides the reserve, so it may not use it.
                if (!next.probe && reserve?.release() == true) continue
                Log.e("OoroPlayback", "playback record not saved; waiting=${waiting.size} reason=${error.javaClass.simpleName}")
                pauseThenSlowDown()
                continue
            } catch (error: Exception) {
                // Not storage: repeating it cannot help and must not hold back the records behind it.
                Log.e("OoroPlayback", "playback record could not be written", error)
            }
            waiting.removeFirst()
        }
        ready.value = true
    }

    private suspend fun pauseThenSlowDown() {
        val now = pause
        pause = (pause * 2).coerceAtMost(MAX_PAUSE_MILLIS)
        wait(now)
    }

    companion object {
        const val MAX_WAITING = 32
        const val FIRST_PAUSE_MILLIS = 1_000L
        const val MAX_PAUSE_MILLIS = 60_000L
    }
}
