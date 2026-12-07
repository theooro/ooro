package com.ooro.screenplayer

import com.ooro.screenplayer.model.CreativeType
import com.ooro.screenplayer.model.ManifestItem
import com.ooro.screenplayer.player.CreativeHandoffController
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CreativeHandoffControllerTest {
    private fun item(id: String, type: CreativeType) = ManifestItem(
        id = id, campaignId = "campaign", creativeId = "creative-$id", type = type,
        url = "https://assets.invalid/$id", checksum = "checksum-$id", durationSeconds = 10,
        priority = 0, startAt = null, endAt = null, daysOfWeek = emptySet(), startTime = null, endTime = null,
    )

    @Test fun imageToVideoKeepsOutgoingAndDoesNotStartIncomingProofBeforeFirstFrame() {
        val image = item("image", CreativeType.IMAGE)
        val video = item("video", CreativeType.VIDEO)
        val handoff = CreativeHandoffController(image)
        handoff.assetPrepared(handoff.slots().incoming!!.slotKey)
        handoff.firstFrameReady(handoff.slots().incoming!!.slotKey)
        handoff.select(video, 1)

        assertEquals(image, handoff.slots().visible?.item)
        assertEquals(video, handoff.slots().incoming?.item)
        assertTrue(handoff.shouldRecordProof(handoff.slots().visible!!.slotKey))
        assertFalse(handoff.shouldRecordProof(handoff.slots().incoming!!.slotKey))
        val incomingKey = handoff.slots().incoming!!.slotKey
        handoff.assetPrepared(incomingKey)
        assertEquals(image, handoff.slots().visible?.item)

        val swap = handoff.firstFrameReady(incomingKey)
        assertEquals(image, swap?.outgoing?.item)
        assertEquals(video, swap?.incoming?.item)
        assertEquals(video, handoff.slots().visible?.item)
        assertTrue(handoff.shouldRecordProof(incomingKey))
        assertFalse(handoff.shouldRecordProof(swap!!.outgoing!!.slotKey))
    }

    @Test fun videoToVideoDelayedFirstFrameKeepsCurrentVideoMounted() {
        val first = item("video-a", CreativeType.VIDEO)
        val next = item("video-b", CreativeType.VIDEO)
        val handoff = CreativeHandoffController(first)
        val firstKey = handoff.slots().incoming!!.slotKey
        handoff.assetPrepared(firstKey)
        handoff.firstFrameReady(firstKey)
        handoff.select(next, 1)
        val nextKey = handoff.slots().incoming!!.slotKey
        handoff.assetPrepared(nextKey)

        // Preparation can take multiple seconds; selection and asset readiness do not swap.
        repeat(5) {
            assertEquals(first, handoff.slots().visible?.item)
            assertEquals(next, handoff.slots().incoming?.item)
            assertTrue(handoff.shouldRecordProof(firstKey))
            assertFalse(handoff.shouldRecordProof(nextKey))
        }
        assertEquals(first, handoff.firstFrameReady(nextKey)?.outgoing?.item)
        assertEquals(next, handoff.slots().visible?.item)
    }

    @Test fun videoToImageWaitsForDecodedImageDrawBeforeSwap() {
        val video = item("video", CreativeType.VIDEO)
        val image = item("image", CreativeType.IMAGE)
        val handoff = CreativeHandoffController(video)
        val videoKey = handoff.slots().incoming!!.slotKey
        handoff.assetPrepared(videoKey)
        handoff.firstFrameReady(videoKey)
        handoff.select(image, 1)
        val imageKey = handoff.slots().incoming!!.slotKey
        assertEquals(video, handoff.slots().visible?.item)
        assertNull(handoff.firstFrameReady(imageKey))
        handoff.assetPrepared(imageKey)
        assertEquals(video, handoff.slots().visible?.item)
        assertEquals(image, handoff.firstFrameReady(imageKey)?.incoming?.item)
        assertEquals(image, handoff.slots().visible?.item)
    }

    @Test fun playbackOccurrenceGetsStableSlotIdentityWithoutRemountingOutgoingProof() {
        val video = item("video", CreativeType.VIDEO)
        val handoff = CreativeHandoffController(video, initialPlaybackKey = 4)
        val firstSlot = handoff.slots().incoming!!
        handoff.assetPrepared(firstSlot.slotKey)
        handoff.firstFrameReady(firstSlot.slotKey)

        // A later playback of the same manifest item is a new occurrence, while the
        // currently visible occurrence retains its original identity and proof state.
        handoff.select(video, playbackKey = 5)
        val replay = handoff.slots().incoming!!
        assertEquals(firstSlot.slotKey, handoff.slots().visible?.slotKey)
        assertEquals(4, handoff.slots().visible?.playbackKey)
        assertEquals(5, replay.playbackKey)
        assertTrue(replay.slotKey != firstSlot.slotKey)
        assertTrue(handoff.shouldRecordProof(firstSlot.slotKey))
        assertFalse(handoff.shouldRecordProof(replay.slotKey))

        handoff.assetPrepared(replay.slotKey)
        assertEquals(firstSlot.slotKey, handoff.firstFrameReady(replay.slotKey)?.outgoing?.slotKey)
        assertEquals(replay.slotKey, handoff.slots().visible?.slotKey)
    }

    @Test fun failedOrExpiredCandidateNeverReplacesVisibleCreativeAndNoSelectionClearsSlots() {
        val image = item("image", CreativeType.IMAGE)
        val video = item("video", CreativeType.VIDEO)
        val handoff = CreativeHandoffController(image)
        val imageKey = handoff.slots().incoming!!.slotKey
        handoff.assetPrepared(imageKey)
        handoff.firstFrameReady(imageKey)
        handoff.select(video, 1)
        val videoKey = handoff.slots().incoming!!.slotKey
        assertEquals(video, handoff.preparationFailed(videoKey)?.item)
        assertEquals(image, handoff.slots().visible?.item)
        assertNull(handoff.slots().incoming)
        assertTrue(handoff.expireVisible(imageKey))
        assertNull(handoff.slots().visible)
        handoff.select(null, 2)
        assertEquals(CreativeHandoffController.Slots(null, null), handoff.slots())
    }
}
