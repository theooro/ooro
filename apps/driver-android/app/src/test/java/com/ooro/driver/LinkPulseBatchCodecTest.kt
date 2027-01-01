package com.ooro.driver

import com.ooro.link.LinkDriverLocationCodec
import com.ooro.link.LinkJwsVerifier
import com.ooro.link.LinkPeerBinding
import com.ooro.link.LinkPeerJwe
import com.ooro.link.LinkPulseBatchCodec
import com.ooro.link.LinkSigningIdentity
import java.security.KeyPairGenerator
import java.security.spec.ECGenParameterSpec
import java.util.Base64
import java.util.UUID
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertThrows
import org.junit.Test

class LinkPulseBatchCodecTest {
    private fun identity(): LinkSigningIdentity {
        val pair = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()
        return LinkSigningIdentity(UUID.randomUUID().toString(), Base64.getEncoder().encodeToString(pair.public.encoded), pair.private)
    }

    @Test fun screenPulseIsSignedOriginPreservingAndBackendEncrypted() {
        val screen = identity(); val phone = identity(); val backend = identity()
        val epoch = UUID.randomUUID().toString(); val grantId = UUID.randomUUID().toString(); val now = System.currentTimeMillis()
        val grant = LinkPeerBinding(grantId, epoch, screen.keyId, phone.keyId, phone.publicSpki,
            now + 3_600_000, setOf("PULSE_BATCH"), "38000000-0000-4000-8000-000000000001", "38000000-0000-4000-8000-000000000002")
        val batchId = UUID.randomUUID().toString()
        val body = JSONObject().put("schemaVersion", 1).put("batchId", batchId)
            .put("producer", JSONObject().put("id", "screen-device-001").put("type", "SCREEN_NATIVE"))
            .put("consentVersion", 1).put("dutySessionId", UUID.randomUUID().toString()).put("shiftId", epoch)
            .put("samples", org.json.JSONArray().put(JSONObject().put("eventId", UUID.randomUUID().toString())
                .put("sequence", 0).put("signal", "LOCATION").put("observedAt", java.time.Instant.ofEpochMilli(now - 1_000).toString())
                .put("latitude", 12.9).put("longitude", 77.5).put("accuracyM", 5)))
        val message = LinkPulseBatchCodec.encode(screen, grant,
            LinkDriverLocationCodec.BackendSealingKey("backend-key-01", backend.publicSpki), UUID.randomUUID().toString(), 0, body.toString(), now)
        val envelope = LinkJwsVerifier(screen.publicSpki, screen.keyId).verify(message, "ooro-link-msg+jws")
        assertNotNull(envelope)
        assertEquals("PULSE_BATCH", envelope!!.getString("typ"))
        val sealed = LinkPeerJwe.decrypt(envelope.getString("sealed"), backend.privateKey, "backend-key-01", "ooro-link-sealed+jwe")
        val plaintext = JSONObject(String(sealed))
        assertEquals(screen.keyId, plaintext.getString("kid"))
        assertEquals(batchId, plaintext.getString("eid"))
        assertEquals("SCREEN_NATIVE", plaintext.getJSONObject("body").getJSONObject("producer").getString("type"))
        assertEquals(epoch, plaintext.getJSONObject("body").getString("shiftId"))
    }

    @Test fun screenPulseRejectsWrongAssignmentExpiredGrantAndWrongProducer() {
        val screen = identity(); val phone = identity(); val backend = identity()
        val epoch = UUID.randomUUID().toString(); val now = System.currentTimeMillis()
        val grant = LinkPeerBinding(UUID.randomUUID().toString(), epoch, screen.keyId, phone.keyId, phone.publicSpki,
            now + 3_600_000, setOf("PULSE_BATCH"), screenId = "38000000-0000-4000-8000-000000000002")
        val valid = JSONObject().put("schemaVersion", 1).put("batchId", UUID.randomUUID().toString())
            .put("producer", JSONObject().put("id", "screen-device-001").put("type", "SCREEN_NATIVE"))
            .put("shiftId", epoch).put("samples", org.json.JSONArray().put(JSONObject().put("observedAt", java.time.Instant.ofEpochMilli(now - 1_000).toString())))
        val key = LinkDriverLocationCodec.BackendSealingKey("backend-key-01", backend.publicSpki)
        assertThrows(IllegalArgumentException::class.java) {
            LinkPulseBatchCodec.encode(screen, grant, key, UUID.randomUUID().toString(), 0,
                JSONObject(valid.toString()).put("shiftId", UUID.randomUUID().toString()).toString(), now)
        }
        assertThrows(IllegalArgumentException::class.java) {
            LinkPulseBatchCodec.encode(screen, grant.copy(expiresAt = now), key, UUID.randomUUID().toString(), 0, valid.toString(), now)
        }
        assertThrows(IllegalArgumentException::class.java) {
            LinkPulseBatchCodec.encode(screen, grant, key, UUID.randomUUID().toString(), 0,
                JSONObject(valid.toString()).put("producer", JSONObject().put("id", "phone-install-001").put("type", "DRIVER_PHONE")).toString(), now)
        }
    }
}
