package com.ooro.screenplayer

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import com.ooro.screenplayer.model.DisplayLayout
import com.ooro.screenplayer.model.DeviceManifest

class AudiencePlaybackUiContractTest {
    @Test fun sharedAudiencePlayerHasNoConnectionBadgeAndDiagnosticsKeepStatus() {
        val source = File("src/main/java/com/ooro/screenplayer/MainActivity.kt").readText()
        val player = source.substringAfter("@Composable private fun Player(").substringBefore("@Composable private fun NewsTicker(")
        assertFalse(player.contains("PlayerStatusPill"))
        assertFalse(player.contains("OFFLINE PLAYBACK"))
        assertFalse(player.contains("SYNCED"))
        assertTrue(source.contains("StatusText(\"DEVICE\""))
        assertTrue(source.contains("StatusText(\"API\""))
        assertTrue(source.contains("StatusText(\"PAIRING\""))
    }

    @Test fun emptyManifestSelectsDedicatedFullScreenFallbackWithoutNativeMapSurface() {
        val source = File("src/main/java/com/ooro/screenplayer/MainActivity.kt").readText()
        val player = source.substringAfter("@Composable private fun Player(").substringBefore("@Composable private fun EmptyPlaybackFallback()")
        assertTrue(shouldShowFullScreenEmptyFallback(hasPrimaryCreative = false, hasSponsorCreative = false))
        assertFalse(shouldShowFullScreenEmptyFallback(hasPrimaryCreative = true, hasSponsorCreative = false))
        assertFalse(shouldShowFullScreenEmptyFallback(hasPrimaryCreative = false, hasSponsorCreative = true))
        assertTrue(player.contains("if (shouldShowFullScreenEmptyFallback"))
        assertTrue(player.contains("EmptyPlaybackFallback(emptyPlaybackMessage(manifest, verifiedAssetIds, Instant.now()))"))
        assertFalse(player.substringAfter("if (shouldShowFullScreenEmptyFallback").substringBefore("else if (").contains("NavigationPanel"))
        assertTrue(source.contains("Text(\"Screen ready\""))
        assertTrue(source.contains("Text(message,"))
        assertFalse(source.contains("Content will resume shortly"))
        assertTrue(source.contains("@Composable private fun OoroCreativePlaceholder()"))
        assertTrue(source.contains("collectAsState(initial = vm?.verifiedAssetIds?.value ?: previewVerifiedIds)"))
        val empty = DeviceManifest(1, "screen", "UTC", emptyList(), null, layout = DisplayLayout.FOUR_ZONE)
        assertTrue(empty.items.isEmpty()) // fixture is policy-only; no campaign or proof is synthesized
    }
}
