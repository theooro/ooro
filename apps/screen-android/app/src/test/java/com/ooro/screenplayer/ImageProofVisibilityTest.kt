package com.ooro.screenplayer

import androidx.activity.compose.setContent
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.ooro.screenplayer.player.ImageProofEffect
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** An image nobody can see is not being played: it must not count towards a billable play. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ImageProofVisibilityTest {
    @get:Rule val compose = createEmptyComposeRule()

    private val events = mutableListOf<String>()
    private val owner = object : LifecycleOwner {
        val registry = LifecycleRegistry.createUnsafe(this)
        override val lifecycle: Lifecycle get() = registry
    }

    private fun show(initial: Lifecycle.State, check: () -> Unit) {
        owner.registry.currentState = initial
        compose.mainClock.autoAdvance = false
        val activity = Robolectric.buildActivity(androidx.activity.ComponentActivity::class.java).setup()
        compose.runOnUiThread {
            activity.get().setContent {
                CompositionLocalProvider(LocalLifecycleOwner provides owner) {
                    ImageProofEffect(
                        itemId = "item", playbackKey = 0, restartKey = Unit, durationMs = 10_000,
                        awaitRenderable = { true },
                        onStarted = { events += "started" },
                        onFinished = { _, success, reason -> events += "finished success=$success reason=$reason" },
                    )
                }
            }
        }
        step(100)
        check()
        activity.pause().stop().destroy()
    }

    private fun step(ms: Long) { compose.mainClock.advanceTimeBy(ms); compose.waitForIdle() }
    private fun move(state: Lifecycle.State) { compose.runOnUiThread { owner.registry.currentState = state }; step(100) }

    @Test fun coveringThePlayerInterruptsThePlayAndTimeSpentCoveredNeverCounts() = show(Lifecycle.State.RESUMED) {
        step(3_000)
        move(Lifecycle.State.STARTED)
        step(30_000)
        assertEquals(listOf("started", "finished success=false reason=INTERRUPTED"), events)

        move(Lifecycle.State.RESUMED)
        step(9_000)
        assertEquals("a new showing starts again from nothing", "started", events.last())
        step(2_000)
        assertEquals("finished success=true reason=null", events.last())
    }

    @Test fun anImageLoadedWhileCoveredStartsNothing() = show(Lifecycle.State.STARTED) {
        step(30_000)
        assertEquals(emptyList<String>(), events)
    }
}
