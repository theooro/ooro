package com.ooro.screenplayer

import android.view.KeyEvent
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.ooro.screenplayer.model.CreativeType
import com.ooro.screenplayer.model.DeviceManifest
import com.ooro.screenplayer.model.ManifestItem
import com.ooro.screenplayer.model.NavigationState
import com.ooro.screenplayer.model.OfferMetadata
import com.ooro.screenplayer.player.ThreeZoneResolutionNotice
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Passengers see these screens. Rendering only: no pairing, requests, settings or proof writes. */
@RunWith(AndroidJUnit4::class)
class PassengerFallbackTest {
    @get:Rule val compose = createEmptyComposeRule()

    private fun show(content: @Composable () -> Unit, check: () -> Unit) {
        ActivityScenario.launch(RenderTestActivity::class.java).use { scenario ->
            scenario.onActivity { it.setContent { content() } }
            compose.waitForIdle()
            check()
        }
    }

    private fun visibleText(): List<String> = compose
        .onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.Text), useUnmergedTree = true)
        .fetchSemanticsNodes()
        .flatMap { node -> node.config.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text } }

    private val technical = Regex("campaign|manifest|trusted|configure|unavailable|split 50|reconnect|layout|preparing|paired|sync|verified|authori", RegexOption.IGNORE_CASE)
    private fun assertNoTechnicalText() = assertEquals(emptyList<String>(), visibleText().filter { technical.containsMatchIn(it) })

    @Test fun aScreenWithNothingToPlayShowsNeutralBranding() = show({
        Player(null, DeviceManifest(1, "screen", "Asia/Kolkata", emptyList(), null))
    }) {
        assertNoTechnicalText()
        compose.onNodeWithTag("ooro-neutral", useUnmergedTree = true).assertIsDisplayed()
    }

    @Test fun anUnconfiguredMapShowsNeutralBranding() = show({
        MapPanel(NavigationState(active = true), Modifier.fillMaxSize()) { _, _ -> }
    }) {
        assertNoTechnicalText()
        compose.onNodeWithTag("ooro-neutral", useUnmergedTree = true).assertIsDisplayed()
    }

    @Test fun aPanelTooSmallForAQrShowsNoInstruction() = show({
        OfferPanel(ManifestItem("item", "campaign", "creative", CreativeType.IMAGE, "", null, 8, 1, null, null, emptySet(), null, null,
            offer = OfferMetadata(brandName = "Brand", promotionalText = "Offer", qrUrl = "https://theooro.com/go/abcdefghijklmnopqrstuvwxyzABCDEF", qrEnabled = true)),
            Modifier.size(150.dp, 135.dp))
    }) { assertNoTechnicalText() }

    @Test fun anUnsupportedThreeZoneResolutionShowsNeutralBranding() = show({
        ThreeZoneResolutionNotice(854, 480, 1280, 720)
    }) {
        assertNoTechnicalText()
        compose.onNodeWithTag("ooro-neutral", useUnmergedTree = true).assertIsDisplayed()
    }

    @Test fun recoveryScreensStayNeutralUntilStaffAskForThem() {
        var revealed = false
        show({ StaffGate { revealed = true } }) {
            assertNoTechnicalText()
            compose.onNodeWithTag("ooro-neutral", useUnmergedTree = true).assertIsDisplayed()
            assertEquals(false, revealed)
            InstrumentationRegistry.getInstrumentation().sendKeyDownUpSync(KeyEvent.KEYCODE_DPAD_CENTER)
            compose.waitUntil(5_000) { revealed }
        }
    }
}
