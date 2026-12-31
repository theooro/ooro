package com.ooro.driver

import com.ooro.link.LinkCompactSigner
import com.ooro.link.LinkJwsVerifier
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
}
