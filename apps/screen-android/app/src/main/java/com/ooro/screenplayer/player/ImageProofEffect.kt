package com.ooro.screenplayer.player

import android.os.SystemClock
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.delay

/**
 * Times one image creative for proof of play. Time counts only while the player is in front. An image
 * that leaves early (covered, unassignment, expired authorization) is reported as interrupted: an open
 * playback session would otherwise be completed by the next showing of the same item, with the old
 * start time.
 */
@Composable
internal fun ImageProofEffect(
    itemId: String,
    playbackKey: Int,
    restartKey: Any,
    durationMs: Long,
    awaitRenderable: suspend () -> Boolean,
    onStarted: () -> Unit,
    onFinished: (shownMs: Long, success: Boolean, reason: String?) -> Unit,
) {
    // Elapsed-realtime start of the unfinished showing, or -1 when none is open.
    val openedAt = remember(itemId, playbackKey) { longArrayOf(-1L) }
    val lifecycle by LocalLifecycleOwner.current.lifecycle.currentStateFlow.collectAsState()
    val visible = lifecycle.isAtLeast(Lifecycle.State.RESUMED)
    LaunchedEffect(itemId, playbackKey, restartKey, visible) {
        if (!visible) {
            if (openedAt[0] >= 0) {
                onFinished((SystemClock.elapsedRealtime() - openedAt[0]).coerceIn(0, durationMs), false, "INTERRUPTED")
                openedAt[0] = -1
            }
            return@LaunchedEffect
        }
        if (!awaitRenderable()) return@LaunchedEffect
        if (openedAt[0] < 0) openedAt[0] = SystemClock.elapsedRealtime()
        onStarted()
        delay(durationMs)
        openedAt[0] = -1
        onFinished(durationMs, true, null)
    }
    DisposableEffect(itemId, playbackKey) {
        // Deliberately the callback captured with this item, not the latest one.
        onDispose {
            if (openedAt[0] >= 0) {
                onFinished((SystemClock.elapsedRealtime() - openedAt[0]).coerceIn(0, durationMs), false, "INTERRUPTED")
                openedAt[0] = -1
            }
        }
    }
}
