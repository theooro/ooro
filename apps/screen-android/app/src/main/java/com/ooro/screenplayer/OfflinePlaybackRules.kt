package com.ooro.screenplayer

import com.ooro.screenplayer.model.DeviceManifest
import com.ooro.screenplayer.model.ManifestItem
import com.ooro.screenplayer.player.ScheduleEngine
import com.ooro.screenplayer.model.CreativeType
import com.ooro.screenplayer.model.DisplayLayout
import java.time.Duration
import java.time.Instant

internal const val MANIFEST_REFRESH_LEAD_MILLIS = 120_000L
internal const val NETWORK_RECOVERY_THROTTLE_MILLIS = 30_000L
internal const val MANIFEST_UPDATE_POLL_INTERVAL_MILLIS = 180_000L
internal const val MAX_OFFLINE_AUTHORIZATION_MILLIS = 15 * 60_000L
internal const val OFFLINE_AUTHORIZATION_SAFETY_MILLIS = 5_000L

internal data class OfflineAuthorization(
    val screenId: String,
    val receivedElapsedMillis: Long,
    val bootCount: Int,
    val durationMillis: Long,
    val serverTimeUtcMillis: Long,
)

internal enum class OfflineAuthorizationFailure {
    MISSING_ANCHOR,
    UNPAIRED,
    IDENTITY_MISMATCH,
    TRUSTED_TIME_UNAVAILABLE,
    DEVICE_REBOOTED,
    MONOTONIC_CLOCK_ROLLBACK,
    CORRUPT_ANCHOR,
    EXPIRED,
}

internal data class OfflineAuthorizationEvaluation(
    val remainingMillis: Long,
    val failure: OfflineAuthorizationFailure? = null,
) {
    val authorized: Boolean get() = remainingMillis > 0L && failure == null
}

/** A manifest lease is measured from the authenticated HTTPS response using monotonic time. */
internal fun issueOfflineAuthorization(
    screenId: String,
    generatedAt: Instant?,
    validUntil: Instant?,
    authenticatedServerDate: Instant?,
    receivedElapsedMillis: Long,
    bootCount: Int?,
): OfflineAuthorization? {
    val issued = generatedAt ?: return null
    val expiry = validUntil ?: return null
    val serverNow = authenticatedServerDate ?: return null
    val boot = bootCount ?: return null
    if (screenId.isBlank() || receivedElapsedMillis < 0L || boot < 0) return null
    if (expiry <= issued || serverNow < issued.minusSeconds(5) || serverNow >= expiry) return null
    val authenticatedNow = maxOf(serverNow, issued)
    val remaining = Duration.between(authenticatedNow, expiry).toMillis() - OFFLINE_AUTHORIZATION_SAFETY_MILLIS
    if (remaining !in 1..MAX_OFFLINE_AUTHORIZATION_MILLIS) return null
    return OfflineAuthorization(screenId, receivedElapsedMillis, boot, remaining, serverNow.toEpochMilli())
}

internal fun serverTimeDoesNotRollback(previousServerTimeUtcMillis: Long?, incomingServerTimeUtcMillis: Long): Boolean =
    previousServerTimeUtcMillis == null || incomingServerTimeUtcMillis >= previousServerTimeUtcMillis

internal fun offlineAuthorizationRemainingMillis(
    authorization: OfflineAuthorization?,
    pairedScreenId: String?,
    currentElapsedMillis: Long,
    currentBootCount: Int?,
): Long = evaluateOfflineAuthorization(authorization, pairedScreenId, currentElapsedMillis, currentBootCount).remainingMillis

/**
 * Android 10 only gives this player a monotonic clock whose epoch is the current
 * boot. It cannot safely carry an authorization deadline across a reboot, so a
 * boot change requires a fresh authenticated manifest. Wall time is deliberately
 * not consulted here.
 */
internal fun evaluateOfflineAuthorization(
    authorization: OfflineAuthorization?,
    pairedScreenId: String?,
    currentElapsedMillis: Long,
    currentBootCount: Int?,
): OfflineAuthorizationEvaluation {
    if (authorization == null) return OfflineAuthorizationEvaluation(0L, OfflineAuthorizationFailure.MISSING_ANCHOR)
    if (pairedScreenId.isNullOrBlank()) return OfflineAuthorizationEvaluation(0L, OfflineAuthorizationFailure.UNPAIRED)
    if (authorization.screenId != pairedScreenId) return OfflineAuthorizationEvaluation(0L, OfflineAuthorizationFailure.IDENTITY_MISMATCH)
    if (authorization.bootCount < 0 || authorization.receivedElapsedMillis < 0L ||
        authorization.serverTimeUtcMillis <= 0L || authorization.durationMillis !in 1..MAX_OFFLINE_AUTHORIZATION_MILLIS
    ) return OfflineAuthorizationEvaluation(0L, OfflineAuthorizationFailure.CORRUPT_ANCHOR)
    if (currentBootCount == null || currentBootCount < 0) return OfflineAuthorizationEvaluation(0L, OfflineAuthorizationFailure.TRUSTED_TIME_UNAVAILABLE)
    if (currentBootCount != authorization.bootCount) return OfflineAuthorizationEvaluation(0L, OfflineAuthorizationFailure.DEVICE_REBOOTED)
    if (currentElapsedMillis < 0L || currentElapsedMillis < authorization.receivedElapsedMillis) {
        return OfflineAuthorizationEvaluation(0L, OfflineAuthorizationFailure.MONOTONIC_CLOCK_ROLLBACK)
    }
    val remaining = (authorization.durationMillis - (currentElapsedMillis - authorization.receivedElapsedMillis)).coerceAtLeast(0L)
    return if (remaining > 0L) OfflineAuthorizationEvaluation(remaining)
    else OfflineAuthorizationEvaluation(0L, OfflineAuthorizationFailure.EXPIRED)
}

internal fun offlineAuthorizationRecoveryMessage(failure: OfflineAuthorizationFailure?): String = when (failure) {
    OfflineAuthorizationFailure.DEVICE_REBOOTED -> "Offline playback is paused because this device rebooted and cannot verify trusted time across boots. Connect to the approved network and tap Retry Connection to refresh authorization."
    OfflineAuthorizationFailure.MONOTONIC_CLOCK_ROLLBACK -> "Offline playback is paused because monotonic device time moved backwards. Connect to the approved network and tap Retry Connection to refresh authorization."
    OfflineAuthorizationFailure.TRUSTED_TIME_UNAVAILABLE -> "Offline authorization cannot be verified. Connect to the approved network and tap Retry Connection to refresh authorization."
    OfflineAuthorizationFailure.MISSING_ANCHOR, OfflineAuthorizationFailure.CORRUPT_ANCHOR -> "Offline authorization is missing or invalid. Connect to the approved network and tap Retry Connection to refresh authorization."
    OfflineAuthorizationFailure.UNPAIRED -> "Pair this display with OORO before playback can be authorized."
    OfflineAuthorizationFailure.IDENTITY_MISMATCH -> "This cached authorization belongs to another screen. Connect to the approved network to refresh this display's authorization."
    OfflineAuthorizationFailure.EXPIRED, null -> "Offline authorization expired. Connect to the approved network and tap Retry Connection to refresh authorization."
}

internal fun shouldPollForManifestUpdate(nowElapsedMillis: Long, lastPollElapsedMillis: Long): Boolean =
    lastPollElapsedMillis <= 0L || nowElapsedMillis - lastPollElapsedMillis >= MANIFEST_UPDATE_POLL_INTERVAL_MILLIS

internal fun shouldRefreshAfterNetworkRecovery(nowElapsedMillis: Long, lastRefreshElapsedMillis: Long): Boolean =
    lastRefreshElapsedMillis <= 0L || nowElapsedMillis - lastRefreshElapsedMillis >= NETWORK_RECOVERY_THROTTLE_MILLIS

internal fun syncRetryDelayMillis(attempt: Int, jitterMillis: Long): Long {
    val exponent = attempt.coerceIn(1, 8)
    val baseMillis = (1L shl exponent).coerceAtMost(300L) * 1_000L
    return baseMillis + jitterMillis.coerceIn(0L, 999L)
}

/** Fresh response authorization comes from the authenticated HTTPS server time and bounded lease, never device wall time. */
internal fun manifestIsAuthorizedAt(manifest: DeviceManifest, now: Instant): Boolean =
    issueOfflineAuthorization(manifest.screenId, manifest.generatedAt, manifest.validUntil, manifest.authenticatedServerTime, 0L, 0) != null

/** Compatibility timer for non-delivery UI refresh; no campaign time boundary controls playback. */
internal fun scheduleReevaluationDelayMillis(
    manifest: DeviceManifest?,
    now: Instant,
    fallbackPollMillis: Long = 60_000L,
): Long {
    return fallbackPollMillis.coerceAtLeast(1L)
}

/** Refresh before the manifest authorization lease ends; this never extends the authorization window. */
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
    return scheduler.next(manifest, now, offset, verifiedItemIds)
}

/** Selects cached items only after the caller confirms the paired, unexpired monotonic lease. */
internal fun nextVerifiedCachedItem(
    manifest: DeviceManifest,
    scheduler: ScheduleEngine,
    now: Instant,
    offset: Int,
    verifiedItemIds: Set<String>,
): ManifestItem? = scheduler.next(manifest, now, offset, verifiedItemIds)

internal enum class CachedStartupBlock {
    NONE,
    NO_MANIFEST,
    UNPAIRED,
    SCREEN_ID_MISMATCH,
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
    allowExpiredForOfflinePlayback: Boolean = true,
): CachedStartupResolution {
    if (manifest == null) return CachedStartupResolution(null, null, CachedStartupBlock.NO_MANIFEST)
    if (pairedScreenId == null) return CachedStartupResolution(null, null, CachedStartupBlock.UNPAIRED)
    if (manifest.screenId != pairedScreenId) return CachedStartupResolution(null, null, CachedStartupBlock.SCREEN_ID_MISMATCH)
    val firstItem = nextVerifiedCachedItem(manifest, scheduler, now, 0, verifiedItemIds)
    return if (firstItem == null) CachedStartupResolution(manifest, null, CachedStartupBlock.NO_ELIGIBLE_VERIFIED_ASSET)
    else CachedStartupResolution(manifest, firstItem, CachedStartupBlock.NONE)
}

internal fun offlineEmptyMessage(
    manifest: DeviceManifest,
    now: Instant,
    verifiedItemIds: Set<String>,
    allowExpiredCachedManifest: Boolean = false,
): String = when {
    manifest.version <= 0L -> "No cached ads are available\nConnect this screen and sync an approved campaign."
    manifest.deliveryReasons.isNotEmpty() -> manifest.deliveryReasons.distinct().joinToString("\n") { deliveryReasonMessage(it) }
    manifest.items.isEmpty() -> "No delivery is authorized for this screen\nCheck campaign state, funding, approval, assignment, and device quota in the admin console."
    manifest.items.none { it.id in verifiedItemIds } -> "No verified ads are cached\nReconnect to download approved content."
    manifest.items.any { it.id in verifiedItemIds && it.deliveryQuota == null } -> "The manifest has no per-screen delivery quota\nThe server must issue an explicit bounded quota or approved unlimited grant."
    manifest.items.none { it.hasAuthorizedDeliveryQuota } -> "Authorized delivery quota is exhausted\nReconnect for a new approved grant."
    else -> "No eligible verified creative is available\nCheck local asset integrity and campaign delivery state."
}

internal fun deliveryReasonMessage(reason: String): String = when (reason) {
    "NO_ASSIGNMENT" -> "No campaign is assigned to this screen."
    "DISPLAY_DISABLED" -> "This screen is disabled or unavailable for delivery."
    "CLIENT_QUOTA_UNSUPPORTED" -> "This player version cannot enforce delivery quotas; update the player before assigning campaigns."
    "CAMPAIGN_INACTIVE" -> "Assigned campaigns are not active. An administrator must explicitly activate an approved campaign."
    "APPROVAL_REQUIRED" -> "Campaign approval is required before delivery."
    "FUNDING_REQUIRED" -> "Campaign funding or payment is not complete."
    "NO_DELIVERY_QUOTA" -> "No per-screen delivery quota is authorized."
    "NO_APPROVED_CREATIVE" -> "No campaign has an approved creative."
    "ASSET_UNAVAILABLE" -> "Approved creative assets are missing or do not have valid checksum metadata."
    "NO_ELIGIBLE_CREATIVE" -> "No approved creative asset is eligible for this screen."
    else -> "Delivery is unavailable ($reason). Check the campaign and screen authorization in admin."
}

internal fun eligibleSponsoredItem(manifest: DeviceManifest, now: Instant, verifiedItemIds: Set<String>): ManifestItem? {
    if (manifest.layoutContractVersion < 3 || manifest.layout !in setOf(DisplayLayout.FOUR_ZONE, DisplayLayout.AD_NAV_OFFER)) return null
    val item = manifest.sponsoredItem ?: return null
    if (item.type != CreativeType.IMAGE || item.id !in verifiedItemIds) return null
    return item.takeIf { it.hasAuthorizedDeliveryQuota }
}

internal fun acknowledgedProofEventIds(selectedIds: Set<String>, serverAcceptedIds: Set<String>): Set<String> =
    selectedIds intersect serverAcceptedIds
