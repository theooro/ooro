package com.ooro.screenplayer.player

import android.graphics.Bitmap
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.ooro.screenplayer.qrBitmap
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Smallest code, quiet zone included, that may be drawn. In screen pixels, so panel inches do not matter. */
internal const val MIN_QR_SYMBOL_PIXELS = 160

private val PADDING = 4.dp
private const val LINE = 1.35f

/** One line of copy around the code. Lower [priority] is kept first; a [required] line is never dropped. */
internal data class QrLine(val text: String, val sp: Float, val priority: Int, val tag: String? = null, val color: Color = Color.Unspecified,
    val weight: FontWeight = FontWeight.Medium, val below: Boolean = false, val required: Boolean = false)

internal data class QrFirstPlan(val qr: Dp, val lines: List<QrLine>)

/**
 * The arrangement for a pane too small for the full card: keep as much copy as leaves a readable code, then
 * give the code the rest. Returns null when no readable code fits beside the required lines.
 */
internal fun qrFirstPlan(width: Dp, height: Dp, density: Density, lines: List<QrLine>): QrFirstPlan? = with(density) {
    val minimum = MIN_QR_SYMBOL_PIXELS.toDp()
    val room = height - PADDING * 2
    if (width - PADDING * 2 < minimum) return null
    fun tall(line: QrLine) = (line.sp * LINE).sp.toDp()
    var used = 0.dp
    val kept = mutableSetOf<QrLine>()
    for (line in lines.sortedWith(compareByDescending<QrLine> { it.required }.thenBy { it.priority })) {
        if (room - used - tall(line) >= minimum) { kept += line; used += tall(line) }
        else if (line.required) return null
    }
    if (room - used < minimum) return null
    QrFirstPlan(minOf(width - PADDING * 2, room - used), lines.filter { it in kept })
}

@Composable internal fun QrFirst(
    url: String, plan: QrFirstPlan, background: Color, description: String, tag: String, modifier: Modifier = Modifier,
) {
    val pixels = with(LocalDensity.current) { plan.qr.roundToPx() }
    val code by produceState<Bitmap?>(null, url, pixels) { value = withContext(Dispatchers.IO) { qrBitmap(url, pixels) } }
    Column(modifier.fillMaxSize().background(background).padding(PADDING), Arrangement.Center, Alignment.CenterHorizontally) {
        plan.lines.filterNot { it.below }.forEach { QrText(it) }
        code?.let {
            Image(it.asImageBitmap(), description, Modifier.size(plan.qr).testTag(tag), contentScale = ContentScale.Fit, filterQuality = FilterQuality.None)
        } ?: Spacer(Modifier.size(plan.qr))
        plan.lines.filter { it.below }.forEach { QrText(it) }
    }
}

@Composable private fun QrText(line: QrLine) =
    Text(line.text, color = line.color, fontSize = line.sp.sp, lineHeight = (line.sp * LINE).sp, fontWeight = line.weight, maxLines = 1,
        overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center, modifier = line.tag?.let { Modifier.testTag(it) } ?: Modifier)
