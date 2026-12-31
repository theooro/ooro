package com.ooro.link

import org.json.JSONObject
import java.nio.charset.StandardCharsets
import java.time.Instant
import java.util.UUID

/** A phone observation carried by Link. It is not native screen telemetry or playback proof. */
data class LinkDriverLocation(
    val eventId: String,
    val driverId: String,
    val installationId: String,
    val screenId: String,
    val shiftId: String,
    val assignmentEpoch: String,
    val observedAtMillis: Long,
    val latitude: Double,
    val longitude: Double,
    val accuracyMeters: Double,
    val speedMetersPerSecond: Double?,
    val bearingDegrees: Double?,
    val source: Source,
    val sourceSequence: Long,
) {
    enum class Source { FUSED_HIGH_ACCURACY, ANDROID_GNSS }

    fun live(nowMillis: Long): Boolean = nowMillis >= observedAtMillis &&
        nowMillis - observedAtMillis <= LIVE_LEASE_MILLIS && accuracyMeters <= LIVE_MAX_ACCURACY_METERS

    companion object {
        const val LIVE_LEASE_MILLIS = 15_000L
        const val LIVE_MAX_ACCURACY_METERS = 100.0
    }
}

/** Both ciphertexts contain the same signed-origin body; peers cannot alter the HTTPS copy. */
object LinkDriverLocationCodec {
    data class BackendSealingKey(val kid: String, val spki: String)

    fun encode(
        identity: LinkSigningIdentity,
        grant: LinkPeerBinding,
        backendKey: BackendSealingKey,
        bootId: String,
        location: LinkDriverLocation,
        nowMillis: Long,
    ): String {
        validateOrigin(identity, grant, location, nowMillis)
        UUID.fromString(bootId)
        require(backendKey.kid.length in 8..128)
        require(grant.allowedTypes.contains("DRIVER_LOCATION"))
        val body = locationBody(location)
        val sealedBody = JSONObject().put("eid", location.eventId).put("kid", identity.keyId)
            .put("typ", "DRIVER_LOCATION").put("body", body)
            .toString().toByteArray(StandardCharsets.UTF_8)
        val backendSealed = LinkPeerJwe.encrypt(sealedBody, backendKey.spki, backendKey.kid, "ooro-link-sealed+jwe")
        val screenSealed = LinkPeerJwe.encrypt(sealedBody, grant.peerSpki, grant.peerKeyId, "ooro-link-peer+jwe")
        val payload = JSONObject().put("v", 1).put("eid", location.eventId).put("typ", "DRIVER_LOCATION")
            .put("obs", location.observedAtMillis).put("locationExp", grant.locationAuthorizationExpiresAt)
            .put("exp", minOf(grant.expiresAt,
                grant.locationAuthorizationExpiresAt, location.observedAtMillis + LinkDriverLocation.LIVE_LEASE_MILLIS))
            .put("seq", location.sourceSequence).put("boot", bootId).put("gid", grant.grantId)
            .put("sealed", backendSealed).put("peerSealed", screenSealed)
        return LinkCompactSigner.sign(payload, identity.privateKey, "ooro-link-msg+jws", identity.keyId)
    }

    /** Returns only a fresh, quality-qualified position for screen positioning. */
    fun decodeForScreen(
        identity: LinkSigningIdentity,
        grant: LinkPeerBinding,
        message: String,
        nowMillis: Long,
    ): LinkDriverLocation? = runCatching {
        require(identity.keyId == grant.localKeyId && grant.allowedTypes.contains("DRIVER_LOCATION"))
        val outer = LinkJwsVerifier(grant.peerSpki, grant.peerKeyId).verify(message, "ooro-link-msg+jws")
            ?: throw IllegalArgumentException("Untrusted Link origin")
        require(outer.keys().asSequence().toSet() == setOf("v", "eid", "typ", "obs", "exp", "seq", "boot", "gid", "locationExp", "sealed", "peerSealed"))
        require(outer.getInt("v") == 1 && outer.getString("typ") == "DRIVER_LOCATION")
        require(outer.getString("gid") == grant.grantId && outer.getLong("exp") <= grant.expiresAt &&
            outer.getLong("locationExp") == grant.locationAuthorizationExpiresAt &&
            outer.getLong("exp") <= grant.locationAuthorizationExpiresAt && nowMillis < grant.locationAuthorizationExpiresAt)
        require(outer.getLong("exp") > nowMillis && outer.getLong("obs") <= nowMillis)
        val eventId = outer.getString("eid").also { UUID.fromString(it) }
        UUID.fromString(outer.getString("boot"))
        val sequence = outer.getLong("seq").also { require(it >= 0) }
        val sealed = LinkPeerJwe.decrypt(outer.getString("peerSealed"), identity.privateKey,
            identity.keyId, "ooro-link-peer+jwe")
        val origin = JSONObject(String(sealed, StandardCharsets.UTF_8))
        require(origin.keys().asSequence().toSet() == setOf("eid", "kid", "typ", "body"))
        require(origin.getString("eid") == eventId && origin.getString("kid") == grant.peerKeyId && origin.getString("typ") == "DRIVER_LOCATION")
        val body = origin.getJSONObject("body")
        val decoded = LinkDriverLocation(
            eventId, body.getString("driverId"), body.getString("installationId"), body.getString("displayId"),
            body.getString("shiftId"), body.getString("assignmentEpoch"), Instant.parse(body.getString("observedAt")).toEpochMilli(),
            body.getDouble("latitude"), body.getDouble("longitude"), body.getDouble("accuracyM"),
            if (body.has("speedMps")) body.getDouble("speedMps") else null,
            if (body.has("bearingDegrees")) body.getDouble("bearingDegrees") else null,
            LinkDriverLocation.Source.valueOf(body.getString("source")), body.getLong("sourceSequence"),
        )
        require(decoded.observedAtMillis == outer.getLong("obs") && decoded.sourceSequence == sequence)
        require(grant.driverId == null || decoded.driverId == grant.driverId)
        require(grant.screenId == null || decoded.screenId == grant.screenId)
        require(decoded.assignmentEpoch == grant.assignmentEpoch && decoded.shiftId == grant.assignmentEpoch)
        validateCoordinates(decoded)
        decoded.takeIf { it.live(nowMillis) }
    }.getOrNull()

    private fun validateOrigin(identity: LinkSigningIdentity, grant: LinkPeerBinding,
        location: LinkDriverLocation, nowMillis: Long) {
        require(identity.keyId == grant.localKeyId && grant.driverId != null && grant.screenId != null)
        require(nowMillis < grant.locationAuthorizationExpiresAt)
        require(location.driverId == grant.driverId && location.screenId == grant.screenId)
        require(location.shiftId == grant.assignmentEpoch && location.assignmentEpoch == grant.assignmentEpoch)
        require(location.installationId.length in 8..160)
        require(location.observedAtMillis in 0..nowMillis && nowMillis - location.observedAtMillis <= LinkDriverLocation.LIVE_LEASE_MILLIS)
        require(location.accuracyMeters.isFinite() && location.accuracyMeters in 0.0..5_000.0)
        require(location.sourceSequence >= 0)
        validateCoordinates(location)
        location.speedMetersPerSecond?.let { require(it.isFinite() && it in 0.0..100.0) }
        location.bearingDegrees?.let { require(it.isFinite() && it >= 0.0 && it < 360.0) }
    }

    private fun validateCoordinates(location: LinkDriverLocation) {
        UUID.fromString(location.eventId); UUID.fromString(location.driverId); UUID.fromString(location.screenId)
        UUID.fromString(location.shiftId); UUID.fromString(location.assignmentEpoch)
        require(location.latitude.isFinite() && location.latitude in -90.0..90.0)
        require(location.longitude.isFinite() && location.longitude in -180.0..180.0)
        require(location.accuracyMeters.isFinite() && location.accuracyMeters in 0.0..5_000.0)
    }

    private fun locationBody(value: LinkDriverLocation) = JSONObject().put("schemaVersion", 1)
        .put("producer", JSONObject().put("id", value.installationId).put("type", "DRIVER_PHONE"))
        .put("driverId", value.driverId).put("installationId", value.installationId)
        .put("displayId", value.screenId).put("shiftId", value.shiftId).put("assignmentEpoch", value.assignmentEpoch)
        .put("observedAt", Instant.ofEpochMilli(value.observedAtMillis).toString())
        .put("latitude", value.latitude).put("longitude", value.longitude).put("accuracyM", value.accuracyMeters)
        .also { body ->
            value.speedMetersPerSecond?.let { body.put("speedMps", it) }
            value.bearingDegrees?.let { body.put("bearingDegrees", it) }
        }
        .put("source", value.source.name).put("sourceSequence", value.sourceSequence)
}
