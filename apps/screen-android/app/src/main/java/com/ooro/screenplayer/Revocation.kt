package com.ooro.screenplayer

import com.ooro.screenplayer.api.ManifestCodec
import com.ooro.screenplayer.data.ManifestEntity
import com.ooro.screenplayer.data.OoroDatabase
import com.ooro.screenplayer.model.DeviceManifest
import com.ooro.screenplayer.model.ManifestItem

/**
 * The accepted playlist minus whatever [incoming] withdraws, or null when it withdraws nothing.
 * It only ever removes or shortens: new content waits until it has been downloaded and verified.
 */
internal fun withoutRevoked(active: DeviceManifest, incoming: DeviceManifest): DeviceManifest? {
    if (!revokesContent(active, incoming)) return null
    val next = (incoming.items + listOfNotNull(incoming.sponsoredItem)).associateBy { it.id }
    fun remaining(old: ManifestItem): ManifestItem? {
        val new = next[old.id] ?: return null
        if (new.deliveryQuota?.let { !it.unlimited && (it.remainingPlays ?: 0) <= 0 } == true) return null
        val endsSooner = new.endAt != null && (old.endAt == null || new.endAt.isBefore(old.endAt))
        return if (endsSooner) old.copy(endAt = new.endAt) else old
    }
    val sponsor = active.sponsoredItem?.let(::remaining)
    return active.copy(
        items = active.items.mapNotNull(::remaining),
        sponsoredItem = sponsor,
        sponsorSlot = if (active.sponsoredItem != null && sponsor == null) active.sponsorSlot?.copy(creative = null) else active.sponsorSlot,
    )
}

/**
 * Stores and publishes a withdrawal before [stage] downloads anything, so a slow or dead download,
 * or a restart, cannot keep or bring back content the server has taken away. [shown] is what is on
 * screen when the caller holds it, which can be older than [stored].
 */
internal suspend fun <T> revokeThenStage(
    db: OoroDatabase,
    stored: ManifestEntity?,
    shown: DeviceManifest?,
    incoming: DeviceManifest,
    publish: (DeviceManifest) -> Unit,
    stage: suspend () -> T,
): T {
    val saved = stored?.let { runCatching { ManifestCodec.parse(it.json) }.getOrNull() }
    saved?.let { withoutRevoked(it, incoming) }?.let { db.manifestDao().put(stored.copy(json = ManifestCodec.encode(it))) }
    (shown ?: saved)?.let { withoutRevoked(it, incoming) }?.let(publish)
    return stage()
}
