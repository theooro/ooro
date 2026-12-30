package com.ooro.screenplayer

import com.ooro.screenplayer.model.CreativeType

/** Stable keys keep expensive media work scoped to actual creative changes. */
internal data class CreativeImageDecodeKey(val path: String, val widthPx: Int, val heightPx: Int)

internal data class CreativePlaybackKey(val itemId: String, val playbackKey: Int, val preview: Boolean)

/** A slot is promoted only after the verified local frame is ready for display. */
internal fun canPromoteIncomingCreative(
    type: CreativeType,
    assetVerified: Boolean,
    imageDecoded: Boolean = false,
    videoFirstFrameRendered: Boolean = false,
): Boolean = assetVerified && when (type) {
    CreativeType.IMAGE -> imageDecoded
    CreativeType.VIDEO -> videoFirstFrameRendered
}

/** One-shot gate used to start proof timing only after the frame is drawn. */
internal class FirstVisibleFrameGate {
    var firstVisibleElapsedMs: Long? = null
        private set

    fun markVisible(elapsedRealtimeMs: Long): Boolean {
        if (elapsedRealtimeMs < 0L || firstVisibleElapsedMs != null) return false
        firstVisibleElapsedMs = elapsedRealtimeMs
        return true
    }
}

/** Animate ticker text only when it would otherwise be clipped by its viewport. */
internal fun tickerNeedsScroll(
    isVisible: Boolean,
    isResumed: Boolean,
    hasAnnouncements: Boolean,
    textWidthPx: Float,
    viewportWidthPx: Float,
): Boolean = isVisible && isResumed && hasAnnouncements && textWidthPx.isFinite() &&
    viewportWidthPx.isFinite() && textWidthPx > viewportWidthPx && viewportWidthPx > 0f

/** Avoid rebinding an Android view when it already owns the requested player instance. */
internal fun <T : Any> needsIdentityBinding(current: T?, desired: T?): Boolean = current !== desired

internal fun navigationMapIsVisible(active: Boolean): Boolean = active
