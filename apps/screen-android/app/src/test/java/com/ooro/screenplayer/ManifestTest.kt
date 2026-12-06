package com.ooro.screenplayer

import com.ooro.screenplayer.model.*
import com.ooro.screenplayer.api.validateManifest
import com.ooro.screenplayer.player.ScheduleEngine
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Assert.assertFalse
import org.junit.Test
import java.time.Instant

class ManifestTest {
    @Test fun priorityOrdersRotation() { val low = ManifestItem("b", "c", "b", CreativeType.IMAGE, "", null, 1, 1, null, null, emptySet(), null, null); val high = low.copy(id = "a", priority = 2); val result = ScheduleEngine().eligible(DeviceManifest(1, "s", "UTC", listOf(low, high), null), Instant.parse("2026-08-22T00:00:00Z")); assertEquals(listOf("a", "b"), result.map { it.id }) }

    @Test fun v3FourZoneGeometrySurvivesSafeLayoutBounds() {
        val config = LayoutConfig(primaryWidthPercent = 80, adHeightPercent = 85, qrHeightPercent = 50)
        assertEquals(80, config.safePrimaryWidth)
        assertEquals(85, config.safeAdHeight)
        assertEquals(50, config.safeQrHeight)
        assertEquals(15, 100 - config.safeAdHeight)
        assertEquals(50, 100 - config.safeQrHeight)
    }

    @Test fun validatesManifestScreenExpiryAndAssetChecksum() {
        val now = Instant.parse("2026-11-12T00:00:00Z")
        val item = ManifestItem("item", "campaign", "creative", CreativeType.IMAGE, "https://assets.example.test/a.png", "a".repeat(64), 10, 0, null, null, emptySet(), null, null)
        val valid = DeviceManifest(1, "screen-1", "Asia/Kolkata", listOf(item), now.plusSeconds(60))
        validateManifest(valid, "screen-1", now)
        assertThrows(IllegalArgumentException::class.java) { validateManifest(valid, "screen-2", now) }
        assertThrows(IllegalArgumentException::class.java) { validateManifest(valid.copy(validUntil = now), "screen-1", now) }
        assertThrows(IllegalArgumentException::class.java) { validateManifest(valid.copy(validUntil = null), "screen-1", now) }
        assertThrows(IllegalArgumentException::class.java) { validateManifest(valid.copy(items = listOf(item.copy(checksum = "invalid"))), "screen-1", now) }
    }

    @Test fun cachedManifestResumesWithMatchingIdentityVerifiedAssetsAfterRefreshWindowExpires() {
        val now = Instant.parse("2026-11-12T00:00:00Z")
        val item = ManifestItem("item", "campaign", "creative", CreativeType.IMAGE, "https://assets.example.test/a.png", "a".repeat(64), 10, 0, null, null, emptySet(), null, null)
        val manifest = DeviceManifest(1, "screen-1", "UTC", listOf(item), now.plusSeconds(60))
        assertTrue(manifest.canResumeOffline("screen-1", 1, now))
        assertFalse(manifest.canResumeOffline("other-screen", 1, now))
        assertFalse(manifest.canResumeOffline("screen-1", 0, now))
        assertTrue(manifest.canResumeOffline("screen-1", 1, now.plusSeconds(60)))
        assertFalse(manifest.copy(validUntil = null).canResumeOffline("screen-1", 1, now))
        val expiredFallback = manifest.offlinePresentationAt(now.plusSeconds(60))
        assertEquals(manifest.items, expiredFallback.items)
        assertEquals(manifest.layout, expiredFallback.layout)
        assertTrue(expiredFallback.canResumeOffline("screen-1", 1, now.plusSeconds(60)))
        val incompleteFallback = manifest.offlineLayoutFallback()
        assertTrue(incompleteFallback.items.isEmpty())
        assertEquals(null, incompleteFallback.sponsorSlot?.creative)
        assertEquals(manifest.layout, incompleteFallback.layout)
        val layoutOnly = DeviceManifest(2, "screen-1", "UTC", emptyList(), null, layout = DisplayLayout.SPLIT_50_25_25)
        assertFalse(layoutOnly.canResumeOffline("screen-1", 0, now))
        assertEquals(manifest, manifestForNetworkFailure(manifest, layoutOnly, now))
        val networkFallback = manifestForNetworkFailure(manifest, layoutOnly, now.plusSeconds(60))
        assertEquals(manifest.items, networkFallback.items)
        assertEquals(manifest.layout, networkFallback.layout)
        assertEquals(layoutOnly, manifestForNetworkFailure(null, layoutOnly, now))
    }

    @Test fun processRestartUsesVerifiedCachedManifestWithoutNetworkAfterRefreshLeaseExpires() {
        val now = Instant.parse("2026-11-12T00:00:00Z")
        val creative = ManifestItem("cached-item", "campaign-fixture", "creative-fixture", CreativeType.IMAGE,
            "https://assets.example.test/fixture.png", "b".repeat(64), 20, 0, null, null, emptySet(), null, null)
        val cached = DeviceManifest(9, "screen-fixture", "UTC", listOf(creative), now.plusSeconds(600))

        // This pure policy fixture represents the Room manifest and checksum-verified
        // local file loaded by app startup after process death, with no API dependency.
        assertEquals(cached, offlineStartupPresentation(cached, "screen-fixture", 1, 0, now))
        assertTrue(offlineStartupPresentation(cached, "screen-fixture", 0, 1, now).items.isEmpty())
        assertTrue(offlineStartupPresentation(cached, "other-screen", 1, 0, now).items.isEmpty())
        assertEquals("cached-item", offlineStartupPresentation(cached, "screen-fixture", 1, 0, now.plusSeconds(10 * 60 * 60)).items.single().id)
        assertEquals("campaign-fixture", offlineStartupPresentation(cached, "screen-fixture", 1, 0, now).items.single().campaignId)
    }
}
