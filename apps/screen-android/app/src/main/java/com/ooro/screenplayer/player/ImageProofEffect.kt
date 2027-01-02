package com.ooro.screenplayer.player

import android.os.SystemClock
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.LifecycleOwner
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
    val owner = LocalLifecycleOwner.current
    fun interrupt() {
        if (openedAt[0] >= 0) {
            onFinished((SystemClock.elapsedRealtime() - openedAt[0]).coerceIn(0, durationMs), false, "INTERRUPTED")
            openedAt[0] = -1
        }
    }
    val pauses = onPause(owner) { interrupt() }
    val state by owner.lifecycle.currentStateFlow.collectAsState()
    LaunchedEffect(itemId, playbackKey, restartKey, pauses, state) {
        if (!owner.isInFront() || !awaitRenderable()) return@LaunchedEffect
        if (openedAt[0] < 0) openedAt[0] = SystemClock.elapsedRealtime()
        onStarted()
        delay(durationMs)
        // Compose may not have run since the screen was covered; the observer has.
        if (openedAt[0] < 0 || !owner.isInFront()) return@LaunchedEffect
        openedAt[0] = -1
        onFinished(durationMs, true, null)
    }
    DisposableEffect(itemId, playbackKey) {
        // Deliberately the callback captured with this item, not the latest one.
        onDispose { interrupt() }
    }
}

/**
 * Runs one showing of a sponsor-slot image and says whether the image may be visible. It may only after [onStart] has
 * put the play on record and returned its id; until then, and when that is refused, the slot stays neutral and it is
 * asked again every [retryMs]. [onEnd] receives the time in front, and whether that was the whole duration.
 */
@Composable
internal fun sponsorShowing(
    key: Any,
    ready: Boolean,
    durationMs: Long,
    onStart: suspend () -> String?,
    onEnd: (id: String, shownMs: Long, success: Boolean) -> Unit,
    retryMs: Long = 10_000L,
): Boolean {
    val owner = LocalLifecycleOwner.current
    val visible = remember(key) { mutableStateOf(false) }
    val open = remember(key) { arrayOfNulls<String>(1) }
    val openedAt = remember(key) { longArrayOf(0L) }
    fun end(success: Boolean) {
        val id = open[0] ?: return
        open[0] = null
        onEnd(id, (SystemClock.elapsedRealtime() - openedAt[0]).coerceAtLeast(0L), success)
    }
    val pauses = onPause(owner) { end(false); visible.value = false }
    val state by owner.lifecycle.currentStateFlow.collectAsState()
    LaunchedEffect(key, ready, pauses, state) {
        if (!ready || !owner.isInFront()) return@LaunchedEffect
        var id = onStart()
        while (id == null) { delay(retryMs); id = onStart() }
        open[0] = id
        openedAt[0] = SystemClock.elapsedRealtime()
        // Paused while the start was being written: nothing was shown.
        if (!owner.isInFront()) { end(false); return@LaunchedEffect }
        visible.value = true
        delay(durationMs)
        // Compose may not have run since the screen was covered; the observer has.
        if (owner.isInFront()) end(true)
    }
    DisposableEffect(key) { onDispose { end(false) } }
    return visible.value
}

/**
 * Runs [action] as soon as the player is paused. Compose stops recomposing once the Activity stops,
 * so state read in composition is too late for proof timing and for stopping video. The returned
 * pause count goes into effect keys beside the visibility state: a pause and resume with no frame
 * between them leaves that state unchanged.
 */
@Composable
internal fun onPause(owner: LifecycleOwner, action: () -> Unit): Int {
    val changes = remember { mutableIntStateOf(0) }
    val latest = rememberUpdatedState(action)
    DisposableEffect(owner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_PAUSE) { latest.value(); changes.intValue++ }
        }
        owner.lifecycle.addObserver(observer)
        onDispose { owner.lifecycle.removeObserver(observer) }
    }
    return changes.intValue
}

private fun LifecycleOwner.isInFront() = lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)
