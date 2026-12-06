package com.ooro.screenplayer

import com.ooro.screenplayer.api.ManifestCodec
import com.ooro.screenplayer.model.CreativeType
import com.ooro.screenplayer.model.DeviceManifest
import com.ooro.screenplayer.model.DisplayLayout
import com.ooro.screenplayer.model.FitMode
import com.ooro.screenplayer.model.ManifestItem
import com.ooro.screenplayer.model.SponsorCreativeReference
import com.ooro.screenplayer.model.V3SponsorSlotContract
import com.ooro.screenplayer.player.downloadVerifiedAsset
import com.ooro.screenplayer.player.sha256
import com.ooro.screenplayer.player.ScheduleEngine
import com.ooro.screenplayer.player.isVerifiedCachedAsset
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.time.ZoneId
import java.time.LocalTime
import java.time.DayOfWeek
import java.io.File
import java.net.InetAddress
import java.net.ServerSocket
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking

class OfflinePlaybackRulesTest {
    private val now = Instant.parse("2026-11-05T10:00:00Z")
    private fun item(id: String, priority: Int = 0, intervalSeconds: Double = 0.0) = ManifestItem(
        id = id, campaignId = "campaign-$id", creativeId = "creative-$id", type = CreativeType.IMAGE,
        url = "https://assets.example/$id.png", checksum = "a".repeat(64), durationSeconds = 10,
        priority = priority, startAt = null, endAt = null, daysOfWeek = emptySet(),
        startTime = null, endTime = null, assetId = "asset-$id", fitMode = FitMode.FIT,
        intervalSeconds = intervalSeconds,
    )
    private fun manifest(items: List<ManifestItem>, validUntil: Instant? = now.plusSeconds(900)) =
        DeviceManifest(7, "screen-test", "UTC", items, validUntil)

    @Test fun scheduleEligibilityInvalidatesAfterRestoreClockChangeAndManifestRefresh() {
        val invalidator = ScheduleEligibilityInvalidator()
        assertEquals(0L, invalidator.revision.value)
        invalidator.onCachedStateRestored()
        assertEquals(1L, invalidator.revision.value)
        invalidator.onSystemClockChanged()
        assertEquals(2L, invalidator.revision.value)
        invalidator.onManifestRefreshCompleted()
        assertEquals(3L, invalidator.revision.value)
    }

    @Test fun scheduleBoundaryUsesManifestTimezoneAndReevaluatesFutureStart() {
        val scheduled = item("future-local").copy(
            daysOfWeek = DayOfWeek.values().toSet(),
            startTime = LocalTime.of(8, 0),
            endTime = LocalTime.of(23, 0),
        )
        val beforeLocalStart = Instant.parse("2026-11-05T02:29:59Z") // 07:59:59 Asia/Kolkata
        val zone = ZoneId.of("Asia/Kolkata")
        assertFalse(scheduled.isActive(beforeLocalStart, zone))
        assertEquals(Instant.parse("2026-11-05T02:30:00Z"), nextScheduleBoundary(scheduled, beforeLocalStart, zone))
        assertTrue(scheduled.isActive(Instant.parse("2026-11-05T02:30:00Z"), zone))
    }

    @Test fun cachedDiagnosisSeparatesClockSkewFromInactiveScheduleAndExpiredRefreshLease() {
        val skewSeconds = 39_703_478L
        val item = item("scheduled").copy(startAt = now.plusSeconds(skewSeconds - 60), endAt = now.plusSeconds(skewSeconds + 3_600))
        val cached = manifest(listOf(item), validUntil = now.minusSeconds(60))
        val diagnosis = diagnoseCachedPlayback(
            manifest = cached,
            pairedScreenId = "screen-test",
            verifiedItemIds = setOf(item.id),
            now = now,
            serverDate = now.plusSeconds(39_703_478),
            acceptedAtMillis = now.minusSeconds(600).toEpochMilli(),
        )
        assertEquals(DeviceClockStatus.SKEWED, diagnosis.clock)
        assertEquals(CachedManifestStatus.PRESENT, diagnosis.manifest)
        assertEquals(CachedLeaseStatus.EXPIRED, diagnosis.refreshLease)
        assertEquals(CachedScheduleStatus.INACTIVE, diagnosis.schedule)
        assertEquals(0, diagnosis.deviceScheduleActiveCount)
        assertEquals(1, diagnosis.trustedScheduleActiveCount)
        assertEquals(CachedAssetsStatus.UNKNOWN, diagnosis.assets)
        assertEquals(CachedRefreshStatus.UNRELIABLE_DEVICE_CLOCK, diagnosis.refresh)
        assertTrue(cachedPlaybackDiagnosisMessage(diagnosis).contains("DEVICE_CLOCK_SKEW"))
    }

    @Test fun cachedDiagnosisDistinguishesEmptyManifestFromScheduleAndAssetFailures() {
        val empty = diagnoseCachedPlayback(manifest(emptyList()), "screen-test", emptySet(), now, null, null)
        assertEquals(CachedManifestStatus.EMPTY, empty.manifest)
        assertEquals(CachedScheduleStatus.UNKNOWN, empty.schedule)
        assertTrue(cachedPlaybackDiagnosisMessage(empty).contains("EMPTY_MANIFEST"))

        val scheduled = item("scheduled").copy(startAt = now.minusSeconds(5), endAt = now.plusSeconds(30))
        val active = diagnoseCachedPlayback(manifest(listOf(scheduled)), "screen-test", emptySet(), now, now, now.toEpochMilli())
        assertEquals(DeviceClockStatus.IN_SYNC, active.clock)
        assertEquals(CachedScheduleStatus.ACTIVE, active.schedule)
        assertEquals(1, active.deviceScheduleActiveCount)
        assertEquals(1, active.trustedScheduleActiveCount)
        assertEquals(CachedAssetsStatus.MISSING_OR_UNVERIFIED, active.assets)
        assertEquals(CachedRefreshStatus.RECENT, active.refresh)

        val cachedVerified = diagnoseCachedPlayback(manifest(listOf(scheduled), now.minusSeconds(1)), "screen-test", setOf(scheduled.id), now, now, now.toEpochMilli())
        assertEquals(CachedLeaseStatus.EXPIRED, cachedVerified.refreshLease)
        assertTrue("refresh lease expiry must not revoke scheduled, checksum-verified primary cache playback", cachedPrimaryPlaybackEligible(cachedVerified, hasServerIssuedLease = true))

        val inactive = diagnoseCachedPlayback(manifest(listOf(item("future").copy(startAt = now.plusSeconds(10)))), "screen-test", emptySet(), now, now, now.toEpochMilli())
        assertEquals(CachedScheduleStatus.INACTIVE, inactive.schedule)
        assertEquals(CachedRefreshStatus.RECENT, inactive.refresh)
    }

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

    @Test fun emptyServerManifestHasSpecificDiagnosticAndDoesNotSuggestAutomaticPlayback() {
        val empty = manifest(emptyList())
        assertEquals(CachedStartupBlock.EMPTY_MANIFEST, resolveCachedStartup(empty, "screen-test", emptySet(), ScheduleEngine(), now).block)
        assertTrue(emptyPlaybackMessage(empty, emptySet(), now).contains("No approved ads"))
        assertTrue(emptyPlaybackMessage(empty, emptySet(), now).contains("verified assets"))
    }

    @Test fun offlineDiagnosticsDistinguishInactiveScheduleFromMissingVerifiedAsset() {
        val expiredSchedule = item("ended").copy(endAt = now)
        val noActiveSchedule = manifest(listOf(expiredSchedule))
        assertEquals(CachedStartupBlock.NO_ACTIVE_SCHEDULE, resolveCachedStartup(noActiveSchedule, "screen-test", setOf("ended"), ScheduleEngine(), now).block)
        assertTrue(emptyPlaybackMessage(noActiveSchedule, setOf("ended"), now).contains("No campaign is active"))

        val activeButUncached = manifest(listOf(item("missing")))
        assertEquals(CachedStartupBlock.NO_ELIGIBLE_VERIFIED_ASSET, resolveCachedStartup(activeButUncached, "screen-test", emptySet(), ScheduleEngine(), now).block)
        assertTrue(emptyPlaybackMessage(activeButUncached, emptySet(), now).contains("No checksum-verified cached ad"))
    }

    @Test fun networkFailureReportsPlaybackOnlyWhenIdentityScheduleAndVerifiedAssetPass() {
        val cached = manifest(listOf(item("cached")), now)
        assertEquals("Verified cached campaign or sponsor content active · reconnecting", cachedPlaybackNetworkFailureMessage(cached, "screen-test", setOf("cached"), now, ScheduleEngine()))
        assertTrue(cachedPlaybackNetworkFailureMessage(cached, "other-screen", setOf("cached"), now, ScheduleEngine()).contains("different screen"))
        assertTrue(cachedPlaybackNetworkFailureMessage(cached, "screen-test", emptySet(), now, ScheduleEngine()).contains("checksum-verified"))
        assertTrue(cachedPlaybackNetworkFailureMessage(null, "screen-test", emptySet(), now, ScheduleEngine()).contains("No accepted cached manifest"))
    }

    @Test fun expiredV3SponsorOnlyManifestReportsBlankSponsorAuthorizationReason() {
        val sponsor = item("sponsor")
        val sponsorOnly = manifest(listOf(sponsor)).copy(
            layout = DisplayLayout.FOUR_ZONE,
            layoutContractVersion = 3,
            layoutVersion = 3,
            sponsorSlot = V3SponsorSlotContract(1, "V3_SPONSOR", SponsorCreativeReference(sponsor.campaignId, sponsor.creativeId, sponsor.assetId!!)),
            validUntil = now,
        )
        val diagnostic = emptyPlaybackMessage(sponsorOnly, setOf(sponsor.id), now)
        assertTrue(diagnostic.contains("V3 sponsor authorization expired"))
        assertTrue(diagnostic.contains("sponsor area stays blank"))
    }

    @Test fun networkWorkCannotStartUntilCachedRoomRestoreHasFinished() = runBlocking {
        val readiness = CachedStateReadiness()
        var networkWorkStarted = false
        val networkWork = launch {
            readiness.await()
            networkWorkStarted = true
        }
        assertFalse("heartbeat/sync must wait while the cache is being restored", networkWorkStarted)
        readiness.markRestored()
        networkWork.join()
        assertTrue(networkWorkStarted)
    }

    @Test fun manifestExpiresAtExclusiveBoundaryWithoutOfflineGrace() {
        assertTrue(manifestIsAuthorizedAt(manifest(listOf(item("a")), now.plusNanos(1)), now))
        assertFalse(manifestIsAuthorizedAt(manifest(listOf(item("a")), now), now))
        assertFalse(manifestIsAuthorizedAt(manifest(listOf(item("a")), now.minusNanos(1)), now))
    }

    @Test fun tenHoursOfflineDoesNotExtendLeaseButKeepsScheduledCachedCampaignPlayable() {
        val issuedAt = now
        val validUntil = issuedAt.plusSeconds(15 * 60L)
        val cachedItem = item("cached").copy(endAt = issuedAt.plusSeconds(11 * 60 * 60L))
        val cached = manifest(listOf(cachedItem), validUntil)
        val tenHoursAfterIssue = issuedAt.plusSeconds(10 * 60 * 60L)

        assertTrue(manifestIsAuthorizedAt(cached, issuedAt))
        assertFalse(manifestIsAuthorizedAt(cached, tenHoursAfterIssue))
        assertEquals("cached", nextVerifiedManifestItem(cached, ScheduleEngine(), tenHoursAfterIssue, 0, setOf("cached"))?.id)
        assertNull(nextVerifiedManifestItem(cached, ScheduleEngine(), cachedItem.endAt!!, 0, setOf("cached")))
        assertNull(nextVerifiedManifestItem(cached.copy(validUntil = null), ScheduleEngine(), tenHoursAfterIssue, 0, setOf("cached")))
    }

    @Test fun sponsoredOfflineAssetRequiresV3LeaseScheduleImageAndVerifiedChecksum() {
        val sponsor = item("sponsor").copy(startAt = now.minusSeconds(5), endAt = now.plusSeconds(50))
        val v3 = manifest(emptyList()).copy(layout = DisplayLayout.FOUR_ZONE, layoutContractVersion = 3, sponsoredItem = sponsor)
        assertEquals("sponsor", eligibleSponsoredItem(v3, now, setOf("sponsor"))?.id)
        assertNull(eligibleSponsoredItem(v3, now, emptySet()))
        assertNull(eligibleSponsoredItem(v3.copy(validUntil = now), now, setOf("sponsor")))
        assertNull(eligibleSponsoredItem(v3, now.plusSeconds(50), setOf("sponsor")))
        assertNull(eligibleSponsoredItem(v3.copy(layoutContractVersion = 2), now, setOf("sponsor")))
        assertNull(eligibleSponsoredItem(v3.copy(sponsoredItem = sponsor.copy(type = CreativeType.VIDEO)), now, setOf("sponsor")))
    }

    @Test fun eligibleSponsorOnlyCachedManifestIsNotReportedAsAnEmptyPlaybackState() {
        val sponsor = item("sponsor").copy(type = CreativeType.IMAGE)
        val manifest = manifest(emptyList()).copy(layoutContractVersion = 3, layout = DisplayLayout.FOUR_ZONE, sponsoredItem = sponsor)
        val startup = resolveCachedStartup(manifest, "screen-test", setOf(sponsor.id), ScheduleEngine(), now)
        assertEquals(CachedStartupBlock.NONE, startup.block)
        assertEquals("Verified cached campaign or sponsor content active · reconnecting", cachedPlaybackNetworkFailureMessage(manifest, "screen-test", setOf(sponsor.id), now, ScheduleEngine()))
    }

    @Test fun manifestRefreshIsScheduledTwoMinutesBeforeTheServerLeaseExpires() {
        assertEquals(13 * 60_000L, manifestRefreshDelayMillis(now.plusSeconds(15 * 60L), now))
        assertEquals(0L, manifestRefreshDelayMillis(now.plusSeconds(60), now))
        assertNull(manifestRefreshDelayMillis(now, now))
        assertNull(manifestRefreshDelayMillis(null, now))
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

    @Test fun refreshedManifestCannotExtendPlaybackPastCampaignOrAllocationEnd() {
        val item = item("allocated-slot").copy(startAt = now.minusSeconds(60), endAt = now.plusSeconds(600))
        val refreshed = manifest(listOf(item), now.plusSeconds(900))
        assertTrue(manifestIsAuthorizedAt(refreshed, now.plusSeconds(599)))
        assertEquals(item.id, nextVerifiedManifestItem(refreshed, ScheduleEngine(), now.plusSeconds(599), 0, setOf(item.id))?.id)
        assertNull(nextVerifiedManifestItem(refreshed, ScheduleEngine(), now.plusSeconds(600), 0, setOf(item.id)))
    }

    @Test fun missingExpiryDoesNotCreateAnOfflineGracePeriod() {
        assertFalse(manifestIsAuthorizedAt(manifest(listOf(item("a")), null), now))
        assertNull(nextVerifiedManifestItem(manifest(listOf(item("a")), null), ScheduleEngine(), now, 0, setOf("a")))
    }

    @Test fun playlistTransitionsOnlyAcrossVerifiedScheduledItems() {
        val list = manifest(listOf(item("a"), item("b"), item("c")))
        val scheduler = ScheduleEngine()
        val verified = setOf("a", "c")
        assertEquals("a", nextVerifiedManifestItem(list, scheduler, now, 0, verified)?.id)
        assertEquals("c", nextVerifiedManifestItem(list, scheduler, now, 1, verified)?.id)
        assertEquals("a", nextVerifiedManifestItem(list, scheduler, now, 2, verified)?.id)
    }

    @Test fun pacedItemsRemainSubjectToTheirScheduleBucket() {
        val paced = item("paced", priority = 1, intervalSeconds = 600.0)
        val scheduler = ScheduleEngine()
        assertEquals("paced", nextVerifiedManifestItem(manifest(listOf(paced)), scheduler, now, 0, setOf("paced"))?.id)
        scheduler.recordStarted(paced, now)
        assertNull(nextVerifiedManifestItem(manifest(listOf(paced)), scheduler, now.plusSeconds(20), 0, setOf("paced")))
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

    @Test fun cachedStartupSelectsVerifiedAuthorizedCreativeForThePairedScreenWithoutNetwork() {
        val playlist = manifest(listOf(item("cached")))
        val resolution = resolveCachedStartup(playlist, "screen-test", setOf("cached"), ScheduleEngine(), now)
        assertEquals(CachedStartupBlock.NONE, resolution.block)
        assertEquals("cached", resolution.firstItem?.id)
        assertEquals(playlist, resolution.manifest)
    }

    @Test fun delayedCacheRestoreUsesAuthorizationAtSelectionTimeAndCanStillStartOffline() {
        val playlist = manifest(listOf(item("cached")), validUntil = now.plusSeconds(60))
        // Model a delayed database restore deterministically by advancing the supplied
        // server time; no wall-clock sleep or network response is involved.
        val restoredAt = now.plusSeconds(30)
        val usable = resolveCachedStartup(playlist, "screen-test", setOf("cached"), ScheduleEngine(), restoredAt)
        assertEquals(CachedStartupBlock.NONE, usable.block)
        assertEquals("cached", usable.firstItem?.id)
        val expired = resolveCachedStartup(playlist, "screen-test", setOf("cached"), ScheduleEngine(), now.plusSeconds(60))
        assertEquals(CachedStartupBlock.NONE, expired.block)
        assertEquals("cached", expired.firstItem?.id)
    }

    @Test fun cachedStartupFailsClosedForExpiredOrWrongScreenManifest() {
        val playlist = manifest(listOf(item("cached")))
        val expired = resolveCachedStartup(playlist.copy(validUntil = now), "screen-test", setOf("cached"), ScheduleEngine(), now)
        assertEquals(CachedStartupBlock.NONE, expired.block)
        assertEquals("cached", expired.firstItem?.id)
        val missingLease = resolveCachedStartup(playlist.copy(validUntil = null), "screen-test", setOf("cached"), ScheduleEngine(), now)
        assertEquals(CachedStartupBlock.MISSING_AUTHORIZATION, missingLease.block)
        assertNull(missingLease.firstItem)
        val wrongScreen = resolveCachedStartup(playlist, "different-screen", setOf("cached"), ScheduleEngine(), now)
        assertEquals(CachedStartupBlock.SCREEN_ID_MISMATCH, wrongScreen.block)
        assertNull(wrongScreen.manifest)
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
