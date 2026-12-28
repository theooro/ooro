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
    BoxWithConstraints(modifier.background(Color(0xFF10171D)).padding(8.dp).testTag("widget-${card.type}"), contentAlignment = Alignment.Center) {
        val fontScale = LocalDensity.current.fontScale
        val unit = (minOf(maxWidth.value, maxHeight.value) / 16f / fontScale).coerceIn(8f, 40f)
        val qrDp = minOf(maxWidth.value * 0.8f, maxHeight.value * 0.55f).dp
        val qrPixels = with(LocalDensity.current) { qrDp.roundToPx() }
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
            if (card.type == WidgetType.CLOCK && now != null) {
                val local = now.atZone(runCatching { ZoneId.of(timezone) }.getOrDefault(ZoneId.of("Asia/Kolkata")))
                Line(DateTimeFormatter.ofPattern("h:mm a", Locale.ENGLISH).format(local), unit * 2.4f, Color.White, true)
                Line(DateTimeFormatter.ofPattern("EEE, d MMM", Locale.ENGLISH).format(local), unit * 1.1f, Color(0xFFB7C2CC))
            } else {
                Line(heading.getValue(card.type), unit * 0.8f, Color(0xFFF2C40F), true)
                Line(card.title, unit * 1.5f, Color.White, true)
                card.lines.forEach { Line(it, unit, Color(0xFFD5DCE2)) }
                val qr = remember(card.qrUrl, qrPixels) { card.qrUrl?.takeIf { qrPixels >= 120 }?.let { qrBitmap(it, qrPixels) } }
                qr?.let { Image(it.asImageBitmap(), contentDescription = "Scan with your phone", Modifier.size(qrDp)) }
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
