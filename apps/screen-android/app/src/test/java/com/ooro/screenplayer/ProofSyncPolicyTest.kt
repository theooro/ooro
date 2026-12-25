package com.ooro.screenplayer

import com.ooro.screenplayer.sync.acknowledgedProofIds
import com.ooro.screenplayer.sync.resolveProofAcknowledgement
import com.ooro.screenplayer.sync.retryProofFailure
import com.ooro.screenplayer.api.DeviceApiException
import com.ooro.screenplayer.api.DeviceFailureKind
import com.ooro.screenplayer.api.parseProofUploadResult
import com.ooro.screenplayer.api.proofEventPayload
import com.ooro.screenplayer.model.ProofOfPlay
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

class ProofSyncPolicyTest {
    @Test fun deletesOnlySelectedEventsExplicitlyAcknowledgedByServer() {
        val attempted = setOf("event-a", "event-b")
        assertEquals(setOf("event-a"), acknowledgedProofIds(setOf("event-a", "unknown"), attempted))
        assertEquals(emptySet<String>(), acknowledgedProofIds(emptySet(), attempted))
        // A retry keeps the same unacknowledged ID; server-side event IDs remain the idempotency key.
        assertEquals(setOf("event-b"), attempted - acknowledgedProofIds(setOf("event-a"), attempted))
    }

    @Test fun transientNetworkAndApiFailuresRetryWithoutAcknowledgingQueuedRows() {
        val network = DeviceApiException(DeviceFailureKind.NETWORK_UNAVAILABLE, endpoint = "/api/device/proof-of-play")
        val server = DeviceApiException(DeviceFailureKind.SERVER_UNAVAILABLE, 503, "/api/device/proof-of-play")
        val selected = setOf("stable-event")
        assertTrue(retryProofFailure(network))
        assertTrue(retryProofFailure(server))
        assertEquals(selected, resolveProofAcknowledgement(selected, emptySet()).remaining)
        assertEquals(emptySet<String>(), resolveProofAcknowledgement(selected, emptySet()).acknowledged)
    }

    @Test fun partialAndDuplicateAcknowledgementsDrainOnlyExplicitStableIds() {
        val selected = setOf("event-a", "event-b")
        val first = resolveProofAcknowledgement(selected, setOf("event-a", "not-in-batch"))
        assertEquals(setOf("event-a"), first.acknowledged)
        assertEquals(setOf("event-b"), first.remaining)
        // The retry sends the original stable event id; a duplicate server ack is safe.
        val retry = resolveProofAcknowledgement(first.remaining, setOf("event-b"))
        assertEquals(setOf("event-b"), retry.acknowledged)
        assertTrue(retry.remaining.isEmpty())
    }

    @Test fun countWithoutAcceptedIdsIsNotAnAcknowledgement() {
        assertEquals(0, parseProofUploadResult("{\"data\":{\"accepted\":1}}" ).acceptedEventIds.size)
        assertEquals(setOf("event-a"), parseProofUploadResult("{\"data\":{\"accepted\":1,\"acceptedEventIds\":[\"event-a\"]}}" ).acceptedEventIds)
    }

    @Test fun proofPayloadMatchesServerIdentityAttributionAndTimestampContract() {
        val started = Instant.parse("2026-11-14T04:00:00Z")
        val event = ProofOfPlay(
            manifestVersion = 87L, eventId = "stable-proof-id", screenId = "screen-id", deviceId = "device-id",
            campaignId = "campaign-id", creativeId = "creative-id", scheduleItemId = "manifest-item-id",
            startedAt = started, endedAt = started.plusSeconds(12), expectedDurationMs = 15_900,
            actualPlayedMs = 12_400, success = true, appVersion = "0.1.0", assetId = "asset-id", slot = "V3_SPONSOR",
        )
        val payload = proofEventPayload(event)
        assertEquals(87L, payload.getLong("manifestVersion"))
        assertEquals(event.eventId, payload.getString("eventId"))
        assertEquals(event.eventId, payload.getString("proofId"))
        assertEquals(event.screenId, payload.getString("screenId"))
        assertEquals(event.deviceId, payload.getString("deviceId"))
        assertEquals(event.campaignId, payload.getString("campaignId"))
        assertEquals(event.creativeId, payload.getString("creativeId"))
        assertEquals(event.assetId, payload.getString("assetId"))
        assertEquals(event.scheduleItemId, payload.getString("scheduleItemId"))
        assertEquals(started.toString(), payload.getString("startedAt"))
        assertEquals(started.plusSeconds(12).toString(), payload.getString("endedAt"))
        assertEquals(15, payload.getInt("expectedDuration"))
        assertEquals(12, payload.getInt("actualDuration"))
        assertTrue(payload.getBoolean("playbackCompleted"))
        assertEquals("V3_SPONSOR", payload.getString("slot"))
    }
}
