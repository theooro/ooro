package com.ooro.screenplayer

import android.app.Instrumentation
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import com.ooro.screenplayer.player.ImageProofEffect
import com.ooro.screenplayer.player.sponsorShowing
import java.time.Duration
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class)
class IndependentScreenOffTest {
    @Test fun stoppingBeforeDeadlineClosesImageAndSuppressesSponsorSuccess() {
        val controller = Robolectric.buildActivity(ComponentActivity::class.java).setup()
        val image = mutableListOf<Pair<Boolean, String?>>()
        var sponsorCount = 0
        controller.get().setContent {
            ImageProofEffect("independent-image", 7, "same", 2000, { true }, {}) { _, success, reason -> image += success to reason }
            sponsorShowing("independent-sponsor", true, 2000, { "play" }, { _, _, success -> if (success) sponsorCount++ })
        }
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(400))
        Instrumentation().run { callActivityOnPause(controller.get()); callActivityOnStop(controller.get()) }
        Thread.sleep(2400)
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(400))
        assertEquals(listOf(false to "INTERRUPTED"), image)
        assertEquals(0, sponsorCount)
        controller.destroy()
    }
}
