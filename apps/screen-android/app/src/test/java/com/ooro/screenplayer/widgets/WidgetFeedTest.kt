package com.ooro.screenplayer.widgets

import java.time.Instant
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WidgetFeedTest {
    private val now = Instant.parse("2026-12-28T10:00:00Z") // 15:30 in Asia/Kolkata
    private fun card(type: String, extra: String = "") =
        """{"id":"$type","type":"$type","title":"T","lines":["a"],"updatedAt":"2026-12-28T09:55:00Z","validUntil":"2026-12-28T10:05:00Z"$extra}"""
    private fun visible(vararg cards: String, at: Instant? = now) = visibleWidgets(parseWidgets("[${cards.joinToString(",")}]"), at, "Asia/Kolkata").map { it.id }

    @Test fun everyCataloguedTypeIsAcceptedAndUnknownOnesAreIgnored() {
        val types = listOf("CLOCK", "WEATHER", "NEARBY", "REWARDS", "POLL", "CRICKET", "MUSIC", "DRIVER_INFO", "ANNOUNCEMENT", "LOST_ITEM", "SUPPORT", "BRIGHTNESS")
        assertEquals(types, visible(*types.map { card(it) }.toTypedArray()))
        assertEquals(emptyList<String>(), visible(card("HOROSCOPE")))
    }

    @Test fun staleOrUndatedDataIsNeverShown() {
        assertEquals(emptyList<String>(), visible(card("CRICKET"), at = Instant.parse("2026-12-28T10:05:00Z")))
        assertEquals(emptyList<String>(), visible("""{"id":"w","type":"WEATHER","title":"31°","lines":[]}"""))
        assertEquals("future data is a clock or feed fault", emptyList<String>(), visible(card("WEATHER"), at = Instant.parse("2026-12-28T09:00:00Z")))
    }

    @Test fun withoutTrustedTimeNothingTimedIsShown() {
        assertEquals(emptyList<String>(), visible(card("WEATHER"), """{"id":"c","type":"CLOCK"}""", at = null))
        assertEquals(listOf("c"), visible("""{"id":"c","type":"CLOCK"}"""))
    }

    @Test fun aDailyWindowLimitsVisibilityInTheScreensTimezone() {
        assertEquals(listOf("MUSIC"), visible(card("MUSIC", ""","showFrom":"15:00","showUntil":"16:00"""")))
        assertEquals(emptyList<String>(), visible(card("MUSIC", ""","showFrom":"16:00","showUntil":"17:00"""")))
        assertEquals("windows may cross midnight", listOf("MUSIC"), visible(card("MUSIC", ""","showFrom":"22:00","showUntil":"16:00"""")))
    }

    @Test fun aWindowWithOneEndStillApplies() {
        assertEquals(emptyList<String>(), visible(card("MUSIC", ""","showUntil":"15:00"""")))
        assertEquals(emptyList<String>(), visible(card("MUSIC", ""","showFrom":"16:00"""")))
        assertEquals(listOf("MUSIC"), visible(card("MUSIC", ""","showFrom":"15:00"""")))
    }

    @Test fun anUnauthorizedCacheShowsNoServerText() {
        assertEquals(emptyList<String>(), visible("""{"id":"a","type":"ANNOUNCEMENT","title":"Old notice"}""", at = null))
    }

    @Test fun onlySecureLinksBecomeQrCodesAndTextIsBounded() {
        val parsed = parseWidgets("[" + card("SUPPORT", ""","qrUrl":"http://example.test/x"""") + "," + card("LOST_ITEM", ""","qrUrl":"https://example.test/x"""") + "]")
        assertNull(parsed[0].qrUrl)
        assertEquals("https://example.test/x", parsed[1].qrUrl)
        val long = parseWidgets("""[{"id":"a","type":"ANNOUNCEMENT","title":"${"x".repeat(200)}","lines":["1","2","3","4","5","6"]}]""").single()
        assertEquals(60, long.title.length)
        assertEquals(4, long.lines.size)
    }

    @Test fun aBrokenFeedShowsNothingAndOneBadCardDoesNotHideTheRest() {
        assertTrue(parseWidgets("not json").isEmpty())
        assertTrue(parseWidgets(null).isEmpty())
        assertEquals(listOf("CLOCK"), visible("42", """{"id":"CLOCK","type":"CLOCK"}"""))
    }

    @Test fun theSideSlotAlternatesBetweenTheMapAndEachCard() {
        val cards = parseWidgets("[" + card("WEATHER") + "," + card("CRICKET") + "]")
        assertNull("the map first", widgetAt(cards, elapsedSeconds = 0))
        assertEquals("WEATHER", widgetAt(cards, 15)?.id)
        assertEquals("CRICKET", widgetAt(cards, 30)?.id)
        assertNull(widgetAt(cards, 45))
        assertNull(widgetAt(emptyList(), 15))
    }
}
