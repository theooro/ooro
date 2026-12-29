package com.ooro.screenplayer

import android.graphics.Bitmap
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ActivityScenario
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.UiDevice
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.MultiFormatReader
import com.google.zxing.RGBLuminanceSource
import com.google.zxing.common.HybridBinarizer
import com.ooro.screenplayer.model.*
import com.ooro.screenplayer.player.BrandedQrOfferCard
import com.ooro.screenplayer.widgets.WidgetCardView
import com.ooro.screenplayer.widgets.parseWidgets
import java.io.File
import java.time.Instant
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test

/** QR codes must be readable in every pane, decided by pane pixels and never by panel inches. */
class QrPaneResolutionTest {
    @get:Rule val compose = createEmptyComposeRule()

    private data class Screen(val width: Int, val height: Int, val dpi: Int)
    private data class Pane(val name: String, val widthPercent: Int, val heightPercent: Int, val widgetToo: Boolean = true)
    private val screens = listOf(Screen(1280, 720, 213), Screen(1920, 1080, 240), Screen(1920, 1080, 160), Screen(1024, 600, 160),
        Screen(1280, 800, 160), Screen(1024, 768, 160), Screen(800, 480, 160))
    private val panes = listOf(Pane("sidebar80", 20, 50), Pane("four-zone-legacy", 33, 32), Pane("split", 25, 100), Pane("three-zone", 35, 70, widgetToo = false))
    private val url = "https://theooro.com/go/0123456789abcdefghijklmnopqrstuv"

    @Test fun everyPaneEitherShowsADecodableQrOrNone() {
        assumeTrue("needs a disposable emulator", android.os.Build.HARDWARE in setOf("ranchu", "goldfish"))
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        device.executeShellCommand("wm size 2560x1440")
        device.executeShellCommand("wm density 160")
        android.os.SystemClock.sleep(1_500)
        val failures = mutableListOf<String>()
        try {
            ActivityScenario.launch(RenderTestActivity::class.java).use { scenario ->
                var case by mutableStateOf<Triple<Screen, Pane, Boolean>?>(null)
                scenario.onActivity { activity ->
                    activity.setContent {
                        case?.let { (screen, pane, widget) ->
                            val scale = screen.dpi / 160f
                            CompositionLocalProvider(LocalDensity provides Density(scale)) {
                                Box(Modifier.fillMaxSize().wrapContentSize(Alignment.TopStart, unbounded = true)) {
                                    val size = Modifier.requiredSize((screen.width * pane.widthPercent / 100 / scale).dp, (screen.height * pane.heightPercent / 100 / scale).dp)
                                    Box(size.testTag("pane")) {
                                        if (widget) WidgetCardView(card(), Instant.parse("2026-12-28T10:00:00Z"), "Asia/Kolkata", Modifier.fillMaxSize())
                                        else BrandedQrOfferCard(offer(), Modifier.fillMaxSize())
                                    }
                                }
                            }
                        }
                    }
                }
                for (screen in screens) for (pane in panes) for (widget in listOfNotNull(false, true.takeIf { pane.widgetToo })) {
                    scenario.onActivity { case = Triple(screen, pane, widget) }
                    compose.waitForIdle()
                    val shortSide = minOf(screen.width * pane.widthPercent / 100, screen.height * pane.heightPercent / 100)
                    val expected = shortSide >= 180
                    var decoded: String? = null
                    // The offer card renders its code off the main thread.
                    for (attempt in 0 until if (expected) 20 else 3) {
                        android.os.SystemClock.sleep(150)
                        compose.waitForIdle()
                        val image = compose.onNodeWithTag("pane").captureToImage().asAndroidBitmap()
                        decoded = decode(image)
                        if (decoded != null) break
                    }
                    val label = "${if (widget) "widget" else "offer"} ${pane.name} on ${screen.width}x${screen.height}@${screen.dpi} (short side $shortSide)"
                    if (expected && decoded != url) { failures += "no readable QR: $label"; save(label) }
                    val drawn = compose.onAllNodes(hasTestTag("offer-qr") or hasTestTag("widget-qr"), useUnmergedTree = true).fetchSemanticsNodes()
                    drawn.map { minOf(it.size.width, it.size.height) }.filter { it < 158 }.forEach { failures += "QR squeezed to ${it}px: $label" }
                    if (expected && drawn.isEmpty()) failures += "no tagged QR node: $label"
                    if (!expected && decoded != null) failures += "QR in a pane too small for one: $label"
                }
            }
        } finally {
            device.executeShellCommand("wm size reset")
            device.executeShellCommand("wm density reset")
            android.os.SystemClock.sleep(1_000)
        }
        assertTrue(failures.joinToString("\n"), failures.isEmpty())
    }

    private fun save(label: String) {
        val directory = File(InstrumentationRegistry.getInstrumentation().targetContext.getExternalFilesDir(null), "qr-failures").apply { mkdirs() }
        File(directory, "${label.replace(Regex("[^A-Za-z0-9]+"), "-")}.png").outputStream().use {
            compose.onNodeWithTag("pane").captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it)
        }
    }

    private fun decode(source: Bitmap): String? {
        val bitmap = source.copy(Bitmap.Config.ARGB_8888, false)
        val pixels = IntArray(bitmap.width * bitmap.height)
        bitmap.getPixels(pixels, 0, bitmap.width, 0, 0, bitmap.width, bitmap.height)
        return runCatching {
            MultiFormatReader().decode(BinaryBitmap(HybridBinarizer(RGBLuminanceSource(bitmap.width, bitmap.height, pixels))), mapOf(DecodeHintType.TRY_HARDER to true)).text
        }.getOrNull()
    }

    private fun card() = parseWidgets("""[{"id":"a","type":"LOST_ITEM","title":"Left something behind?","lines":["Scan to tell us","We will contact the driver"],"sponsorLabel":"Example","qrUrl":"$url"}]""").single()

    private fun offer() = ManifestItem("offer", "campaign", "creative", CreativeType.IMAGE, "", null, 10, 0, null, null, emptySet(), null, null,
        offer = OfferMetadata(brandName = "Example Cafe", offerTitle = "Free coffee with breakfast", offerValue = "20% OFF", qrUrl = url, qrEnabled = true))
}
