package com.ooro.screenplayer.player

import com.ooro.screenplayer.model.ManifestItem

/** Two-slot state: the committed creative stays visible until the prepared candidate is frame-ready. */
internal class CreativeHandoffController(initial: ManifestItem? = null, initialPlaybackKey: Int = 0) {
    data class Slot(val item: ManifestItem, val playbackKey: Int, val slotKey: Long)
    data class Slots(val visible: Slot?, val incoming: Slot?)
    data class Swap(val outgoing: Slot?, val incoming: Slot)

    private var nextSlotKey = 1L
    private var visible: Slot? = null
    private var incoming: Slot? = initial?.let { Slot(it, initialPlaybackKey, nextSlotKey++) }
    private var incomingAssetPrepared = false

    fun slots(): Slots = Slots(visible, incoming)

    fun select(item: ManifestItem?, playbackKey: Int) {
        if (item == null) {
            visible = null
            incoming = null
            incomingAssetPrepared = false
        } else if (item.id == visible?.item?.id && playbackKey == visible?.playbackKey) {
            incoming = null
            incomingAssetPrepared = false
        } else if (item.id != incoming?.item?.id || playbackKey != incoming?.playbackKey) {
            incoming = Slot(item, playbackKey, nextSlotKey++)
            incomingAssetPrepared = false
        }
    }

    fun assetPrepared(slotKey: Long): Boolean {
        if (incoming?.slotKey != slotKey) return false
        incomingAssetPrepared = true
        return true
    }

    /** The candidate is promoted only after its verified asset produced a drawable frame. */
    fun firstFrameReady(slotKey: Long): Swap? {
        val candidate = incoming?.takeIf { it.slotKey == slotKey && incomingAssetPrepared } ?: return null
        val swap = Swap(visible, candidate)
        visible = candidate
        incoming = null
        incomingAssetPrepared = false
        return swap
    }

    fun preparationFailed(slotKey: Long): Slot? {
        val failed = incoming?.takeIf { it.slotKey == slotKey } ?: return null
        incoming = null
        incomingAssetPrepared = false
        return failed
    }

    fun expireVisible(slotKey: Long): Boolean {
        if (visible?.slotKey != slotKey) return false
        visible = null
        return true
    }

    fun shouldRecordProof(slotKey: Long): Boolean = visible?.slotKey == slotKey
}
