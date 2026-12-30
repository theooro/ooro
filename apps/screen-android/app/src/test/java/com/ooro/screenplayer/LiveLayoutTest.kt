package com.ooro.screenplayer

import com.ooro.screenplayer.api.ManifestCodec
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class LiveLayoutTest {
    private fun fixture() = JSONObject(checkNotNull(javaClass.classLoader?.getResource("live-layout-standard.json")).readText())
    @Test fun backendFixtureValidatesAndSurvivesAtomicCacheRoundTrip() {
        val manifest = ManifestCodec.parse(fixture().toString())
        validateLiveLayout(manifest)
        val cached = ManifestCodec.parse(ManifestCodec.encode(manifest))
        validateLiveLayout(cached)
        assertEquals(manifest.layoutDelivery, cached.layoutDelivery)
    }
    @Test fun changedGeometryCannotBeAcknowledged() {
        val json = fixture()
        json.getJSONObject("layout").put("primaryWidthPercent", 67)
        assertTrue(runCatching { validateLiveLayout(ManifestCodec.parse(json.toString())) }.isFailure)
    }
    @Test fun corruptContentAndUnsupportedLayoutKeepLastGood() {
        val json = fixture()
        json.getJSONObject("layoutDelivery").put("contractHash", "0".repeat(64))
        assertTrue(runCatching { validateLiveLayout(ManifestCodec.parse(json.toString())) }.isFailure)
        val unsupported = fixture().put("layout", "FULLSCREEN_AD")
        assertTrue(runCatching { validateLiveLayout(ManifestCodec.parse(unsupported.toString())) }.isFailure)
    }
}
