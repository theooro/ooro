package com.ooro.screenplayer

import com.ooro.screenplayer.model.DeviceManifest
import com.ooro.screenplayer.model.DisplayLayout
import org.json.JSONObject
import java.security.MessageDigest

/** Only the already implemented Standard V3 renderer is eligible for live delivery. */
internal fun validateLiveLayout(manifest: DeviceManifest) {
    val raw = manifest.layoutDelivery ?: return
    val delivery = JSONObject(raw)
    require(delivery.getString("assignmentId").isNotBlank() && delivery.getString("revisionId").isNotBlank())
    val text = delivery.getString("contractJson")
    val hash = MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
    require(hash == delivery.getString("contractHash"))
    val contract = JSONObject(text)
    require(contract.getInt("contractVersion") == 1 && contract.getString("mode") == "STANDARD" && contract.getString("preset") == "OORO_STANDARD_V3")
    require(contract.getJSONObject("target").getInt("width") == 1280 && contract.getJSONObject("target").getInt("height") == 720)
    val expected = listOf(
        "MAIN_AD" to listOf(0.0, 0.0, .8, .85), "SPONSORED_AD" to listOf(0.0, .85, .8, .15),
        "QR_OFFER" to listOf(.8, 0.0, .2, .5), "NAVIGATION_MAP" to listOf(.8, .5, .2, .5))
    val zones = contract.getJSONArray("zones")
    require(zones.length() == expected.size)
    expected.forEachIndexed { index, (type, bounds) ->
        val zone = zones.getJSONObject(index)
        require(zone.getString("type") == type && zone.getBoolean("visible") && zone.getInt("zIndex") == index)
        require(zone.getString("fit") == "FIT" && zone.getJSONObject("contentBinding").getString("kind") == "NONE" && !zone.has("rotation"))
        val geometry = zone.getJSONObject("geometry")
        listOf("x","y","width","height").forEachIndexed { n, key -> require(geometry.getDouble(key) == bounds[n]) }
    }
    require(manifest.layout == DisplayLayout.FOUR_ZONE && manifest.layoutContractVersion == 3)
    require(manifest.layoutConfig.primaryWidthPercent == 80 && manifest.layoutConfig.adHeightPercent == 85 && manifest.layoutConfig.qrHeightPercent == 50)
}
