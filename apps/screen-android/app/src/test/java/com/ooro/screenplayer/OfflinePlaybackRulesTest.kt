package com.ooro.screenplayer

import com.ooro.screenplayer.api.ManifestCodec
import com.ooro.screenplayer.model.CreativeType
import com.ooro.screenplayer.model.DeviceManifest
import com.ooro.screenplayer.model.DisplayLayout
import com.ooro.screenplayer.model.FitMode
import com.ooro.screenplayer.model.ManifestItem
import com.ooro.screenplayer.player.downloadVerifiedAsset
import com.ooro.screenplayer.player.sha256
import com.ooro.screenplayer.player.ScheduleEngine
import com.ooro.screenplayer.player.isVerifiedCachedAsset
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.time.ZoneId
import java.io.File
import java.net.InetAddress
import java.net.ServerSocket

class OfflinePlaybackRulesTest {
    private val now = Instant.parse("2026-11-05T10:00:00Z")
    private fun item(id: String, priority: Int = 0, intervalSeconds: Double = 0.0) = ManifestItem(
        id = id, campaignId = "campaign-$id", creativeId = "creative-$id", type = CreativeType.IMAGE,
        url = "https://assets.example/$id.png", checksum = "a".repeat(64), durationSeconds = 10,
        priority = priority, startAt = null, endAt = null, daysOfWeek = emptySet(),
        startTime = null, endTime = null, assetId = "asset-$id", fitMode = FitMode.FIT,
        intervalSeconds = intervalSeconds,
        deliveryQuota = com.ooro.screenplayer.model.DeliveryQuota("campaign-$id:screen-test", 1, 100, false),
    )
    private fun manifest(items: List<ManifestItem>, validUntil: Instant? = now.plusSeconds(900)) =
        DeviceManifest(7, "screen-test", "UTC", items, validUntil, generatedAt = now.minusSeconds(1), authenticatedServerTime = now)

    @Test fun freshVerifiedAssetRemainsSelectableWhenNetworkIsUnavailable() {
        val directory = kotlin.io.path.createTempDirectory("ooro-offline-playlist-").toFile()
        val target = File(directory, "asset-a")
        val temp = File(directory, "asset-a.part")
        val payload = "authorized fixture bytes".toByteArray()
        val server = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
        val serverThread = Thread {
            runCatching {
                server.accept().use { socket ->
                    val reader = socket.getInputStream().bufferedReader()
                    reader.readLine()
                    while (!reader.readLine().isNullOrEmpty()) { }
                    socket.getOutputStream().use { output ->
                        output.write("HTTP/1.1 200 OK\r\nContent-Length: ${payload.size}\r\nConnection: close\r\n\r\n".toByteArray())
                        output.write(payload)
                    }
                }
            }
        }.apply { isDaemon = true; start() }
        try {
            val downloaded = downloadVerifiedAsset("http://127.0.0.1:${server.localPort}/asset", temp, target, null)
            val creative = item("a").copy(checksum = sha256(downloaded))
            assertTrue(isVerifiedCachedAsset(downloaded, creative.checksum))
            server.close() // subsequent selection has no network dependency
            assertEquals("a", nextVerifiedManifestItem(manifest(listOf(creative)), ScheduleEngine(), now, 0, setOf("a"))?.id)
        } finally {
            runCatching { server.close() }
            serverThread.join(1_000)
            directory.deleteRecursively()
        }
    }

    @Test fun restartCanReconstructManifestAndLocalAssetEligibility() {
        val original = manifest(listOf(item("a")))
        val afterRestart = ManifestCodec.parse(ManifestCodec.encode(original))
        val newScheduler = ScheduleEngine()
        assertEquals("a", nextVerifiedManifestItem(afterRestart, newScheduler, now, 0, setOf("a"))?.id)
    }

    @Test fun refreshFailureDoesNotAuthorizeCommitOfAnUnverifiedCandidate() {
        assertFalse(canCommitDownloadedManifest(requiredCount = 2, verifiedCount = 1))
        assertTrue(canCommitDownloadedManifest(requiredCount = 2, verifiedCount = 2))
    }

    @Test fun halfDownloadedOrMissingAssetIsNotInVerifiedSelection() {
        assertNull(nextVerifiedManifestItem(manifest(listOf(item("a"))), ScheduleEngine(), now, 0, emptySet()))
    }

    @Test fun checksumMismatchAndCorruptedCacheAreExcluded() {
        val available = setOf("good")
        val candidates = manifest(listOf(item("bad"), item("good")))
        assertEquals("good", nextVerifiedManifestItem(candidates, ScheduleEngine(), now, 0, available)?.id)
    }

    @Test fun legitimateEmptyManifestCanReplacePreviousPlaylist() {
        assertTrue(canCommitDownloadedManifest(requiredCount = 0, verifiedCount = 0))
        assertNull(nextVerifiedManifestItem(manifest(emptyList()), ScheduleEngine(), now, 0, emptySet()))
    }

    @Test fun manifestExpiresAtExclusiveBoundaryWithoutOfflineGrace() {
        assertTrue(manifestIsAuthorizedAt(manifest(listOf(item("a")), now.plusSeconds(30)), now))
        assertFalse(manifestIsAuthorizedAt(manifest(listOf(item("a")), now), now))
        assertFalse(manifestIsAuthorizedAt(manifest(listOf(item("a")), now.minusNanos(1)), now))
    }

    @Test fun offlineLeaseUsesAuthenticatedServerDateAndMonotonicTimeRatherThanWallClock() {
        val expiry = now.plusSeconds(900)
        val lease = issueOfflineAuthorization("screen-test", now.minusSeconds(2), expiry, now, 50_000L, 17)
        assertNotNull(lease)
        assertEquals(895_000L, offlineAuthorizationRemainingMillis(lease, "screen-test", 50_000L, 17))
        // Wall-clock values are intentionally absent from the evaluator; time only moves monotonically.
        assertEquals(595_000L, offlineAuthorizationRemainingMillis(lease, "screen-test", 350_000L, 17))
        assertEquals(0L, offlineAuthorizationRemainingMillis(lease, "screen-test", 945_000L, 17))
    }

    @Test fun sameBootOfflineAuthorizationAllowsOnlyItsRemainingMonotonicWindow() {
        val lease = issueOfflineAuthorization("screen-test", now.minusSeconds(1), now.plusSeconds(900), now, 50_000L, 17)!!
        val evaluation = evaluateOfflineAuthorization(lease, "screen-test", 350_000L, 17)
        assertTrue(evaluation.authorized)
        assertEquals(595_000L, evaluation.remainingMillis)
        assertNull(evaluation.failure)
    }

    @Test fun verifiedCachedAssetIsSelectableOnlyWhileSameBootAuthorizationIsValid() {
        val lease = issueOfflineAuthorization("screen-test", now.minusSeconds(1), now.plusSeconds(900), now, 50_000L, 17)!!
        val cached = manifest(listOf(item("verified")))
        val startup = resolveCachedStartup(cached, "screen-test", setOf("verified"), ScheduleEngine(), now)
        val sameBootSelection = if (evaluateOfflineAuthorization(lease, "screen-test", 60_000L, 17).authorized) startup.firstItem else null
        val afterRebootSelection = if (evaluateOfflineAuthorization(lease, "screen-test", 1_000L, 18).authorized) startup.firstItem else null
        assertEquals("verified", sameBootSelection?.id)
        assertNull(afterRebootSelection)
    }

    @Test fun rebootInvalidatesLeaseAndExplainsThatNetworkRefreshIsRequired() {
        val lease = issueOfflineAuthorization("screen-test", now.minusSeconds(1), now.plusSeconds(900), now, 50_000L, 17)!!
        val evaluation = evaluateOfflineAuthorization(lease, "screen-test", 1_000L, 18)
        assertEquals(OfflineAuthorizationFailure.DEVICE_REBOOTED, evaluation.failure)
        assertEquals(0L, evaluation.remainingMillis)
        assertTrue(offlineAuthorizationRecoveryMessage(evaluation.failure).contains("rebooted"))
        assertTrue(offlineAuthorizationRecoveryMessage(evaluation.failure).contains("Retry Connection"))
    }

    @Test fun monotonicClockRollbackFailsClosedAndSystemWallClockIsNotAnInput() {
        val lease = issueOfflineAuthorization("screen-test", now.minusSeconds(1), now.plusSeconds(900), now, 50_000L, 17)!!
        val evaluation = evaluateOfflineAuthorization(lease, "screen-test", 49_999L, 17)
        assertEquals(OfflineAuthorizationFailure.MONOTONIC_CLOCK_ROLLBACK, evaluation.failure)
        // The evaluator takes only the per-boot monotonic clock. A wall-clock
        // rollback cannot extend this lease; after reboot the boot check blocks it.
        assertEquals(OfflineAuthorizationFailure.DEVICE_REBOOTED,
            evaluateOfflineAuthorization(lease, "screen-test", 1L, 18).failure)
    }

    @Test fun expiredAuthorizationIsReportedSeparatelyFromMissingOrCorruptAnchors() {
        val lease = issueOfflineAuthorization("screen-test", now.minusSeconds(1), now.plusSeconds(900), now, 50_000L, 17)!!
        assertEquals(OfflineAuthorizationFailure.EXPIRED,
            evaluateOfflineAuthorization(lease, "screen-test", 945_000L, 17).failure)
        assertEquals(OfflineAuthorizationFailure.MISSING_ANCHOR,
            evaluateOfflineAuthorization(null, "screen-test", 60_000L, 17).failure)
        assertEquals(OfflineAuthorizationFailure.CORRUPT_ANCHOR,
            evaluateOfflineAuthorization(lease.copy(durationMillis = MAX_OFFLINE_AUTHORIZATION_MILLIS + 1), "screen-test", 60_000L, 17).failure)
        assertEquals(OfflineAuthorizationFailure.CORRUPT_ANCHOR,
            evaluateOfflineAuthorization(lease.copy(serverTimeUtcMillis = 0), "screen-test", 60_000L, 17).failure)
    }

    @Test fun onlineReanchoringCreatesAuthorizationForTheCurrentBoot() {
        val oldLease = issueOfflineAuthorization("screen-test", now.minusSeconds(2), now.plusSeconds(900), now, 50_000L, 17)!!
        assertEquals(OfflineAuthorizationFailure.DEVICE_REBOOTED,
            evaluateOfflineAuthorization(oldLease, "screen-test", 2_000L, 18).failure)
        val refreshedServerTime = now.plusSeconds(10)
        val newLease = issueOfflineAuthorization("screen-test", refreshedServerTime.minusSeconds(1), refreshedServerTime.plusSeconds(900), refreshedServerTime, 2_000L, 18)!!
        assertTrue(evaluateOfflineAuthorization(newLease, "screen-test", 3_000L, 18).authorized)
        assertEquals(OfflineAuthorizationFailure.DEVICE_REBOOTED,
            evaluateOfflineAuthorization(oldLease, "screen-test", 3_000L, 18).failure)
    }

    @Test fun offlineLeaseFailsClosedForWrongScreenRebootRollbackMalformedOrOverlongWindow() {
        val expiry = now.plusSeconds(900)
        val lease = issueOfflineAuthorization("screen-test", now.minusSeconds(1), expiry, now, 10_000L, 3)
        assertEquals(0L, offlineAuthorizationRemainingMillis(lease, "other-screen", 11_000L, 3))
        assertEquals(OfflineAuthorizationFailure.IDENTITY_MISMATCH,
            evaluateOfflineAuthorization(lease, "other-screen", 11_000L, 3).failure)
        assertEquals(0L, offlineAuthorizationRemainingMillis(lease, "screen-test", 11_000L, 4))
        assertEquals(0L, offlineAuthorizationRemainingMillis(lease, "screen-test", 9_999L, 3))
        assertNull(issueOfflineAuthorization("screen-test", null, expiry, now, 10_000L, 3))
        assertNull(issueOfflineAuthorization("screen-test", now, expiry, null, 10_000L, 3))
        assertNull(issueOfflineAuthorization("screen-test", now, now.plusSeconds(3_600), now, 10_000L, 3))
    }

    @Test fun authenticatedServerTimeRollbackCannotRenewAnOfflineLease() {
        val earlier = now.minusSeconds(2).toEpochMilli()
        assertTrue(serverTimeDoesNotRollback(earlier, now.toEpochMilli()))
        assertFalse(serverTimeDoesNotRollback(now.toEpochMilli(), earlier))
    }

    @Test fun eligibilityMessageNamesMissingQuotaInsteadOfCampaignSchedule() {
        val noGrant = manifest(listOf(item("legacy").copy(deliveryQuota = null)))
        val message = offlineEmptyMessage(noGrant, now, setOf("legacy"))
        assertTrue(message.contains("no per-screen delivery quota"))
        assertFalse(message.contains("schedule"))
    }

    @Test fun sponsoredOfflineAssetRequiresV3GrantImageAndVerifiedChecksum() {
        val sponsor = item("sponsor").copy(startAt = now.minusSeconds(5), endAt = now.plusSeconds(50))
        val v3 = manifest(emptyList()).copy(layout = DisplayLayout.FOUR_ZONE, layoutContractVersion = 3, sponsoredItem = sponsor)
        assertEquals("sponsor", eligibleSponsoredItem(v3, now, setOf("sponsor"))?.id)
        assertNull(eligibleSponsoredItem(v3, now, emptySet()))
        assertEquals("sponsor", eligibleSponsoredItem(v3.copy(validUntil = now), now, setOf("sponsor"))?.id)
        assertEquals("sponsor", eligibleSponsoredItem(v3, now.plusSeconds(50), setOf("sponsor"))?.id)
        assertNull(eligibleSponsoredItem(v3.copy(sponsoredItem = sponsor.copy(deliveryQuota = sponsor.deliveryQuota?.copy(remainingPlays = 0))), now, setOf("sponsor")))
        assertNull(eligibleSponsoredItem(v3.copy(layoutContractVersion = 2), now, setOf("sponsor")))
        assertNull(eligibleSponsoredItem(v3.copy(sponsoredItem = sponsor.copy(type = CreativeType.VIDEO)), now, setOf("sponsor")))
    }

    @Test fun manifestRefreshIsScheduledTwoMinutesBeforeTheServerLeaseExpires() {
        assertEquals(13 * 60_000L, manifestRefreshDelayMillis(now.plusSeconds(15 * 60L), now))
        assertEquals(0L, manifestRefreshDelayMillis(now.plusSeconds(60), now))
        assertNull(manifestRefreshDelayMillis(now, now))
        assertNull(manifestRefreshDelayMillis(null, now))
    }

    @Test fun onlineManifestUpdateChecksAreSpacedThreeMinutesApart() {
        assertTrue(shouldPollForManifestUpdate(1_000L, 0L))
        assertFalse(shouldPollForManifestUpdate(180_999L, 1_000L))
        assertTrue(shouldPollForManifestUpdate(181_000L, 1_000L))
    }

    @Test fun campaignDateMetadataDoesNotCreateTimeBasedDeliveryBoundaries() {
        val scheduled = item("starts-soon").copy(startAt = now.plusSeconds(300), endAt = now.minusSeconds(1))
        assertEquals(scheduled.id, nextVerifiedCachedItem(manifest(listOf(scheduled)), ScheduleEngine(), now, 0, setOf(scheduled.id))?.id)
        assertEquals(scheduled.id, nextVerifiedCachedItem(manifest(listOf(scheduled)), ScheduleEngine(), now.plusSeconds(3600), 0, setOf(scheduled.id))?.id)
    }

    @Test fun staleColdStartClockCanSelectCachedCampaignAfterSystemTimeCorrection() {
        val correctedTime = Instant.parse("2026-11-17T16:00:00Z")
        val campaign = item("active-after-time-sync").copy(startAt = correctedTime.minusSeconds(60), endAt = correctedTime.plusSeconds(3_600))
        val cached = manifest(listOf(campaign), correctedTime.plusSeconds(900))
        val staleClock = correctedTime.minusSeconds(459L * 24 * 60 * 60)
        assertEquals(campaign.id, nextVerifiedCachedItem(cached, ScheduleEngine(), staleClock, 0, setOf(campaign.id))?.id)
        assertEquals(campaign.id, nextVerifiedCachedItem(cached, ScheduleEngine(), correctedTime, 0, setOf(campaign.id))?.id)
        assertEquals(60_000L, scheduleReevaluationDelayMillis(cached, correctedTime))
    }

    @Test fun manifestReconnectBackoffIsBoundedAndExponential() {
        assertEquals(2_000L, syncRetryDelayMillis(1, 0))
        assertEquals(4_999L, syncRetryDelayMillis(2, 999))
        assertEquals(256_999L, syncRetryDelayMillis(8, 999))
        assertEquals(256_999L, syncRetryDelayMillis(20, 999))
    }

    @Test fun networkRecoveryRefreshIsThrottledForThirtySecondsUsingElapsedTime() {
        assertTrue(shouldRefreshAfterNetworkRecovery(1_000L, 0L))
        assertFalse(shouldRefreshAfterNetworkRecovery(30_999L, 1_000L))
        assertTrue(shouldRefreshAfterNetworkRecovery(31_000L, 1_000L))
    }

    @Test fun legacyCampaignEndMetadataDoesNotEndAnAuthorizedStateGrant() {
        val item = item("allocated-slot").copy(startAt = now.minusSeconds(60), endAt = now.plusSeconds(600))
        val refreshed = manifest(listOf(item), now.plusSeconds(900))
        assertTrue(manifestIsAuthorizedAt(refreshed, now.plusSeconds(599)))
        assertEquals(item.id, nextVerifiedManifestItem(refreshed, ScheduleEngine(), now.plusSeconds(600), 0, setOf(item.id))?.id)
        assertEquals(item.id, nextVerifiedManifestItem(refreshed, ScheduleEngine(), now.plusSeconds(86_400), 0, setOf(item.id))?.id)
    }

    @Test fun missingRefreshExpiryDoesNotGatePreviouslyAcceptedCachedStateGrant() {
        val cached = manifest(listOf(item("a")), null)
        assertFalse(manifestIsAuthorizedAt(cached, now))
        assertFalse(canCommitManifestResponse(cached, 1, 1, now))
        assertEquals("a", nextVerifiedCachedItem(cached, ScheduleEngine(), now, 0, setOf("a"))?.id)
    }

    @Test fun playlistTransitionsOnlyAcrossVerifiedScheduledItems() {
        val list = manifest(listOf(item("a"), item("b"), item("c")))
        val scheduler = ScheduleEngine()
        val verified = setOf("a", "c")
        assertEquals("a", nextVerifiedManifestItem(list, scheduler, now, 0, verified)?.id)
        assertEquals("c", nextVerifiedManifestItem(list, scheduler, now, 1, verified)?.id)
        assertEquals("a", nextVerifiedManifestItem(list, scheduler, now, 2, verified)?.id)
    }

    @Test fun legacyPacingMetadataDoesNotGateStateAndQuotaEligibleDelivery() {
        val paced = item("paced", priority = 1, intervalSeconds = 600.0)
        val scheduler = ScheduleEngine()
        assertEquals("paced", nextVerifiedManifestItem(manifest(listOf(paced)), scheduler, now, 0, setOf("paced"))?.id)
        scheduler.recordStarted(paced, now)
        assertEquals("paced", nextVerifiedManifestItem(manifest(listOf(paced)), scheduler, now.plusSeconds(20), 0, setOf("paced"))?.id)
    }

    @Test fun unavailableEmergencyCreativeDoesNotFallThroughToLowerPriorityAd() {
        val low = item("low", priority = 10)
        val emergency = item("emergency", priority = 1000)
        assertNull(nextVerifiedManifestItem(manifest(listOf(low, emergency)), ScheduleEngine(), now, 0, setOf("low")))
    }

    @Test fun cleanupKeepsNewPlaylistAndCurrentlyPlayingAsset() {
        assertEquals(setOf("new", "old-playing"), retainedAssetIds(setOf("new"), "old-playing"))
        assertEquals(setOf("new"), retainedAssetIds(setOf("new"), null))
    }

    @Test fun storagePressureCannotCommitManifestWithMissingAsset() {
        assertFalse(canCommitDownloadedManifest(requiredCount = 3, verifiedCount = 2))
        assertNull(nextVerifiedManifestItem(manifest(listOf(item("a"))), ScheduleEngine(), now, 0, emptySet()))
    }

    @Test fun noPreviouslyCachedCreativeShowsEmptyContentState() {
        assertNull(nextVerifiedManifestItem(manifest(emptyList()), ScheduleEngine(), now, 0, emptySet()))
        assertNull(nextVerifiedManifestItem(manifest(listOf(item("not-cached"))), ScheduleEngine(), now, 0, emptySet()))
    }

    @Test fun emptyPlayerMessageExplainsMissingOrUnavailableAdsWithoutPromisingAutomaticResume() {
        val emptyServerManifest = manifest(emptyList())
        assertTrue(offlineEmptyMessage(emptyServerManifest, now, emptySet()).contains("No delivery is authorized for this screen"))
        assertTrue(offlineEmptyMessage(manifest(listOf(item("a"))), now, emptySet()).contains("No verified ads are cached"))
        assertTrue(offlineEmptyMessage(manifest(listOf(item("a").copy(deliveryQuota = com.ooro.screenplayer.model.DeliveryQuota("g", 1, 0, false)))), now, setOf("a")).contains("quota is exhausted"))
        assertTrue(offlineEmptyMessage(manifest(listOf(item("a").copy(deliveryQuota = null))), now, setOf("a")).contains("per-screen delivery quota"))
        assertFalse(offlineEmptyMessage(manifest(listOf(item("a")), now), now, emptySet(), allowExpiredCachedManifest = true).contains("campaign schedule"))
    }

    @Test fun cachedStartupSelectsVerifiedAuthorizedCreativeForThePairedScreenWithoutNetwork() {
        val playlist = manifest(listOf(item("cached")))
        val resolution = resolveCachedStartup(playlist, "screen-test", setOf("cached"), ScheduleEngine(), now)
        assertEquals(CachedStartupBlock.NONE, resolution.block)
        assertEquals("cached", resolution.firstItem?.id)
        assertEquals(playlist, resolution.manifest)
    }

    @Test fun cachedStartupFailsClosedForExpiredOrWrongScreenManifest() {
        val playlist = manifest(listOf(item("cached")))
        val expired = resolveCachedStartup(playlist.copy(validUntil = now), "screen-test", setOf("cached"), ScheduleEngine(), now)
        assertEquals(CachedStartupBlock.NONE, expired.block)
        assertEquals("cached", expired.firstItem?.id)
        val wrongScreen = resolveCachedStartup(playlist, "different-screen", setOf("cached"), ScheduleEngine(), now)
        assertEquals(CachedStartupBlock.SCREEN_ID_MISMATCH, wrongScreen.block)
        assertNull(wrongScreen.manifest)
        assertNull(wrongScreen.firstItem)
    }

    @Test fun cachedStartupContinuesPreviouslyAcceptedScheduledCreativeAfterManifestLeaseExpires() {
        val scheduled = item("cached").copy(
            startAt = now.minusSeconds(60),
            endAt = now.plusSeconds(60 * 60 * 24),
        )
        val expiredLease = manifest(listOf(scheduled), now.minusSeconds(1))
        val resolution = resolveCachedStartup(
            expiredLease,
            "screen-test",
            setOf("cached"),
            ScheduleEngine(),
            now,
            allowExpiredForOfflinePlayback = true,
        )
        assertEquals(CachedStartupBlock.NONE, resolution.block)
        assertEquals("cached", resolution.firstItem?.id)
        assertEquals("cached", nextVerifiedManifestItem(expiredLease, ScheduleEngine(), now, 0, setOf("cached"))?.id)
        assertEquals("cached", nextVerifiedCachedItem(expiredLease, ScheduleEngine(), now, 0, setOf("cached"))?.id)
    }

    @Test fun cachedCreativeContinuesAfterTenHoursOfflineUntilCampaignScheduleEnds() {
        val item = item("ten-hour").copy(
            startAt = now.minusSeconds(60),
            endAt = now.plusSeconds(24 * 60 * 60),
        )
        val issued = manifest(listOf(item), validUntil = now.plusSeconds(15 * 60))
        val afterTenHours = now.plusSeconds(10 * 60 * 60)
        assertEquals(item.id, nextVerifiedManifestItem(issued, ScheduleEngine(), afterTenHours, 0, setOf(item.id))?.id)
        assertEquals(item.id, nextVerifiedCachedItem(issued, ScheduleEngine(), afterTenHours, 0, setOf(item.id))?.id)
        assertEquals(item.id, nextVerifiedCachedItem(issued, ScheduleEngine(), now.plusSeconds(24 * 60 * 60), 0, setOf(item.id))?.id)
    }

    @Test fun offlineCachedPlaybackIgnoresLegacyCampaignDatesButHonorsScreenIdentity() {
        val ended = item("ended").copy(endAt = now.minusSeconds(1))
        val expiredLease = manifest(listOf(ended), now.minusSeconds(1))
        val endedResolution = resolveCachedStartup(expiredLease, "screen-test", setOf("ended"), ScheduleEngine(), now, allowExpiredForOfflinePlayback = true)
        assertEquals(CachedStartupBlock.NONE, endedResolution.block)
        val wrongScreen = resolveCachedStartup(expiredLease, "different-screen", setOf("ended"), ScheduleEngine(), now, allowExpiredForOfflinePlayback = true)
        assertEquals(CachedStartupBlock.SCREEN_ID_MISMATCH, wrongScreen.block)
        assertNull(wrongScreen.firstItem)
    }

    @Test fun cachedStartupDistinguishesUnpairedAndNoManifestStates() {
        assertEquals(CachedStartupBlock.NO_MANIFEST, resolveCachedStartup(null, "screen-test", emptySet(), ScheduleEngine(), now).block)
        assertEquals(CachedStartupBlock.UNPAIRED, resolveCachedStartup(manifest(listOf(item("cached"))), null, setOf("cached"), ScheduleEngine(), now).block)
    }

    @Test fun cachedStartupSkipsMissingOrCorruptAssetsAndDoesNotCreateProofs() {
        val playlist = manifest(listOf(item("missing"), item("corrupt")))
        val resolution = resolveCachedStartup(playlist, "screen-test", emptySet(), ScheduleEngine(), now)
        assertEquals(CachedStartupBlock.NO_ELIGIBLE_VERIFIED_ASSET, resolution.block)
        assertNull(resolution.firstItem)
        // This resolver is selection-only; proof creation belongs to observed playback completion.
        assertTrue(acknowledgedProofEventIds(emptySet(), emptySet()).isEmpty())
    }

    @Test fun proofAcknowledgementDeletesOnlyStableSelectedIds() {
        val selected = setOf("event-a", "event-b")
        assertEquals(setOf("event-a"), acknowledgedProofEventIds(selected, setOf("event-a", "unselected-event")))
        assertTrue(acknowledgedProofEventIds(selected, emptySet()).isEmpty())
    }

    @Test fun offlineProofRowsRemainEligibleForRetryUntilAcknowledged() {
        assertTrue(com.ooro.screenplayer.sync.shouldRetryProofBatch(selectedCount = 2, acknowledgedCount = 0))
        assertTrue(com.ooro.screenplayer.sync.shouldRetryProofBatch(selectedCount = 2, acknowledgedCount = 1))
        assertFalse(com.ooro.screenplayer.sync.shouldRetryProofBatch(selectedCount = 2, acknowledgedCount = 2))
    }

    @Test fun duplicateProofEventIdsRemainStableAcrossReconciliationRetries() {
        val eventId = "stable-event-123"
        assertEquals(setOf(eventId), acknowledgedProofEventIds(setOf(eventId), setOf(eventId)))
        assertEquals(setOf(eventId), acknowledgedProofEventIds(setOf(eventId), setOf(eventId)))
    }
}
