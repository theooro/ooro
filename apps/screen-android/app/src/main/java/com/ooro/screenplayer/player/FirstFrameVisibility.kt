package com.ooro.screenplayer.player

/** Five seconds is the measured upper bound from the Allwinner reboot captures. */
internal const val KEEP_VIDEO_PLACEHOLDER_THRESHOLD_MS = 5_000L

internal enum class FirstFrameState { WAITING, SLOW, RENDERED, FAILED }

/** Pure monotonic-time state machine used by the Media3 callback and deterministic tests. */
internal class FirstFrameVisibility(private val thresholdMs: Long = KEEP_VIDEO_PLACEHOLDER_THRESHOLD_MS) {
    private var startedAtMs: Long? = null
    var state: FirstFrameState = FirstFrameState.WAITING
        private set

    init { require(thresholdMs >= 0) }

    fun begin(nowElapsedMs: Long) {
        startedAtMs = nowElapsedMs
        state = FirstFrameState.WAITING
    }

    fun markSlow(nowElapsedMs: Long): Long? {
        val started = startedAtMs ?: return null
        if (state != FirstFrameState.WAITING || nowElapsedMs - started < thresholdMs) return null
        state = FirstFrameState.SLOW
        return (nowElapsedMs - started).coerceAtLeast(0)
    }

    fun rendered(nowElapsedMs: Long): Long? {
        val started = startedAtMs ?: return null
        if (state == FirstFrameState.RENDERED || state == FirstFrameState.FAILED) return null
        state = FirstFrameState.RENDERED
        return (nowElapsedMs - started).coerceAtLeast(0)
    }

    fun failed(nowElapsedMs: Long): Long? {
        val started = startedAtMs ?: return null
        if (state == FirstFrameState.RENDERED || state == FirstFrameState.FAILED) return null
        state = FirstFrameState.FAILED
        return (nowElapsedMs - started).coerceAtLeast(0)
    }
}

internal fun keepsVideoPlaceholderVisible(state: FirstFrameState): Boolean = state != FirstFrameState.RENDERED

/** An image is visible only after its bitmap reached an actual Compose draw pass. */
internal fun keepsImagePlaceholderVisible(imageDecoded: Boolean, firstDrawCompleted: Boolean): Boolean =
    !imageDecoded || !firstDrawCompleted
