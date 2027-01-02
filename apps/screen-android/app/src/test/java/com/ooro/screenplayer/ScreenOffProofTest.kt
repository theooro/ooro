package com.ooro.screenplayer

import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.ooro.screenplayer.player.ImageProofEffect
import com.ooro.screenplayer.player.sponsorShowing
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class)
class ScreenOffProofTest {
    @get:Rule val compose = createEmptyComposeRule()
    private val owner = object : LifecycleOwner {
        val registry = LifecycleRegistry.createUnsafe(this)
        override val lifecycle: Lifecycle get() = registry
    }
    private val activity = Robolectric.buildActivity(ComponentActivity::class.java).setup()

    @After fun close() { activity.pause().stop().destroy() }

    private fun show(content: @androidx.compose.runtime.Composable () -> Unit) {
        compose.mainClock.autoAdvance = false
        owner.registry.currentState = Lifecycle.State.RESUMED
        compose.runOnUiThread {
            activity.get().setContent {
                CompositionLocalProvider(LocalLifecycleOwner provides owner) { content() }
            }
        }
        step(100)
    }

    private fun screenOff() {
        compose.runOnUiThread { owner.registry.currentState = Lifecycle.State.STARTED }
        step(100)
    }

    private fun step(ms: Long) {
        compose.mainClock.advanceTimeBy(ms)
        compose.waitForIdle()
    }

    @Test fun anImageCoveredByScreenOffIsInterruptedNotCompleted() {
        val results = mutableListOf<Boolean>()
        show { ImageProofEffect("i", 0, Unit, 1_500, { true }, {}) { _, success, _ -> results += success } }
        screenOff()
        step(2_000)
        assertEquals(listOf(false), results)
    }

    private val ended = mutableListOf<Pair<String, Boolean>>()
    private var starts = 0
    private var visible = false
    private fun showSponsor(start: () -> String?) = show { visible = sponsorShowing("s", true, 1_500, { starts++; start() }, { id, _, success -> ended += id to success }, retryMs = 1_000) }

    @Test fun aSponsorImageCoveredByScreenOffIsClosedAsIncomplete() {
        showSponsor { "play" }
        screenOff()
        step(2_000)
        assertEquals(listOf("play" to false), ended)
    }

    @Test fun aSponsorImageIsNotVisibleUntilItsPlayIsOnRecord() {
        var allowed = false
        showSponsor { if (allowed) "play" else null }
        step(2_500)
        assertEquals("refused, so never shown or ended", false to emptyList<Any>(), visible to ended)
        allowed = true
        step(1_100)
        assertEquals(true, visible)
        step(1_600)
        assertEquals(listOf("play" to true), ended)
        val asked = starts
        step(5_000)
        assertEquals("one showing, one play", asked, starts)
    }

    @Test fun aSponsorImageLeftInFrontIsRecordedOnce() {
        showSponsor { "play" }
        step(2_000)
        assertEquals(listOf("play" to true), ended)
    }
}
