package com.ooro.screenplayer

import com.ooro.screenplayer.api.ManifestCodec
import com.ooro.screenplayer.model.CreativeType
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RealManifestContractTest {
    @Test
    fun parsesDatabaseGeneratedManifest() {
        // player-manifest.json is written by apps/api/src/player-manifest.integration.test.ts from a real response.
        // The variables point the same checks at a playlist taken from another database.
        val manifestPath = System.getenv("OORO_REAL_MANIFEST_PATH")?.takeIf(String::isNotBlank)
        val json = manifestPath?.let { File(it).readText() }
            ?: javaClass.classLoader!!.getResourceAsStream("player-manifest.json")!!.bufferedReader().use { it.readText() }
        val campaignId = System.getenv("OORO_REAL_CAMPAIGN_ID")?.takeIf(String::isNotBlank)
        val creativeType = System.getenv("OORO_REAL_CREATIVE_TYPE") ?: "IMAGE"

        val manifest = ManifestCodec.parse(json)
        val item = manifest.items.single { campaignId == null || it.campaignId == campaignId }

        assertEquals(CreativeType.valueOf(creativeType), item.type)
        assertTrue(item.url.isNotBlank())
        assertEquals(64, item.checksum?.length)
        assertNotNull(item.assetId)
        assertEquals("OORO Test Advertiser", item.offer.brandName)
        assertEquals("WEB PUSH TEST — 20% OFF", item.offer.offerTitle)
        assertTrue(item.offer.validQrUrl?.startsWith("http") == true)
    }
}
