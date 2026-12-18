package com.ooro.screenplayer

import com.ooro.screenplayer.model.DeviceManifest
import java.time.Instant
import java.time.ZoneId

internal const val DEVICE_CLOCK_SKEW_WARNING_MILLIS = 5 * 60_000L
internal const val MANIFEST_REFRESH_STALE_AFTER_MILLIS = PERIODIC_MANIFEST_CHECK_INTERVAL_MILLIS * 2

enum class DeviceClockStatus { UNKNOWN, IN_SYNC, SKEWED }
enum class CachedManifestStatus { MISSING, UNPAIRED, EMPTY, SCREEN_MISMATCH, PRESENT }
enum class CachedLeaseStatus { UNKNOWN, CURRENT, EXPIRED }
enum class CachedScheduleStatus { UNKNOWN, ACTIVE, INACTIVE }
enum class CachedAssetsStatus { UNKNOWN, VERIFIED, MISSING_OR_UNVERIFIED }
enum class CachedRefreshStatus { UNKNOWN, RECENT, REFRESH_OVERDUE, UNRELIABLE_DEVICE_CLOCK }

data class CachedPlaybackDiagnosis(
    val clock: DeviceClockStatus,
    val clockSkewMillis: Long?,
    val manifest: CachedManifestStatus,
    val refreshLease: CachedLeaseStatus,
    val schedule: CachedScheduleStatus,
    val deviceScheduleActiveCount: Int,
    val trustedScheduleActiveCount: Int?,
    val assets: CachedAssetsStatus,
    val refresh: CachedRefreshStatus,
)

internal fun diagnoseCachedPlayback(
    manifest: DeviceManifest?,
    pairedScreenId: String?,
    verifiedItemIds: Set<String>,
    now: Instant,
    serverDate: Instant?,
    acceptedAtMillis: Long?,
): CachedPlaybackDiagnosis {
    val skew = serverDate?.toEpochMilli()?.minus(now.toEpochMilli())
    val clock = when {
        skew == null -> DeviceClockStatus.UNKNOWN
        kotlin.math.abs(skew) > DEVICE_CLOCK_SKEW_WARNING_MILLIS -> DeviceClockStatus.SKEWED
        else -> DeviceClockStatus.IN_SYNC
    }
    val manifestStatus = when {
        manifest == null -> CachedManifestStatus.MISSING
        pairedScreenId == null -> CachedManifestStatus.UNPAIRED
        manifest.screenId != pairedScreenId -> CachedManifestStatus.SCREEN_MISMATCH
        manifest.items.isEmpty() && manifest.sponsoredItem == null && manifest.sponsorSlot?.creative == null -> CachedManifestStatus.EMPTY
        else -> CachedManifestStatus.PRESENT
    }
    val lease = when {
        manifest?.validUntil == null || serverDate == null -> CachedLeaseStatus.UNKNOWN
        manifest.validUntil.isAfter(serverDate) -> CachedLeaseStatus.CURRENT
        else -> CachedLeaseStatus.EXPIRED
    }
    val primary = manifest?.takeIf { it.screenId == pairedScreenId }?.let { it.copy(items = it.primaryPlaybackItems(now)) }
    val zone = primary?.let { runCatching { ZoneId.of(it.timezone) }.getOrNull() }
    val scheduled = if (primary == null || zone == null) emptyList() else primary.items.filter { it.isActive(now, zone) }
    val trustedScheduled = if (primary == null || zone == null || serverDate == null) null else primary.items.filter { it.isActive(serverDate, zone) }
    val schedule = when {
        manifestStatus != CachedManifestStatus.PRESENT || zone == null -> CachedScheduleStatus.UNKNOWN
        scheduled.isEmpty() -> CachedScheduleStatus.INACTIVE
        else -> CachedScheduleStatus.ACTIVE
    }
    val assets = when {
        scheduled.isEmpty() -> CachedAssetsStatus.UNKNOWN
        scheduled.any { it.id in verifiedItemIds } -> CachedAssetsStatus.VERIFIED
        else -> CachedAssetsStatus.MISSING_OR_UNVERIFIED
    }
    val refresh = when {
        acceptedAtMillis == null || acceptedAtMillis <= 0L -> CachedRefreshStatus.UNKNOWN
        clock == DeviceClockStatus.SKEWED -> CachedRefreshStatus.UNRELIABLE_DEVICE_CLOCK
        acceptedAtMillis - now.toEpochMilli() > DEVICE_CLOCK_SKEW_WARNING_MILLIS -> CachedRefreshStatus.UNRELIABLE_DEVICE_CLOCK
        now.toEpochMilli() - acceptedAtMillis > MANIFEST_REFRESH_STALE_AFTER_MILLIS -> CachedRefreshStatus.REFRESH_OVERDUE
        else -> CachedRefreshStatus.RECENT
    }
    return CachedPlaybackDiagnosis(clock, skew, manifestStatus, lease, schedule, scheduled.size, trustedScheduled?.size, assets, refresh)
}

internal fun cachedPlaybackDiagnosisMessage(diagnosis: CachedPlaybackDiagnosis): String = when {
    diagnosis.clock == DeviceClockStatus.SKEWED -> "DEVICE_CLOCK_SKEW · device time differs from trusted API time; delivery requires authenticated schedule time"
    diagnosis.manifest == CachedManifestStatus.MISSING -> "NO_CACHED_MANIFEST · no accepted manifest is stored"
    diagnosis.manifest == CachedManifestStatus.UNPAIRED -> "UNPAIRED · cached content cannot be selected without a paired screen identity"
    diagnosis.manifest == CachedManifestStatus.SCREEN_MISMATCH -> "SCREEN_IDENTITY_MISMATCH · cached manifest does not match the paired screen"
    diagnosis.manifest == CachedManifestStatus.EMPTY -> "EMPTY_MANIFEST · no approved campaign items are present in the cached manifest"
    diagnosis.schedule == CachedScheduleStatus.INACTIVE -> "SCHEDULE_INACTIVE · no cached campaign is active at the device time"
    diagnosis.assets == CachedAssetsStatus.MISSING_OR_UNVERIFIED -> "CACHED_ASSET_UNVERIFIED · active campaigns have no verified local asset"
    diagnosis.refresh == CachedRefreshStatus.REFRESH_OVERDUE -> "CACHED_MANIFEST_STALE · last accepted manifest is older than two refresh intervals"
    diagnosis.refreshLease == CachedLeaseStatus.EXPIRED -> "REFRESH_LEASE_EXPIRED · cached delivery is blocked until authenticated authorization is renewed"
    else -> "CACHED_PLAYBACK_DIAGNOSIS_RECORDED · inspect individual manifest, schedule, asset, lease, and clock fields"
}

/** Diagnostic eligibility never extends the authenticated server authorization lease. */
internal fun cachedPrimaryPlaybackEligible(diagnosis: CachedPlaybackDiagnosis, hasServerIssuedLease: Boolean): Boolean =
    hasServerIssuedLease && diagnosis.refreshLease == CachedLeaseStatus.CURRENT && diagnosis.clock != DeviceClockStatus.SKEWED &&
        diagnosis.manifest == CachedManifestStatus.PRESENT &&
        diagnosis.schedule == CachedScheduleStatus.ACTIVE &&
        diagnosis.assets == CachedAssetsStatus.VERIFIED
