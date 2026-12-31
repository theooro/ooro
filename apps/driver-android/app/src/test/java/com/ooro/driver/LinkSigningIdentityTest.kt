package com.ooro.driver

import com.ooro.link.LinkCompactSigner
import com.ooro.link.LinkJwsVerifier
import com.ooro.link.LinkPeerAuthorization
import com.ooro.link.LinkSigningIdentity
import java.security.KeyPairGenerator
import java.security.spec.ECGenParameterSpec
import java.util.Base64
import java.util.UUID
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertNotNull
import org.junit.Test

class LinkSigningIdentityTest {
    private fun pair() = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()

    @Test fun enrollmentProofUsesExpectedCompactEs256Contract() {
        val key = pair(); val id = UUID.randomUUID().toString()
        val token = LinkCompactSigner.sign(JSONObject().put("v", 1).put("kid", id).put("deviceBinding", "install-identity-123"), key.private, "ooro-link-key+jws", id)
        val verifier = LinkJwsVerifier(Base64.getEncoder().encodeToString(key.public.encoded), id)

        val verified = verifier.verify(token, "ooro-link-key+jws")
        assertNotNull(verified)
        assertEquals(id, verified!!.getString("kid"))
        assertEquals("install-identity-123", verified.getString("deviceBinding"))
        assertNull(verifier.verify(token, "ooro-link-peer+jws"))
    }

    @Test fun grantChallengeProofIsBoundToNonceEpochAndBothKeys() {
        val key = pair(); val id = UUID.randomUUID().toString(); val peer = UUID.randomUUID().toString()
        val grant = UUID.randomUUID().toString(); val epoch = UUID.randomUUID().toString(); val nonce = UUID.randomUUID().toString()
        val payload = JSONObject().put("v", 1).put("gid", grant).put("epoch", epoch).put("nonce", nonce)
            .put("local", id).put("peer", peer).put("exp", 1_800_000_000_000L)
        val token = LinkCompactSigner.sign(payload, key.private, "ooro-link-peer+jws", id)

        val verified = LinkJwsVerifier(Base64.getEncoder().encodeToString(key.public.encoded), id).verify(token, "ooro-link-peer+jws")
        assertNotNull(verified)
        assertEquals(grant, verified!!.getString("gid"))
        assertEquals(epoch, verified.getString("epoch"))
        assertEquals(nonce, verified.getString("nonce"))
        assertEquals(id, verified.getString("local"))
        assertEquals(peer, verified.getString("peer"))
    }

    @Test fun httpsGrantBootstrapBindsTheLocalHardwareKeyAndAssignment() {
        val phone = pair(); val screen = pair(); val backend = pair()
        val phoneId = UUID.randomUUID().toString(); val screenId = UUID.randomUUID().toString()
        val grantId = UUID.randomUUID().toString(); val epoch = UUID.randomUUID().toString()
        val now = System.currentTimeMillis()
        val backendKid = "backend-key-thumbprint"
        val grant = JSONObject().put("v", 1).put("gid", grantId).put("epoch", epoch).put("sid", epoch)
            .put("driver", UUID.randomUUID().toString()).put("screen", UUID.randomUUID().toString())
            .put("phoneKey", JSONObject().put("kid", phoneId).put("spki", Base64.getEncoder().encodeToString(phone.public.encoded)))
            .put("screenKey", JSONObject().put("kid", screenId).put("spki", Base64.getEncoder().encodeToString(screen.public.encoded)))
            .put("types", org.json.JSONArray(listOf("DRIVER_LOCATION"))).put("iat", now - 1)
            .put("exp", now + 60_000).put("locationExp", now + 20_000).put("maxMessages", 100).put("maxBytes", 4096)
        val token = LinkCompactSigner.sign(grant, backend.private, "ooro-link-grant+jws", backendKid)
        val localSpki = Base64.getEncoder().encodeToString(phone.public.encoded)
        val authorization = LinkPeerAuthorization(Base64.getEncoder().encodeToString(backend.public.encoded), backendKid, phoneId, localSpki)
        val binding = authorization.bootstrapForOrigin(token, epoch, now, clockTrusted = true)

        assertNotNull(binding)
        assertEquals(grantId, binding!!.grantId)
        assertEquals(screenId, binding.peerKeyId)
        assertEquals(epoch, binding.assignmentEpoch)
        assertEquals(null, LinkPeerAuthorization(Base64.getEncoder().encodeToString(backend.public.encoded),
            backendKid, phoneId, Base64.getEncoder().encodeToString(screen.public.encoded))
            .bootstrapForOrigin(token, epoch, now, clockTrusted = true))
    }

    @Test fun mutualChallengeResponseVerifiesTheRemoteSignerAndLocalRecipient() {
        val phonePair = pair(); val screenPair = pair(); val backend = pair()
        val phoneId = UUID.randomUUID().toString(); val screenId = UUID.randomUUID().toString()
        val grantId = UUID.randomUUID().toString(); val epoch = UUID.randomUUID().toString()
        val backendKid = "backend-key-thumbprint"
        val now = System.currentTimeMillis()
        val phoneSpki = Base64.getEncoder().encodeToString(phonePair.public.encoded)
        val screenSpki = Base64.getEncoder().encodeToString(screenPair.public.encoded)
        val phone = LinkSigningIdentity(phoneId, phoneSpki, phonePair.private)
        val screen = LinkSigningIdentity(screenId, screenSpki, screenPair.private)
        val grant = JSONObject().put("v", 1).put("gid", grantId).put("epoch", epoch).put("sid", epoch)
            .put("driver", UUID.randomUUID().toString()).put("screen", UUID.randomUUID().toString())
            .put("phoneKey", JSONObject().put("kid", phoneId).put("spki", phoneSpki))
            .put("screenKey", JSONObject().put("kid", screenId).put("spki", screenSpki))
            .put("types", org.json.JSONArray(listOf("DRIVER_LOCATION"))).put("iat", now - 1)
            .put("exp", now + 60_000).put("locationExp", now + 20_000).put("maxMessages", 100).put("maxBytes", 4096)
        val grantToken = LinkCompactSigner.sign(grant, backend.private, "ooro-link-grant+jws", backendKid)
        val backendSpki = Base64.getEncoder().encodeToString(backend.public.encoded)
        val phoneAuthorization = LinkPeerAuthorization(backendSpki, backendKid, phoneId, phoneSpki)
        val screenAuthorization = LinkPeerAuthorization(backendSpki, backendKid, screenId, screenSpki)

        val phoneChallenge = phoneAuthorization.challenge(now)
        val screenProof = screen.peerChallengeProof(grantId, epoch, phoneChallenge.nonce, screenId, phoneId, phoneChallenge.expiresAt)
        val phoneBinding = phoneAuthorization.authorize(grantToken, screenProof, screenId, epoch, now, clockTrusted = true)
        assertNotNull(phoneBinding)
        assertEquals(screenId, phoneBinding!!.peerKeyId)

        val screenChallenge = screenAuthorization.challenge(now)
        val phoneProof = phone.peerChallengeProof(grantId, epoch, screenChallenge.nonce, phoneId, screenId, screenChallenge.expiresAt)
        val screenBinding = screenAuthorization.authorize(grantToken, phoneProof, phoneId, epoch, now, clockTrusted = true)
        assertNotNull(screenBinding)
        assertEquals(phoneId, screenBinding!!.peerKeyId)
    }
}
