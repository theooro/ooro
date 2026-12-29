package com.ooro.screenplayer

import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import com.ooro.screenplayer.player.ImageProofEffect
import com.ooro.screenplayer.player.SponsorProofEffect
import android.app.Instrumentation
import java.time.Duration
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import android.os.Looper

/**
 * Turning the screen off pauses and stops the Activity together, and Compose stops recomposing at
 * stop. No Compose test rule here: its own recomposer keeps running and would hide exactly that.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class)
class ScreenOffProofTest {
    private val controller = Robolectric.buildActivity(ComponentActivity::class.java).setup()
    private fun idle() = shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(1))

    /** The timers run on real time, so durations here are short and really waited for. */
    private fun waitOutTheShowing() { Thread.sleep(2_500); idle() }

    /** Both steps in one main-thread turn, as screen-off delivers them: no frame in between. */
    private fun screenOff() = Instrumentation().run { callActivityOnPause(controller.get()); callActivityOnStop(controller.get()) }

    @Test fun anImageCoveredByScreenOffIsInterruptedNotCompleted() {
        val results = mutableListOf<Boolean>()
        controller.get().setContent {
            ImageProofEffect("i", 0, Unit, 1_500, { true }, {}) { _, success, _ -> results += success }
        }
        idle()
        screenOff()
        waitOutTheShowing()
        assertEquals(listOf(false), results)
    }

    @Test fun aSponsorImageCoveredByScreenOffRecordsNothing() {
        var completed = 0
        controller.get().setContent { SponsorProofEffect("s", true, 1_500) { completed++ } }
        idle()
        screenOff()
        waitOutTheShowing()
        assertEquals(0, completed)
    }

    @Test fun aSponsorImageLeftInFrontIsRecordedOnce() {
        var completed = 0
        controller.get().setContent { SponsorProofEffect("s", true, 1_500) { completed++ } }
        idle()
        waitOutTheShowing()
        assertEquals(1, completed)
    }
}
