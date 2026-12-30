package com.ooro.screenplayer

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.activity.compose.setContent
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.ooro.screenplayer.player.ImageProofEffect
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** An image that leaves the screen early must close its proof session as interrupted. */
@RunWith(AndroidJUnit4::class)
class ImageProofEffectTest {
    @get:Rule val compose = createEmptyComposeRule()

    private val events = mutableListOf<String>()

    private fun run(durationMs: Long, check: (setVisible: (Boolean) -> Unit) -> Unit) {
        var visible by mutableStateOf(true)
        ActivityScenario.launch(RenderTestActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                activity.setContent {
                    if (visible) ImageProofEffect(
                        itemId = "item", playbackKey = 0, restartKey = Unit, durationMs = durationMs,
                        awaitRenderable = { true },
                        onStarted = { events += "started" },
                        onFinished = { shownMs, success, reason ->
                            events += "finished success=$success reason=$reason full=${shownMs == durationMs}"
                        },
                    )
                }
            }
            compose.waitUntil(5_000) { events.isNotEmpty() }
            check { value -> scenario.onActivity { visible = value }; compose.waitForIdle() }
        }
    }

    @Test fun removalBeforeFullDurationReportsInterrupted() = run(durationMs = 60_000) { setVisible ->
        setVisible(false)
        assertEquals(listOf("started", "finished success=false reason=INTERRUPTED full=false"), events)
    }

    @Test fun fullDurationCompletesOnceAndRemovalAddsNothing() = run(durationMs = 200) { setVisible ->
        compose.waitUntil(5_000) { events.size == 2 }
        setVisible(false)
        assertEquals(listOf("started", "finished success=true reason=null full=true"), events)
    }
}
