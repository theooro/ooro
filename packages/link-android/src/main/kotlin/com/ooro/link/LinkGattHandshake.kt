package com.ooro.link

import org.json.JSONObject
import java.util.UUID

/** Mutual grant-bound identity proof exchanged after GATT discovery and before any payload transfer. */
class LinkGattHandshake private constructor(
    private val identity: LinkSigningIdentity,
    private val signingSpki: String,
    private val signingKid: String,
    private val role: Role,
    private val grantLookup: ((phoneKeyId: String, assignmentEpoch: String) -> String?)?,
    private var grantToken: String?,
    private var binding: LinkPeerBinding?,
    private var authorization: LinkPeerAuthorization?,
) {
    enum class Role { PHONE, SCREEN }
    enum class State { NEW, WAITING_FOR_CHALLENGE, WAITING_FOR_PROOF, WAITING_FOR_ACK, AUTHENTICATED, FAILED }

    @Volatile var state: State = State.NEW
        private set
    val peerBinding: LinkPeerBinding? get() = binding?.takeIf { state == State.AUTHENTICATED }
    private var phoneChallenge: LinkPeerAuthorization.Challenge? = null
    private var screenChallenge: LinkPeerAuthorization.Challenge? = null

    /** Phone sends this only after the GATT notification channel is subscribed. */
    @Synchronized fun begin(now: Long, clockTrusted: Boolean): String? {
        if (role != Role.PHONE || state != State.NEW) return fail()
        val current = binding ?: return fail()
        if (!clockTrusted || now < 0 || now >= current.expiresAt || current.localKeyId != identity.keyId) return fail()
        val challenge = authorization?.challenge(now) ?: return fail()
        phoneChallenge = challenge
        state = State.WAITING_FOR_CHALLENGE
        return JSONObject().put("v", 1).put("typ", HELLO).put("grantId", current.grantId)
            .put("assignmentEpoch", current.assignmentEpoch).put("phoneKeyId", current.localKeyId)
            .put("nonce", challenge.nonce).put("expiresAt", challenge.expiresAt).toString()
    }

    /** Returns the next compact control packet, or null when the exchange is complete or refused. */
    @Synchronized fun receive(packet: String, now: Long, clockTrusted: Boolean): String? = try {
        require(clockTrusted && now >= 0 && packet.length in 2..MAX_CONTROL_CHARS)
        val value = JSONObject(packet)
        when (role) {
            Role.PHONE -> receiveAtPhone(value, now)
            Role.SCREEN -> receiveAtScreen(value, now)
        }
    } catch (_: Exception) {
        state = State.FAILED
        null
    }

    private fun receiveAtPhone(value: JSONObject, now: Long): String? {
        val current = binding ?: return fail()
        val token = grantToken ?: return fail()
        return when (state) {
            State.WAITING_FOR_CHALLENGE -> {
                requireFields(value, setOf("v", "typ", "grantId", "assignmentEpoch", "nonce", "expiresAt", "proof"))
                require(value.getInt("v") == 1 && value.getString("typ") == CHALLENGE)
                require(value.getString("grantId") == current.grantId && value.getString("assignmentEpoch") == current.assignmentEpoch)
                val nonce = value.getString("nonce").also { UUID.fromString(it) }
                val expires = value.getLong("expiresAt")
                require(expires in (now + 1)..minOf(current.expiresAt, now + CHALLENGE_WINDOW_MILLIS))
                val verified = authorization?.authorize(token, value.getString("proof"), current.peerKeyId,
                    current.assignmentEpoch, now, clockTrusted = true) ?: return fail()
                require(verified.grantId == current.grantId && verified.peerSpki == current.peerSpki)
                screenChallenge = LinkPeerAuthorization.Challenge(nonce, expires)
                state = State.WAITING_FOR_ACK
                JSONObject().put("v", 1).put("typ", PROOF).put("grantId", current.grantId)
                    .put("assignmentEpoch", current.assignmentEpoch)
                    .put("proof", identity.peerChallengeProof(current.grantId, current.assignmentEpoch, nonce,
                        identity.keyId, current.peerKeyId, expires)).toString()
            }
            State.WAITING_FOR_ACK -> {
                requireFields(value, setOf("v", "typ", "grantId", "assignmentEpoch", "nonce", "proof"))
                require(value.getInt("v") == 1 && value.getString("typ") == ACK)
                require(value.getString("grantId") == current.grantId && value.getString("assignmentEpoch") == current.assignmentEpoch)
                val challenge = screenChallenge ?: return fail()
                require(value.getString("nonce") == challenge.nonce)
                val proof = LinkJwsVerifier(current.peerSpki, current.peerKeyId).verify(value.getString("proof"), "ooro-link-peer+jws")
                    ?: return fail()
                require(proof.getInt("v") == 1 && proof.getBoolean("ack"))
                require(proof.getString("gid") == current.grantId && proof.getString("epoch") == current.assignmentEpoch)
                require(proof.getString("nonce") == challenge.nonce && proof.getString("local") == current.peerKeyId)
                require(proof.getString("peer") == identity.keyId && proof.getLong("exp") in (now + 1)..challenge.expiresAt)
                state = State.AUTHENTICATED
                null
            }
            else -> fail()
        }
    }

    private fun receiveAtScreen(value: JSONObject, now: Long): String? {
        return when (state) {
            State.NEW -> {
                requireFields(value, setOf("v", "typ", "grantId", "assignmentEpoch", "phoneKeyId", "nonce", "expiresAt"))
                require(value.getInt("v") == 1 && value.getString("typ") == HELLO)
                val grantId = value.getString("grantId").also { UUID.fromString(it) }
                val epoch = value.getString("assignmentEpoch").also { UUID.fromString(it) }
                val phoneKeyId = value.getString("phoneKeyId").also { UUID.fromString(it) }
                val phoneNonce = value.getString("nonce").also { UUID.fromString(it) }
                val phoneExpiry = value.getLong("expiresAt")
                require(phoneExpiry in (now + 1)..(now + CHALLENGE_WINDOW_MILLIS))
                val token = grantLookup?.invoke(phoneKeyId, epoch) ?: return fail()
                val verifier = LinkPeerAuthorization(signingSpki, signingKid, identity.keyId, identity.publicSpki)
                val grant = verifier.bootstrapForOrigin(token, epoch, now, clockTrusted = true) ?: return fail()
                require(grant.grantId == grantId && grant.peerKeyId == phoneKeyId && grant.localKeyId == identity.keyId)
                grantToken = token
                binding = grant
                authorization = verifier
                val challenge = verifier.challenge(now)
                screenChallenge = challenge
                val proofExpires = minOf(phoneExpiry, grant.expiresAt)
                state = State.WAITING_FOR_PROOF
                JSONObject().put("v", 1).put("typ", CHALLENGE).put("grantId", grant.grantId)
                    .put("assignmentEpoch", grant.assignmentEpoch).put("nonce", challenge.nonce)
                    .put("expiresAt", challenge.expiresAt)
                    .put("proof", identity.peerChallengeProof(grant.grantId, grant.assignmentEpoch, phoneNonce,
                        identity.keyId, grant.peerKeyId, proofExpires)).toString()
            }
            State.WAITING_FOR_PROOF -> {
                requireFields(value, setOf("v", "typ", "grantId", "assignmentEpoch", "proof"))
                val current = binding ?: return fail()
                val token = grantToken ?: return fail()
                require(value.getInt("v") == 1 && value.getString("typ") == PROOF)
                require(value.getString("grantId") == current.grantId && value.getString("assignmentEpoch") == current.assignmentEpoch)
                authorization?.authorize(token, value.getString("proof"), current.peerKeyId,
                    current.assignmentEpoch, now, clockTrusted = true) ?: return fail()
                val challenge = screenChallenge ?: return fail()
                val ack = LinkCompactSigner.sign(JSONObject().put("v", 1).put("gid", current.grantId)
                    .put("epoch", current.assignmentEpoch).put("nonce", challenge.nonce).put("local", identity.keyId)
                    .put("peer", current.peerKeyId).put("exp", challenge.expiresAt).put("ack", true),
                    identity.privateKey, "ooro-link-peer+jws", identity.keyId)
                state = State.AUTHENTICATED
                JSONObject().put("v", 1).put("typ", ACK).put("grantId", current.grantId)
                    .put("assignmentEpoch", current.assignmentEpoch).put("nonce", challenge.nonce).put("proof", ack).toString()
            }
            else -> fail()
        }
    }

    private fun requireFields(value: JSONObject, expected: Set<String>) {
        require(value.keys().asSequence().toSet() == expected)
    }

    private fun fail(): Nothing? { state = State.FAILED; return null }

    companion object {
        private const val HELLO = "HELLO"
        private const val CHALLENGE = "CHALLENGE"
        private const val PROOF = "PROOF"
        private const val ACK = "ACK"
        private const val MAX_CONTROL_CHARS = 4096
        private const val CHALLENGE_WINDOW_MILLIS = 30_000L

        fun phone(identity: LinkSigningIdentity, signingSpki: String, signingKid: String,
                  grantToken: String, binding: LinkPeerBinding): LinkGattHandshake =
            LinkGattHandshake(identity, signingSpki, signingKid, Role.PHONE, null, grantToken, binding,
                LinkPeerAuthorization(signingSpki, signingKid, identity.keyId, identity.publicSpki))

        fun screen(identity: LinkSigningIdentity, signingSpki: String, signingKid: String,
                   grantLookup: (phoneKeyId: String, assignmentEpoch: String) -> String?): LinkGattHandshake =
            LinkGattHandshake(identity, signingSpki, signingKid, Role.SCREEN, grantLookup, null, null, null)
    }
}
