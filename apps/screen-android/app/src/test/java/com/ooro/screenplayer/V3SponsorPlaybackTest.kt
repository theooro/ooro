package com.ooro.screenplayer

import com.ooro.screenplayer.api.ManifestCodec
import com.ooro.screenplayer.model.PlaybackSession
import com.ooro.screenplayer.model.V3_SPONSOR_PLAYBACK_LANE
import com.ooro.screenplayer.model.proofForPlayback
import com.ooro.screenplayer.player.PlaybackStateTracker
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

class V3SponsorPlaybackTest {
    private val now = Instant.parse("2026-11-12T00:00:00Z")
    private val manifest by lazy {
        javaClass.classLoader!!.getResourceAsStream("v3-sponsor-manifest.json")!!.bufferedReader().use { ManifestCodec.parse(it.readText()) }
    }

    @Test fun authorizedVerifiedV3SponsorResolvesForSponsorAreaAndOwnsSponsorProofIdentity() {
        val presentation = manifest.v3SponsorPresentation(setOf("fixture-creative"), now)
        assertEquals("fixture-creative", presentation?.item?.creativeId)
        assertEquals("fixture-campaign", presentation?.item?.campaignId)
        assertEquals("fixture-asset", presentation?.item?.assetId)
        assertEquals(V3_SPONSOR_PLAYBACK_LANE, presentation?.proofLane)
        assertTrue(manifest.primaryPlaybackItems(now).none { it.id == presentation?.item?.id })

        val tracker = PlaybackStateTracker()
        val session = PlaybackSession("proof-fixture", presentation!!.item.id, presentation.item.campaignId,
            presentation.item.creativeId, presentation.item.assetId, now, 10_000, slotId = presentation.proofLane)
        assertTrue(tracker.start(session))
        val ended = tracker.finish(presentation.item.id, presentation.proofLane)
        assertEquals("fixture-campaign", ended?.campaignId)
        assertEquals("fixture-creative", ended?.creativeId)
        assertEquals("fixture-asset", ended?.assetId)
        assertEquals(V3_SPONSOR_PLAYBACK_LANE, ended?.slotId)
        val proof = proofForPlayback(ended!!, "fixture-screen", "fixture-device", now.plusSeconds(10), 10_000, true, null, "test")
        assertEquals("fixture-campaign", proof.campaignId)
        assertEquals("fixture-creative", proof.creativeId)
        assertEquals("fixture-asset", proof.assetId)
        assertEquals(V3_SPONSOR_PLAYBACK_LANE, proof.slot)
    }

    @Test fun absentInvalidExpiredOrUnverifiedSponsorIsBlankAndCannotCreateSponsorProofSession() {
        val invalid = manifest.copy(sponsorSlot = manifest.sponsorSlot!!.copy(creative = manifest.sponsorSlot!!.creative!!.copy(assetId = "other-asset")))
        val expired = manifest.copy(validUntil = now)
        assertNull(manifest.copy(sponsorSlot = null).v3SponsorPresentation(setOf("fixture-creative"), now))
        assertNull(invalid.v3SponsorPresentation(setOf("fixture-creative"), now))
        assertNull(expired.v3SponsorPresentation(setOf("fixture-creative"), now))
        assertNull(manifest.v3SponsorPresentation(emptySet(), now))
        assertEquals("fixture-creative", invalid.primaryPlaybackItems(now).single().creativeId)
        assertTrue(expired.primaryPlaybackItems(now).isEmpty())
        val tracker = PlaybackStateTracker()
        assertNull(tracker.current)
        assertNull(tracker.finish("fixture-creative", V3_SPONSOR_PLAYBACK_LANE))
    }
}
