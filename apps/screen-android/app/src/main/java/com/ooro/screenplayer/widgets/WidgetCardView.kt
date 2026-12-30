package com.ooro.screenplayer.widgets

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.ooro.screenplayer.player.MIN_QR_SYMBOL_PIXELS
import com.ooro.screenplayer.player.QrFirst
import com.ooro.screenplayer.player.QrLine
import com.ooro.screenplayer.player.qrFirstPlan
import com.ooro.screenplayer.qrBitmap
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

private val heading = mapOf(
    WidgetType.CLOCK to "", WidgetType.WEATHER to "WEATHER", WidgetType.NEARBY to "EXPLORE NEARBY", WidgetType.REWARDS to "REWARDS",
    WidgetType.POLL to "POLL", WidgetType.CRICKET to "CRICKET", WidgetType.MUSIC to "MUSIC", WidgetType.DRIVER_INFO to "YOUR DRIVER",
    WidgetType.ANNOUNCEMENT to "ANNOUNCEMENT", WidgetType.LOST_ITEM to "LOST SOMETHING?", WidgetType.SUPPORT to "PASSENGER SUPPORT", WidgetType.BRIGHTNESS to "TOO BRIGHT?",
)

/** One card, sized from the slot it is given so it reads the same on any panel. Non-touch. */
@Composable fun WidgetCardView(card: WidgetCard, now: Instant?, timezone: String, modifier: Modifier = Modifier) {
    BoxWithConstraints(modifier.testTag("widget-${card.type}"), contentAlignment = Alignment.Center) {
        val paneWidth = maxWidth
        val paneHeight = maxHeight
        // Room inside the full card's margin.
        val innerWidth = (paneWidth - 16.dp).coerceAtLeast(0.dp)
        val innerHeight = (paneHeight - 16.dp).coerceAtLeast(0.dp)
        val fontScale = LocalDensity.current.fontScale
        val unit = (minOf(innerWidth.value, innerHeight.value) / 16f / fontScale).coerceIn(8f, 40f)
        val qrDp = minOf(innerWidth.value * 0.8f, innerHeight.value * 0.55f).dp
        val density = LocalDensity.current
        val qrPixels = with(density) { qrDp.roundToPx() }
        if (card.qrUrl != null) {
            // Text in the full card needs the rest of the pane; below that, the code comes first.
            val textRoom = with(density) { (unit * (3.5f + card.lines.size * 1.3f + 1f)).sp.toDp() }
            if (qrPixels < MIN_QR_SYMBOL_PIXELS || innerHeight - qrDp < textRoom) {
                val copy = listOfNotNull(card.title.takeIf(String::isNotBlank)?.let { QrLine(it, 12f, 1, color = Color.White, weight = FontWeight.Bold) }) +
                    card.lines.mapIndexed { index, line -> QrLine(line, 10f, 2 + index, color = Color(0xFFD5DCE2)) } +
                    listOfNotNull(card.sponsorLabel?.let { QrLine("Sponsored · $it", 10f, 0, color = Color(0xFF9AA4AE), below = true, required = true) })
                // No readable code fits: draw nothing, and the slot keeps showing its own content.
                qrFirstPlan(paneWidth, paneHeight, density, copy)?.let { QrFirst(card.qrUrl, it, Color(0xFF10171D), "Scan with your phone", "widget-qr") }
                return@BoxWithConstraints
            }
        }
        Column(Modifier.fillMaxSize().background(Color(0xFF10171D)).padding(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterVertically), horizontalAlignment = Alignment.CenterHorizontally) {
            if (card.type == WidgetType.CLOCK && now != null) {
                val local = now.atZone(runCatching { ZoneId.of(timezone) }.getOrDefault(ZoneId.of("Asia/Kolkata")))
                Line(DateTimeFormatter.ofPattern("h:mm a", Locale.ENGLISH).format(local), unit * 2.4f, Color.White, true)
                Line(DateTimeFormatter.ofPattern("EEE, d MMM", Locale.ENGLISH).format(local), unit * 1.1f, Color(0xFFB7C2CC))
            } else {
                Line(heading.getValue(card.type), unit * 0.8f, Color(0xFFF2C40F), true)
                Line(card.title, unit * 1.5f, Color.White, true)
                card.lines.forEach { Line(it, unit, Color(0xFFD5DCE2)) }
                val qr = remember(card.qrUrl, qrPixels) { card.qrUrl?.takeIf { qrPixels >= MIN_QR_SYMBOL_PIXELS }?.let { qrBitmap(it, qrPixels) } }
                qr?.let { Image(it.asImageBitmap(), contentDescription = "Scan with your phone", Modifier.size(qrDp).testTag("widget-qr")) }
                card.sponsorLabel?.let { Line("Sponsored · $it", unit * 0.75f, Color(0xFF9AA4AE)) }
            }
        }
    }
}

@Composable private fun Line(text: String, size: Float, color: Color, bold: Boolean = false) {
    if (text.isBlank()) return
    Text(text, color = color, fontSize = size.sp, lineHeight = (size * 1.2f).sp, fontWeight = if (bold) FontWeight.Bold else FontWeight.Normal,
        textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis)
}
