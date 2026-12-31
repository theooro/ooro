package com.ooro.link

import org.json.JSONObject
import java.util.UUID

/** Verified authorization is separate from radio connectivity; a nearby BLE address grants nothing. */
data class LinkPeerBinding internal constructor(
    val grantId: String,
    val assignmentEpoch: String,
    val localKeyId: String,
    val peerKeyId: String,
    val peerSpki: String,
    val expiresAt: Long,
    val allowedTypes: Set<String>,
    val driverId: String? = null,
    val screenId: String? = null,
)

/** Uses a backend key pinned over the authenticated HTTPS configuration endpoint. */
class LinkPeerAuthorization(signingSpki: String, signingKid: String, private val localKeyId: String,
    private val localSpki: String? = null) {
    data class Challenge(val nonce: String, val expiresAt: Long)
    private val backend = LinkJwsVerifier(signingSpki, signingKid)
    private var outstanding: Challenge? = null

    @Synchronized fun challenge(now: Long): Challenge {
        require(now >= 0)
        return Challenge(UUID.randomUUID().toString(), now + 30_000).also { outstanding = it }
    }

    /** Proof is signed by the grant's expected peer key and bound to this one-use local challenge. */
    @Synchronized fun authorize(
        grantToken: String, peerProof: String, expectedPeerKeyId: String, expectedEpoch: String,
        now: Long, clockTrusted: Boolean,
    ): LinkPeerBinding? = runCatching {
        require(clockTrusted && now >= 0)
        val challenge = outstanding ?: return null
        require(now < challenge.expiresAt)
        val grant = backend.verify(grantToken, "ooro-link-grant+jws") ?: return null
        require(grant.getInt("v") == 1)
        val grantId = grant.getString("gid").also { UUID.fromString(it) }
        val epoch = grant.getString("epoch").also { UUID.fromString(it) }
        require(epoch == expectedEpoch && grant.getString("sid") == epoch)
        val issued = grant.getLong("iat")
        val expires = grant.getLong("exp")
        require(issued <= now && expires > now && expires - issued <= 3_600_000)
        val phone = grant.getJSONObject("phoneKey")
        val screen = grant.getJSONObject("screenKey")
        val own = listOf(phone, screen).single { it.getString("kid") == localKeyId }
        val peer = listOf(phone, screen).single { it.getString("kid") != own.getString("kid") }
        require(localSpki == null || own.getString("spki") == localSpki)
        require(peer.getString("kid") == expectedPeerKeyId)
        val allowed = grant.getJSONArray("types").let { array -> (0 until array.length()).map { array.getString(it) }.toSet() }
        require(allowed.isNotEmpty() && allowed.all { it in setOf("HEARTBEAT", "PULSE_BATCH", "DRIVER_LOCATION") })
        require(grant.getInt("maxMessages") in 1..1000 && grant.getInt("maxBytes") in 1..4 * 1024 * 1024)
        val verifier = LinkJwsVerifier(peer.getString("spki"), expectedPeerKeyId)
        val proof = verifier.verify(peerProof, "ooro-link-peer+jws") ?: return null
        require(proof.getInt("v") == 1 && proof.getString("gid") == grantId)
        require(proof.getString("epoch") == epoch && proof.getString("nonce") == challenge.nonce)
        // The proof is signed by the remote peer: its local id is the expected peer,
        // and the opposite id must be this verifier's local key.
        require(proof.getString("local") == expectedPeerKeyId && proof.getString("peer") == localKeyId)
        require(proof.getLong("exp") in (now + 1)..challenge.expiresAt)
        outstanding = null
        LinkPeerBinding(grantId, epoch, localKeyId, expectedPeerKeyId, peer.getString("spki"), expires, allowed,
            grant.getString("driver"), grant.getString("screen"))
    }.getOrNull()

    /** Verifies a server-issued grant for origin signing/HTTPS. This does not authorize a GATT peer. */
    fun bootstrapForOrigin(grantToken: String, expectedEpoch: String, now: Long, clockTrusted: Boolean): LinkPeerBinding? = runCatching {
        require(clockTrusted && now >= 0)
        val grant = backend.verify(grantToken, "ooro-link-grant+jws") ?: return null
        require(grant.getInt("v") == 1)
        val grantId = grant.getString("gid").also { UUID.fromString(it) }
        val epoch = grant.getString("epoch").also { UUID.fromString(it) }
        require(epoch == expectedEpoch && grant.getString("sid") == epoch)
        val issued = grant.getLong("iat")
        val expires = grant.getLong("exp")
        require(issued <= now && expires > now && expires - issued <= 3_600_000)
        val phone = grant.getJSONObject("phoneKey")
        val screen = grant.getJSONObject("screenKey")
        val own = listOf(phone, screen).single { it.getString("kid") == localKeyId }
        val peer = listOf(phone, screen).single { it.getString("kid") != localKeyId }
        require(localSpki != null && own.getString("spki") == localSpki)
        val allowed = grant.getJSONArray("types").let { array -> (0 until array.length()).map { array.getString(it) }.toSet() }
        require(allowed.isNotEmpty() && allowed.all { it in setOf("HEARTBEAT", "PULSE_BATCH", "DRIVER_LOCATION") })
        require(grant.getInt("maxMessages") in 1..1000 && grant.getInt("maxBytes") in 1..4 * 1024 * 1024)
        LinkPeerBinding(grantId, epoch, localKeyId, peer.getString("kid"), peer.getString("spki"), expires,
            allowed, grant.getString("driver"), grant.getString("screen"))
    }.getOrNull()

    @Synchronized fun cancel() { outstanding = null }
}
