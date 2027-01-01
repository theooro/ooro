package com.ooro.screenplayer.model

import java.time.ZoneId
import java.time.Instant
import java.time.DayOfWeek
import java.time.LocalTime
import java.net.URI
import java.util.UUID

enum class PlayerStatus { UNPAIRED, SYNCING, READY, PLAYING, OFFLINE, DEGRADED, ERROR }
enum class CreativeType { IMAGE, VIDEO }
enum class FitMode { FIT, FILL, CENTER_CROP }
enum class DisplayLayout { FULLSCREEN_AD, FOUR_ZONE, AD_NAV_OFFER, SPLIT_50_25_25, THREE_ZONE_AD_SPONSOR_QR_V1, FULLSCREEN_SERVICE, SPECIAL_CAMPAIGN }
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
    /** Explicit manifest flag; false must suppress QR even when a CTA URL exists. */
    val qrEnabled: Boolean? = null,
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
    /** Explicit server-issued tracking destination; CTA destinations are never QR authorization. */
    val authorizedQrUrl: String? get() = qrUrl.takeIf { qrEnabled == true }?.let(::normalizedConsumerTrackingUrl)
    val validQrUrl: String? get() = authorizedQrUrl
    /** The API only issues canonical public tracking URLs. Never turn a CTA link into a QR implicitly. */
    val consumerQrUrl: String? get() = authorizedQrUrl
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

private fun normalizedConsumerTrackingUrl(value: String?): String? {
    val normalized = normalizedWebUrl(value) ?: return null
    return runCatching { URI(normalized) }.getOrNull()?.takeIf { uri ->
        uri.scheme.equals("https", ignoreCase = true) &&
            uri.host.equals("theooro.com", ignoreCase = true) &&
            uri.port == -1 && uri.path.matches(Regex("/go/[A-Za-z0-9_-]{32}"))
    }?.toString()
}

data class DeviceCredentials(val deviceId: String, val screenId: String, val workspaceId: String, val token: String, val name: String)
data class PairRequest(val pairingCode: String, val deviceId: String, val manufacturer: String, val model: String, val androidVersion: String, val appVersion: String)
data class PairResponse(val credentials: DeviceCredentials)
data class DeliveryQuota(val id: String, val revision: Int, val remainingPlays: Int?, val unlimited: Boolean)
data class ManifestItem(val id: String, val campaignId: String, val creativeId: String, val type: CreativeType, val url: String, val checksum: String?, val durationSeconds: Int, val priority: Int, val startAt: Instant?, val endAt: Instant?, val daysOfWeek: Set<DayOfWeek>, val startTime: LocalTime?, val endTime: LocalTime?, val assetId: String? = null, val fitMode: FitMode = FitMode.FIT, val offer: OfferMetadata = OfferMetadata(), val playsPerLoop: Int = 1, val exclusive: Boolean = false, val sequence: Int = 0, val intervalSeconds: Double = 0.0, val scheduleId: String? = null, val deliveryQuota: DeliveryQuota? = null, val deliverySlot: String? = null) {
    @Suppress("UNUSED_PARAMETER")
    fun isActive(now: Instant, zone: ZoneId): Boolean = isCampaignDateEligibleAt(now) && hasAuthorizedDeliveryQuota
    fun contentCacheName(): String? = checksum?.takeIf { it.matches(Regex("[0-9a-fA-F]{64}")) }?.lowercase()?.let { "sha256-$it" }
    val qrEnabled: Boolean get() = offer.qrEnabled == true && offer.consumerQrUrl != null
    /** Server-issued UTC half-open window for inclusive campaign calendar dates. */
    fun isCampaignDateEligibleAt(now: Instant): Boolean = startAt != null && endAt != null && !now.isBefore(startAt) && now.isBefore(endAt)
    /** Legacy day/hour fields are parsed for compatibility and never control delivery. */
    val hasAuthorizedDeliveryQuota: Boolean get() = deliveryQuota?.let { it.unlimited || (it.remainingPlays ?: 0) > 0 } == true
}
data class LayoutConfig(val primaryWidthPercent: Int = 67, val adHeightPercent: Int = 89, val qrHeightPercent: Int = 32, val newsScrollSpeed: Int = 42, val sponsoredHeightPercent: Int = 25, val minWidthPx: Int = 0, val minHeightPx: Int = 0, val layoutVersion: Int = 1) {
    val safePrimaryWidth: Int get() = primaryWidthPercent.coerceIn(55, 80)
    val safeAdHeight: Int get() = adHeightPercent.coerceIn(88, 92)
    val safeQrHeight: Int get() = qrHeightPercent.coerceIn(30, 35)
    val safeNewsScrollSpeed: Int get() = newsScrollSpeed.coerceIn(10, 120)
}
data class NewsAnnouncement(val id: String, val text: String, val priority: Int = 0)
data class NewsConfig(val scrollSpeed: Int = 42, val announcements: List<NewsAnnouncement> = emptyList())
data class SponsorCreativeReference(val campaignId: String, val creativeId: String, val assetId: String)
data class V3SponsorSlotContract(val contractVersion: Int, val slotId: String, val creative: SponsorCreativeReference?)
const val V3_SPONSOR_PLAYBACK_LANE = "V3_SPONSOR"
data class V3SponsorPresentation(val item: ManifestItem, val proofLane: String = V3_SPONSOR_PLAYBACK_LANE)
data class DeviceManifest(val version: Long, val screenId: String, val timezone: String, val items: List<ManifestItem>, val validUntil: Instant?, val layout: DisplayLayout = DisplayLayout.FULLSCREEN_AD, val layoutConfig: LayoutConfig = LayoutConfig(), val news: NewsConfig = NewsConfig(), val layoutContractVersion: Int = 1, val sponsoredItem: ManifestItem? = null, val layoutStudioContract: String? = null, val generatedAt: Instant? = null, val deliveryReasons: List<String> = emptyList(), val authenticatedServerTime: Instant? = null, val rawAuthenticatedServerTime: String? = null, val requestId: String? = null, val serverInstanceId: String? = null, val manifestHttpStatus: Int? = null, val clientRequestId: String? = null, val manifestContentType: String? = null, val layoutVersion: Int = if (layoutContractVersion >= 3) 3 else 1, val sponsorSlot: V3SponsorSlotContract? = null, val radiusPolicy: Int? = null, val layoutDelivery: String? = null, val technicianAccess: String? = null, val widgets: String? = null) {
    /** A missing or expired server lease removes every sponsored reference. */
    fun offlineAuthorizedAt(now: Instant = Instant.now()): Boolean = validUntil?.isAfter(now) == true
    fun offlineLayoutFallback(): DeviceManifest = copy(items = emptyList(), sponsoredItem = null, sponsorSlot = sponsorSlot?.copy(creative = null), validUntil = null)
    /** An expired server lease cannot authorize cached delivery. */
    @Suppress("UNUSED_PARAMETER")
    fun offlinePresentationAt(now: Instant = Instant.now()): DeviceManifest = if (offlineAuthorizedAt(now)) this else offlineLayoutFallback()
    fun v3SponsorReferencedItem(): ManifestItem? {
        if (layoutVersion != 3) return null
        val reference = sponsorSlot?.takeIf { it.contractVersion == 1 && it.slotId == "V3_SPONSOR" }?.creative ?: return null
        return items.firstOrNull { it.campaignId == reference.campaignId && it.creativeId == reference.creativeId && it.assetId == reference.assetId }
    }
    fun v3SponsorItem(now: Instant = Instant.now()): ManifestItem? {
        if (layoutVersion != 3 || !offlineAuthorizedAt(now)) return null
        val item = v3SponsorReferencedItem() ?: return null
        val zone = runCatching { ZoneId.of(timezone) }.getOrNull() ?: return null
        return item.takeIf { it.url.startsWith("https://") && it.checksum?.matches(Regex("[0-9a-fA-F]{64}")) == true && it.hasAuthorizedDeliveryQuota && it.isActive(now, zone) }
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
        return screenId == expectedScreenId && offlineAuthorizedAt(now) && items.all { it.hasAuthorizedDeliveryQuota } && verifiedAssetCount == required
    }
}
data class ProofOfPlay(val eventId: String = UUID.randomUUID().toString(), val screenId: String, val deviceId: String, val campaignId: String, val creativeId: String, val scheduleItemId: String, val startedAt: Instant, val endedAt: Instant, val expectedDurationMs: Long = 0, val actualPlayedMs: Long = 0, val success: Boolean = true, val failureReason: String? = null, val appVersion: String, val assetId: String? = null, val slot: String = "MAIN", val deliveryGrantId: String? = null, val deliveryQuotaRevision: Int? = null, val timingVerified: Boolean = true, val manifestVersion: Long? = null)

data class PlaybackSession(val eventId: String, val itemId: String, val campaignId: String, val creativeId: String, val assetId: String?, val startedAt: Instant, val expectedDurationMs: Long, val deliveryGrantId: String? = null, val deliveryQuotaRevision: Int? = null, val timingVerified: Boolean = true, val slotId: String = "PRIMARY", val manifestVersion: Long? = null)
fun proofForPlayback(session: PlaybackSession, screenId: String, deviceId: String, endedAt: Instant, actualPlayedMs: Long, success: Boolean, failureReason: String?, appVersion: String) = ProofOfPlay(
    eventId = session.eventId,
    manifestVersion = session.manifestVersion,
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
    deliveryGrantId = session.deliveryGrantId,
    deliveryQuotaRevision = session.deliveryQuotaRevision,
    timingVerified = session.timingVerified,
    slot = if (session.slotId == V3_SPONSOR_PLAYBACK_LANE) V3_SPONSOR_PLAYBACK_LANE else "MAIN",
)
data class HeartbeatTelemetry(val location: com.ooro.screenplayer.location.LocationSnapshot? = null, val campaignId: String? = null, val creativeId: String? = null, val assetId: String? = null, val playbackState: String? = null, val playbackStartedAt: Instant? = null, val playbackPositionMs: Long? = null, val expectedDurationMs: Long? = null, val networkType: String? = null, val networkConnected: Boolean? = null, val storageFree: Long? = null, val storageTotal: Long? = null, val supportedCommands: List<String>? = null)
data class NavigationState(val active: Boolean = false, val destinationName: String? = null, val destinationLatitude: Double? = null, val destinationLongitude: Double? = null, val currentLatitude: Double? = null, val currentLongitude: Double? = null, val etaSeconds: Long? = null, val remainingDistanceMeters: Double? = null, val nextInstruction: String? = null, val nextManeuver: String? = null, val distanceToNextManeuverMeters: Double? = null, val routePolyline: String? = null, val updatedAt: Instant? = null)
data class RideNavigationState(val currentLatitude: Double? = null, val currentLongitude: Double? = null, val destinationName: String? = null, val etaMinutes: Int? = null, val distanceRemainingKm: Double? = null, val routePolyline: String? = null)
enum class UtilityWidgetType { CLOCK, RIDE_STATUS, QR_OFFER, SAFETY, CITY_INFO, WEATHER, SPONSORED_OFFER }
