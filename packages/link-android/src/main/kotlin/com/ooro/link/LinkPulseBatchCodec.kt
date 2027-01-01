package com.ooro.link

import org.json.JSONObject
import java.nio.charset.StandardCharsets
import java.time.Instant
import java.util.UUID

/** Screen-originated optional telemetry keeps its producer identity and is encrypted only to the API. */
object LinkPulseBatchCodec {
    private const val MESSAGE_TTL_MILLIS = 60 * 60_000L

    fun encode(
        identity: LinkSigningIdentity,
        grant: LinkPeerBinding,
        backendKey: LinkDriverLocationCodec.BackendSealingKey,
        bootId: String,
        sequence: Long,
        payload: String,
        nowMillis: Long,
    ): String {
        require(grant.localKeyId == identity.keyId && grant.screenId != null)
        require("PULSE_BATCH" in grant.allowedTypes && nowMillis < grant.expiresAt)
        require(sequence >= 0)
        UUID.fromString(bootId)
        val body = JSONObject(payload)
        val eventId = body.getString("batchId").also { UUID.fromString(it) }
        require(body.getInt("schemaVersion") == 1)
        val producer = body.getJSONObject("producer")
        require(producer.getString("type") == "SCREEN_NATIVE")
        require(producer.getString("id").length in 8..160)
        require(body.getString("shiftId") == grant.assignmentEpoch)
        val samples = body.getJSONArray("samples")
        require(samples.length() in 1..20)
        val observedAt = (0 until samples.length()).minOf { index ->
            Instant.parse(samples.getJSONObject(index).getString("observedAt")).toEpochMilli()
        }
        require(observedAt in 0..nowMillis)
        val expiresAt = minOf(grant.expiresAt, observedAt + MESSAGE_TTL_MILLIS)
        require(expiresAt > nowMillis) { "The queued Pulse batch outlived its Link grant" }
        val sealedBody = JSONObject().put("eid", eventId).put("kid", identity.keyId)
            .put("typ", "PULSE_BATCH").put("body", body).toString().toByteArray(StandardCharsets.UTF_8)
        val sealed = LinkPeerJwe.encrypt(sealedBody, backendKey.spki, backendKey.kid, "ooro-link-sealed+jwe")
        val envelope = JSONObject().put("v", 1).put("eid", eventId).put("typ", "PULSE_BATCH")
            .put("obs", observedAt).put("exp", expiresAt).put("seq", sequence).put("boot", bootId)
            .put("gid", grant.grantId).put("sealed", sealed)
        return LinkCompactSigner.sign(envelope, identity.privateKey, "ooro-link-msg+jws", identity.keyId)
    }
}
