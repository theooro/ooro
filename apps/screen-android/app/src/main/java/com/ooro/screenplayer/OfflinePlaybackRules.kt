package com.ooro.screenplayer

import com.ooro.screenplayer.model.DeviceManifest
import com.ooro.screenplayer.model.ManifestItem
import com.ooro.screenplayer.player.ScheduleEngine
import com.ooro.screenplayer.model.CreativeType
import com.ooro.screenplayer.model.DisplayLayout
import java.time.Duration
import java.time.Instant
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

internal const val MANIFEST_REFRESH_LEAD_MILLIS = 120_000L
internal const val NETWORK_RECOVERY_THROTTLE_MILLIS = 30_000L
internal const val PERIODIC_MANIFEST_CHECK_INTERVAL_MILLIS = 180_000L

internal fun shouldRunPeriodicManifestCheck(isPaired: Boolean, hasValidatedInternet: Boolean): Boolean =
    isPaired && hasValidatedInternet

/** Holds network work until Room and local authorization/cache checks have completed. */
internal class CachedStateReadiness {
    private val restored = CompletableDeferred<Unit>()
    suspend fun await() = restored.await()
    fun markRestored() { restored.complete(Unit) }
}

/** Causes cached schedule selection to be recomputed when wall-clock inputs change. */
internal class ScheduleEligibilityInvalidator {
    private val _revision = MutableStateFlow(0L)
    val revision: StateFlow<Long> = _revision.asStateFlow()

    fun onCachedStateRestored() = invalidate()
    fun onSystemClockChanged() = invalidate()
    fun onManifestRefreshCompleted() = invalidate()

    private fun invalidate() { _revision.update { it + 1L } }
}

internal fun shouldRefreshAfterNetworkRecovery(nowElapsedMillis: Long, lastRefreshElapsedMillis: Long): Boolean =
    lastRefreshElapsedMillis <= 0L || nowElapsedMillis - lastRefreshElapsedMillis >= NETWORK_RECOVERY_THROTTLE_MILLIS

internal fun syncRetryDelayMillis(attempt: Int, jitterMillis: Long): Long {
    val exponent = attempt.coerceIn(1, 8)
    val baseMillis = (1L shl exponent).coerceAtMost(300L) * 1_000L
    return baseMillis + jitterMillis.coerceIn(0L, 999L)
}

/** The server-issued window authorizes accepting a manifest response and V3 sponsor placement. */
internal fun manifestIsAuthorizedAt(manifest: DeviceManifest, now: Instant): Boolean =
    manifest.validUntil?.isAfter(now) == true

/** A cached row must still prove it was issued with a server authorization window. */
internal fun cachedManifestHasServerLease(manifest: DeviceManifest): Boolean = manifest.validUntil != null

/** Refresh before the server lease ends; this never extends the authorization window. */
internal fun manifestRefreshDelayMillis(
    validUntil: Instant?,
    now: Instant,
    leadMillis: Long = MANIFEST_REFRESH_LEAD_MILLIS,
): Long? {
    if (leadMillis < 0 || validUntil == null || !validUntil.isAfter(now)) return null
    return (Duration.between(now, validUntil).toMillis() - leadMillis).coerceAtLeast(0L)
}

/** Never publish a playlist until every URL-bearing item has a verified local asset. */
internal fun canCommitDownloadedManifest(requiredCount: Int, verifiedCount: Int): Boolean =
    requiredCount >= 0 && requiredCount == verifiedCount

internal fun canCommitManifestResponse(
    manifest: DeviceManifest,
    requiredCount: Int,
    verifiedCount: Int,
    now: Instant,
): Boolean = manifestIsAuthorizedAt(manifest, now) && canCommitDownloadedManifest(requiredCount, verifiedCount)

internal fun retainedAssetIds(requiredIds: Set<String>, currentlyPlayingItemId: String?): Set<String> =
    if (currentlyPlayingItemId == null) requiredIds else requiredIds + currentlyPlayingItemId

internal fun nextVerifiedManifestItem(
    manifest: DeviceManifest,
    scheduler: ScheduleEngine,
    now: Instant,
    offset: Int,
    verifiedItemIds: Set<String>,
): ManifestItem? {
    // This function selects from an already accepted manifest. validUntil is a
    // refresh lease, not an offline playback cutoff; the campaign schedule and
    // verified local asset remain authoritative for cached primary playback.
    if (!cachedManifestHasServerLease(manifest)) return null
    val primaryManifest = manifest.copy(items = manifest.primaryPlaybackItems(now))
    return scheduler.next(primaryManifest, now, offset, verifiedItemIds)
}

internal enum class CachedStartupBlock {
    NONE,
    NO_MANIFEST,
    UNPAIRED,
    SCREEN_ID_MISMATCH,
    MISSING_AUTHORIZATION,
    EMPTY_MANIFEST,
    NO_ACTIVE_SCHEDULE,
    NO_ELIGIBLE_VERIFIED_ASSET,
}

internal data class CachedStartupResolution(
    /** Null means the cached manifest must not be rendered for this device identity. */
    val manifest: DeviceManifest?,
    val firstItem: ManifestItem?,
    val block: CachedStartupBlock,
)

/** Resolves the persisted playlist without any network access or proof side effects. */
internal fun resolveCachedStartup(
    manifest: DeviceManifest?,
    pairedScreenId: String?,
    verifiedItemIds: Set<String>,
    scheduler: ScheduleEngine,
    now: Instant,
): CachedStartupResolution {
    if (manifest == null) return CachedStartupResolution(null, null, CachedStartupBlock.NO_MANIFEST)
    if (pairedScreenId == null) return CachedStartupResolution(null, null, CachedStartupBlock.UNPAIRED)
    if (manifest.screenId != pairedScreenId) return CachedStartupResolution(null, null, CachedStartupBlock.SCREEN_ID_MISMATCH)
    if (!cachedManifestHasServerLease(manifest)) return CachedStartupResolution(manifest, null, CachedStartupBlock.MISSING_AUTHORIZATION)
    if (manifest.items.isEmpty() && manifest.sponsoredItem == null && manifest.sponsorSlot?.creative == null) {
        return CachedStartupResolution(manifest, null, CachedStartupBlock.EMPTY_MANIFEST)
    }
    val firstItem = nextVerifiedManifestItem(manifest, scheduler, now, 0, verifiedItemIds)
    val authorizedSponsor = eligibleSponsoredItem(manifest, now, verifiedItemIds) != null ||
        manifest.v3SponsorPresentation(verifiedItemIds, now) != null
    if (firstItem != null || authorizedSponsor) return CachedStartupResolution(manifest, firstItem, CachedStartupBlock.NONE)
    val zone = runCatching { java.time.ZoneId.of(manifest.timezone) }.getOrNull()
    val hasActivePrimary = zone != null && manifest.primaryPlaybackItems(now).any { it.isActive(now, zone) }
    return CachedStartupResolution(manifest, null, if (hasActivePrimary) CachedStartupBlock.NO_ELIGIBLE_VERIFIED_ASSET else CachedStartupBlock.NO_ACTIVE_SCHEDULE)
}

internal fun emptyPlaybackMessage(manifest: DeviceManifest, verifiedItemIds: Set<String>, now: Instant): String {
    if (manifest.items.isEmpty() && manifest.sponsoredItem == null && manifest.sponsorSlot?.creative == null) {
        return "No approved ads in this manifest\nReconnect after approved content and verified assets are assigned."
    }
    val zone = runCatching { java.time.ZoneId.of(manifest.timezone) }.getOrNull()
        ?: return "Manifest timezone is invalid\nReconnect to refresh approved content."
    val primary = manifest.primaryPlaybackItems(now)
    if (primary.none { it.isActive(now, zone) }) {
        val activeSponsorReference = manifest.v3SponsorReferencedItem()?.takeIf { it.isActive(now, zone) }
        if (activeSponsorReference != null) {
            val sponsorReason = when {
                !manifest.offlineAuthorizedAt(now) -> "V3 sponsor authorization expired"
                activeSponsorReference.id !in verifiedItemIds -> "V3 sponsor asset is not checksum-verified"
                !activeSponsorReference.url.startsWith("https://") || activeSponsorReference.checksum?.matches(Regex("[0-9a-fA-F]{64}")) != true -> "V3 sponsor reference is invalid"
                else -> "V3 sponsor placement is unavailable"
            }
            return "$sponsorReason; sponsor area stays blank\nNo primary campaign is active at the device time."
        }
        return "No campaign is active at the device time\nCached ads will resume only when an approved campaign schedule is active."
    }
    if (primary.none { it.id in verifiedItemIds && it.isActive(now, zone) }) {
        return "No checksum-verified cached ad is available\nReconnect to refresh approved content and assets."
    }
    return "No eligible cached ad is available\nReconnect to refresh approved content."
}

internal fun cachedPlaybackNetworkFailureMessage(
    manifest: DeviceManifest?,
    pairedScreenId: String?,
    verifiedItemIds: Set<String>,
    now: Instant,
    scheduler: ScheduleEngine,
): String = when {
    pairedScreenId.isNullOrBlank() -> "Screen is not paired · connect with an authorized pairing code"
    manifest == null -> "No accepted cached manifest is available · connect to sync approved content"
    manifest.screenId != pairedScreenId -> "Cached manifest belongs to a different screen · refusing playback"
    !cachedManifestHasServerLease(manifest) -> "Cached manifest has no server-issued authorization window · refusing offline playback"
    nextVerifiedManifestItem(manifest, scheduler, now, 0, verifiedItemIds) != null ||
        eligibleSponsoredItem(manifest, now, verifiedItemIds) != null ||
        manifest.v3SponsorPresentation(verifiedItemIds, now) != null -> "Verified cached campaign or sponsor content active · reconnecting"
    else -> emptyPlaybackMessage(manifest, verifiedItemIds, now)
}

internal fun eligibleSponsoredItem(manifest: DeviceManifest, now: Instant, verifiedItemIds: Set<String>): ManifestItem? {
    if (manifest.layoutContractVersion < 3 || manifest.layout !in setOf(DisplayLayout.FOUR_ZONE, DisplayLayout.AD_NAV_OFFER) || !manifestIsAuthorizedAt(manifest, now)) return null
    val item = manifest.sponsoredItem ?: return null
    if (item.type != CreativeType.IMAGE || item.id !in verifiedItemIds) return null
    val zone = runCatching { java.time.ZoneId.of(manifest.timezone) }.getOrNull() ?: return null
    return item.takeIf { it.isActive(now, zone) }
}

internal fun acknowledgedProofEventIds(selectedIds: Set<String>, serverAcceptedIds: Set<String>): Set<String> =
    selectedIds intersect serverAcceptedIds
