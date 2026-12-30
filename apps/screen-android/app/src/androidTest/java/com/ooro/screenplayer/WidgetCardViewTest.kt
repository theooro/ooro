package com.ooro.screenplayer

import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.test.core.app.ActivityScenario
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.dp
import com.ooro.screenplayer.widgets.WidgetCardView
import com.ooro.screenplayer.widgets.parseWidgets
import java.time.Instant
import org.junit.Rule
import org.junit.Test

class WidgetCardViewTest {
    @get:Rule val compose = createEmptyComposeRule()
    private fun show(content: @Composable () -> Unit, check: () -> Unit) {
        ActivityScenario.launch(RenderTestActivity::class.java).use { scenario -> scenario.onActivity { it.setContent { content() } }; check() }
    }

    @Test fun aQrCardShowsItsTextAndAScannableCodeInASideSlot() {
        val card = parseWidgets("""[{"id":"a","type":"LOST_ITEM","title":"Tell us","lines":["Scan to report"],"qrUrl":"https://example.test/p/abc"}]""").single()
        show({ WidgetCardView(card, Instant.parse("2026-12-28T10:00:00Z"), "Asia/Kolkata", Modifier.size(256.dp, 360.dp)) }) {
        compose.onNodeWithText("LOST SOMETHING?").assertIsDisplayed()
        compose.onNodeWithText("Scan to report").assertIsDisplayed()
        compose.onNodeWithContentDescription("Scan with your phone").assertIsDisplayed()
        }
    }

    @Test fun theClockShowsLocalTimeAndDate() {
        val card = parseWidgets("""[{"id":"c","type":"CLOCK"}]""").single()
        show({ WidgetCardView(card, Instant.parse("2026-12-28T10:00:00Z"), "Asia/Kolkata", Modifier.size(200.dp, 200.dp)) }) {
        compose.onNodeWithText("3:30 PM").assertIsDisplayed()
        compose.onNodeWithText("Mon, 28 Dec").assertIsDisplayed()
        }
    }
}
