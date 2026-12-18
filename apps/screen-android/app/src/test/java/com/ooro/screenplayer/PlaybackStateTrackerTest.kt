package com.ooro.screenplayer

import com.ooro.screenplayer.model.PlaybackSession
import com.ooro.screenplayer.player.PlaybackStateTracker
import org.junit.Assert.*
import org.junit.Test
import java.time.Instant

class PlaybackStateTrackerTest {
    private fun session(item: String) = PlaybackSession("event-$item", item, "campaign-$item", "creative-$item", "asset-$item", Instant.EPOCH, 10_000)

    @Test fun recompositionCannotDuplicateStartOrCompletion() {
        val tracker = PlaybackStateTracker()
        assertTrue(tracker.start(session("a")))
        assertFalse(tracker.start(session("a")))
        assertEquals("event-a", tracker.finish("a")?.eventId)
        assertNull(tracker.finish("a"))
    }

    @Test fun staleCompletionCannotFinishTheNextCreative() {
        val tracker = PlaybackStateTracker()
        assertTrue(tracker.start(session("a")))
        assertNull(tracker.finish("b"))
        assertEquals("a", tracker.current?.itemId)
    }

    @Test fun primaryAndSponsorPlaybackProofSessionsRemainDistinct() {
        val tracker = PlaybackStateTracker()
        assertTrue(tracker.start(session("primary")))
        assertTrue(tracker.start(session("sponsor").copy(slotId = "V3_SPONSOR")))
        assertEquals("primary", tracker.current?.itemId)
        assertEquals("event-sponsor", tracker.finish("sponsor", "V3_SPONSOR")?.eventId)
        assertEquals("primary", tracker.current?.itemId)
        assertEquals("event-primary", tracker.finish("primary")?.eventId)
    }
}
