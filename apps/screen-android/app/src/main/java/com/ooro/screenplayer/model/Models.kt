package com.ooro.screenplayer.model

import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalTime
import java.time.ZoneId
import java.net.URI
import java.util.UUID

enum class PlayerStatus { UNPAIRED, SYNCING, READY, PLAYING, OFFLINE, DEGRADED, ERROR }
enum class CreativeType { IMAGE, VIDEO }
enum class FitMode { FIT, FILL, CENTER_CROP }
enum class DisplayLayout { FULLSCREEN_AD, FOUR_ZONE, AD_NAV_OFFER, SPLIT_50_25_25, FULLSCREEN_SERVICE, SPECIAL_CAMPAIGN }
enum class CtaType { WEBSITE, MENU, COUPON, WHATSAPP, CALL, DIRECTIONS, APP_DOWNLOAD, LEAD_FORM }

data class OfferMetadata(
    val brandName: String? = null,
    val promotionalText: String? = null,
    val offerTitle: String? = null,
    val offerSubtitle: String? = null,
    val offerValue: String? = null,
    val ctaType: CtaType? = null,
    val ctaLabel: String? = null,
    val ctaUrl: String? = null,
    val qrUrl: String? = null,
    val secondaryCtaLabel: String? = null,
    val secondaryCtaUrl: String? = null,
    val contactPhone: String? = null,
    val contactUrl: String? = null,
    val scanCount: Int? = null,
    val scanCountDisplayEnabled: Boolean = false,
    val accentColor: String? = null,
    /** OORO tracking-link record ID; used to match an explicitly authorized Layout Studio destination. */
    val authorizedDestinationId: String? = null
) {
    /** Explicit server-issued tracking destination; required by Layout Studio QR bindings. */
    val authorizedQrUrl: String? get() = normalizedWebUrl(qrUrl)
    /** Legacy offer UI may use a CTA URL; custom bound QR zones require authorizedQrUrl. */
    val validQrUrl: String? get() = authorizedQrUrl ?: normalizedWebUrl(ctaUrl)
    val hasOffer: Boolean get() = listOf(brandName, offerTitle, offerValue, offerSubtitle, ctaLabel).any { !it.isNullOrBlank() }
}

private fun normalizedWebUrl(value: String?): String? {
    val candidate = value?.trim()?.takeIf(String::isNotEmpty) ?: return null
    return runCatching {
        val uri = URI(candidate)
        candidate.takeIf {
            uri.scheme.equals("https", ignoreCase = true) || uri.scheme.equals("http", ignoreCase = true)
        }?.takeIf { !uri.host.isNullOrBlank() && uri.userInfo == null }
    }.getOrNull()
}

data class DeviceCredentials(val deviceId: String, val screenId: String, val workspaceId: String, val token: String, val name: String)
data class PairRequest(val pairingCode: String, val deviceId: String, val manufacturer: String, val model: String, val androidVersion: String, val appVersion: String)
data class PairResponse(val credentials: DeviceCredentials)
data class ManifestItem(val id: String, val campaignId: String, val creativeId: String, val type: CreativeType, val url: String, val checksum: String?, val durationSeconds: Int, val priority: Int, val startAt: Instant?, val endAt: Instant?, val daysOfWeek: Set<DayOfWeek>, val startTime: LocalTime?, val endTime: LocalTime?, val assetId: String? = null, val fitMode: FitMode = FitMode.FIT, val offer: OfferMetadata = OfferMetadata(), val playsPerLoop: Int = 1, val exclusive: Boolean = false, val sequence: Int = 0, val intervalSeconds: Double = 0.0, val scheduleId: String? = null) {
    val qrEnabled: Boolean get() = offer.validQrUrl != null
    fun isActive(now: Instant, zone: ZoneId): Boolean {
        val local = now.atZone(zone)
        if (startAt != null && now.isBefore(startAt)) return false
        if (endAt != null && !now.isBefore(endAt)) return false
        if (daysOfWeek.isNotEmpty() && local.dayOfWeek !in daysOfWeek) return false
        val time = local.toLocalTime()
        return when {
            startTime == null || endTime == null -> true
            startTime <= endTime -> time >= startTime && time < endTime
            else -> time >= startTime || time < endTime
        }
    }
}
data class LayoutConfig(val primaryWidthPercent: Int = 67, val adHeightPercent: Int = 89, val qrHeightPercent: Int = 32, val newsScrollSpeed: Int = 42) {
    val safePrimaryWidth: Int get() = primaryWidthPercent.coerceIn(55, 80)
    val safeAdHeight: Int get() = adHeightPercent.coerceIn(70, 95)
    val safeQrHeight: Int get() = qrHeightPercent.coerceIn(25, 70)
    val safeNewsScrollSpeed: Int get() = newsScrollSpeed.coerceIn(10, 120)
}
data class NewsAnnouncement(val id: String, val text: String, val priority: Int = 0)
data class NewsConfig(val scrollSpeed: Int = 42, val announcements: List<NewsAnnouncement> = emptyList())
data class SponsorCreativeReference(val campaignId: String, val creativeId: String, val assetId: String)
data class V3SponsorSlotContract(val contractVersion: Int, val slotId: String, val creative: SponsorCreativeReference?)
const val V3_SPONSOR_PLAYBACK_LANE = "V3_SPONSOR"
data class V3SponsorPresentation(val item: ManifestItem, val proofLane: String = V3_SPONSOR_PLAYBACK_LANE)
data class DeviceManifest(val version: Long, val screenId: String, val timezone: String, val items: List<ManifestItem>, val validUntil: Instant?, val layout: DisplayLayout = DisplayLayout.FULLSCREEN_AD, val layoutConfig: LayoutConfig = LayoutConfig(), val news: NewsConfig = NewsConfig(), val layoutContractVersion: Int = 1, val sponsoredItem: ManifestItem? = null, val layoutStudioContract: String? = null, val layoutVersion: Int = if (layoutContractVersion >= 3) 3 else 1, val sponsorSlot: V3SponsorSlotContract? = null) {
    /** A missing or expired server lease removes every sponsored reference. */
    fun offlineAuthorizedAt(now: Instant = Instant.now()): Boolean = validUntil?.isAfter(now) == true
    fun offlineLayoutFallback(): DeviceManifest = copy(items = emptyList(), sponsoredItem = null, sponsorSlot = sponsorSlot?.copy(creative = null), validUntil = null)
    /** An expired refresh lease does not revoke an already accepted cached main campaign. */
    @Suppress("UNUSED_PARAMETER")
    fun offlinePresentationAt(now: Instant = Instant.now()): DeviceManifest = if (validUntil != null) this else offlineLayoutFallback()
    fun v3SponsorReferencedItem(): ManifestItem? {
        if (layoutVersion != 3) return null
        val reference = sponsorSlot?.takeIf { it.contractVersion == 1 && it.slotId == "V3_SPONSOR" }?.creative ?: return null
        return items.firstOrNull { it.campaignId == reference.campaignId && it.creativeId == reference.creativeId && it.assetId == reference.assetId }
    }
    fun v3SponsorItem(now: Instant = Instant.now()): ManifestItem? {
        if (layoutVersion != 3 || !offlineAuthorizedAt(now)) return null
        val item = v3SponsorReferencedItem() ?: return null
        val zone = runCatching { ZoneId.of(timezone) }.getOrNull() ?: return null
        return item.takeIf { it.url.startsWith("https://") && it.checksum?.matches(Regex("[0-9a-fA-F]{64}")) == true && it.isActive(now, zone) }
    }
    fun v3SponsorPresentation(verifiedAssetIds: Set<String>, now: Instant = Instant.now()): V3SponsorPresentation? =
        v3SponsorItem(now)?.takeIf { it.id in verifiedAssetIds }?.let(::V3SponsorPresentation)
    fun primaryPlaybackItems(now: Instant = Instant.now()): List<ManifestItem> {
        // Keep the referenced V3 creative out of the primary lane even when its
        // sponsor authorization expires or fails validation. Invalid sponsor
        // metadata must never be a path into a different rendering/proof lane.
        if (layoutVersion != 3) return items
        val referencedSponsor = v3SponsorReferencedItem() ?: return items
        return items.filterNot { it.id == referencedSponsor.id }
    }
    @Suppress("UNUSED_PARAMETER")
    fun canResumeOffline(expectedScreenId: String, verifiedAssetCount: Int, now: Instant = Instant.now()): Boolean {
        val required = (items + listOfNotNull(sponsoredItem)).count { it.url.isNotBlank() }
        // Only a previously accepted Room manifest may use this predicate. It
        // does not authorize a network response or extend the server refresh lease.
        return screenId == expectedScreenId && validUntil != null && verifiedAssetCount == required
    }
}
@Suppress("UNUSED_PARAMETER")
fun manifestForNetworkFailure(cached: DeviceManifest?, fallback: DeviceManifest, now: Instant = Instant.now()): DeviceManifest =
    cached?.takeIf { it.validUntil != null } ?: fallback

/** Reuse a previously accepted manifest only for its paired screen and verified local assets. */
@Suppress("UNUSED_PARAMETER")
fun offlineStartupPresentation(cached: DeviceManifest, expectedScreenId: String, verifiedAssetCount: Int, missingAssetCount: Int, now: Instant = Instant.now()): DeviceManifest {
    return if (cached.canResumeOffline(expectedScreenId, verifiedAssetCount, now) && missingAssetCount == 0) cached else cached.offlineLayoutFallback()
}
data class ProofOfPlay(val eventId: String = UUID.randomUUID().toString(), val screenId: String, val deviceId: String, val campaignId: String, val creativeId: String, val scheduleItemId: String, val startedAt: Instant, val endedAt: Instant, val expectedDurationMs: Long = 0, val actualPlayedMs: Long = 0, val success: Boolean = true, val failureReason: String? = null, val appVersion: String, val assetId: String? = null, val slot: String = "MAIN")

data class PlaybackSession(val eventId: String, val itemId: String, val campaignId: String, val creativeId: String, val assetId: String?, val startedAt: Instant, val expectedDurationMs: Long, val slotId: String = "PRIMARY")
fun proofForPlayback(session: PlaybackSession, screenId: String, deviceId: String, endedAt: Instant, actualPlayedMs: Long, success: Boolean, failureReason: String?, appVersion: String) = ProofOfPlay(
    eventId = session.eventId,
    screenId = screenId,
    deviceId = deviceId,
    campaignId = session.campaignId,
    creativeId = session.creativeId,
    scheduleItemId = session.itemId,
    startedAt = session.startedAt,
    endedAt = endedAt,
    expectedDurationMs = session.expectedDurationMs,
    actualPlayedMs = actualPlayedMs,
    success = success,
    failureReason = failureReason,
    appVersion = appVersion,
    assetId = session.assetId,
    slot = if (session.slotId == V3_SPONSOR_PLAYBACK_LANE) V3_SPONSOR_PLAYBACK_LANE else "MAIN",
)
data class HeartbeatTelemetry(val location: com.ooro.screenplayer.location.LocationSnapshot? = null, val campaignId: String? = null, val creativeId: String? = null, val assetId: String? = null, val playbackState: String? = null, val playbackStartedAt: Instant? = null, val playbackPositionMs: Long? = null, val expectedDurationMs: Long? = null)
data class NavigationState(val active: Boolean = false, val destinationName: String? = null, val destinationLatitude: Double? = null, val destinationLongitude: Double? = null, val currentLatitude: Double? = null, val currentLongitude: Double? = null, val etaSeconds: Long? = null, val remainingDistanceMeters: Double? = null, val nextInstruction: String? = null, val nextManeuver: String? = null, val distanceToNextManeuverMeters: Double? = null, val routePolyline: String? = null, val updatedAt: Instant? = null)
data class RideNavigationState(val currentLatitude: Double? = null, val currentLongitude: Double? = null, val destinationName: String? = null, val etaMinutes: Int? = null, val distanceRemainingKm: Double? = null, val routePolyline: String? = null)
enum class UtilityWidgetType { CLOCK, RIDE_STATUS, QR_OFFER, SAFETY, CITY_INFO, WEATHER, SPONSORED_OFFER }
