package com.ooro.screenplayer.widgets

import java.time.Instant
import java.time.LocalTime
import java.time.ZoneId
import org.json.JSONArray
import org.json.JSONObject

/**
 * Passenger widgets are drawn only from what the server publishes in the manifest's `widgets` array.
 * The player never invents data: stale, undated or untrusted-time content is not shown.
 */
enum class WidgetType { CLOCK, WEATHER, NEARBY, REWARDS, POLL, CRICKET, MUSIC, DRIVER_INFO, ANNOUNCEMENT, LOST_ITEM, SUPPORT, BRIGHTNESS }

data class WidgetCard(
    val id: String, val type: WidgetType, val title: String, val lines: List<String>, val qrUrl: String?, val sponsorLabel: String?,
    val updatedAt: Instant?, val validUntil: Instant?, val showFrom: LocalTime?, val showUntil: LocalTime?,
)

/** Provider data must carry its own freshness; a clock or an authored announcement need not. */
private val datedTypes = setOf(WidgetType.WEATHER, WidgetType.NEARBY, WidgetType.REWARDS, WidgetType.POLL, WidgetType.CRICKET,
    WidgetType.MUSIC, WidgetType.DRIVER_INFO, WidgetType.LOST_ITEM, WidgetType.SUPPORT, WidgetType.BRIGHTNESS)
private const val MAX_CARDS = 12
private const val MAX_LINES = 4
private const val SLOT_SECONDS = 15L

fun parseWidgets(raw: String?): List<WidgetCard> {
    val array = runCatching { JSONArray(raw ?: return emptyList()) }.getOrNull() ?: return emptyList()
    return (0 until array.length()).mapNotNull { runCatching { parseCard(array.getJSONObject(it)) }.getOrNull() }.take(MAX_CARDS)
}

private fun JSONObject.text(name: String, limit: Int) = if (isNull(name)) null else optString(name).trim().take(limit).takeIf { it.isNotEmpty() }
private fun JSONObject.instant(name: String) = text(name, 40)?.let(Instant::parse)
private fun JSONObject.time(name: String) = text(name, 5)?.let(LocalTime::parse)

private fun parseCard(json: JSONObject): WidgetCard {
    val type = WidgetType.valueOf(json.getString("type"))
    val lines = json.optJSONArray("lines") ?: JSONArray()
    return WidgetCard(
        id = json.getString("id"), type = type, title = json.text("title", 60).orEmpty(),
        lines = (0 until minOf(lines.length(), MAX_LINES)).map { lines.getString(it).take(90) },
        qrUrl = json.text("qrUrl", 512)?.takeIf { it.startsWith("https://") },
        sponsorLabel = json.text("sponsorLabel", 40),
        updatedAt = json.instant("updatedAt"), validUntil = json.instant("validUntil"),
        showFrom = json.time("showFrom"), showUntil = json.time("showUntil"),
    )
}

/** `trustedNow` is authenticated server time, or null when it cannot be established. */
fun visibleWidgets(cards: List<WidgetCard>, trustedNow: Instant?, timezone: String): List<WidgetCard> {
    // Without trusted time the cache is unauthorised: fall back to the neutral slot.
    if (trustedNow == null) return emptyList()
    val local = trustedNow.atZone(runCatching { ZoneId.of(timezone) }.getOrDefault(ZoneId.of("Asia/Kolkata"))).toLocalTime()
    return cards.filter { card ->
        val fresh = if (card.type in datedTypes) card.updatedAt != null && card.validUntil != null && !card.updatedAt.isAfter(trustedNow.plusSeconds(300)) else true
        val unexpired = card.validUntil?.isAfter(trustedNow) ?: true
        fresh && unexpired && withinDailyWindow(local, card.showFrom, card.showUntil)
    }
}

private fun withinDailyWindow(now: LocalTime, from: LocalTime?, until: LocalTime?): Boolean = when {
    from == null -> until == null || now < until
    until == null -> now >= from
    from <= until -> now >= from && now < until
    else -> now >= from || now < until
}

/** Null means the slot's own content (the map); otherwise one card at a time. */
fun widgetAt(cards: List<WidgetCard>, elapsedSeconds: Long): WidgetCard? =
    if (cards.isEmpty()) null else ((elapsedSeconds / SLOT_SECONDS) % (cards.size + 1)).toInt().let { if (it == 0) null else cards[it - 1] }
