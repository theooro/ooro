package com.ooro.driver

import com.ooro.link.LinkDriverLocation
import com.ooro.link.LinkDriverLocationCodec
import com.ooro.link.LinkPeerBinding
import com.ooro.link.LinkSigningIdentity
import com.ooro.link.LinkPeerJwe
import java.security.KeyPairGenerator
import java.security.spec.ECGenParameterSpec
import java.util.Base64
import java.util.UUID
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

class LinkDriverLocationTest {
    private fun identity(): LinkSigningIdentity {
        val pair = KeyPairGenerator.getInstance("EC").apply {
            initialize(ECGenParameterSpec("secp256r1"))
        }.generateKeyPair()
        return LinkSigningIdentity(UUID.randomUUID().toString(), Base64.getEncoder().encodeToString(pair.public.encoded), pair.private)
    }

    private val now = 1_800_000_000_000L

    private fun location(shift: String, accuracy: Double = 12.0, observedAt: Long = now - 1000) =
        LinkDriverLocation(UUID.randomUUID().toString(), DRIVER, "driver-install-123", SCREEN, shift, shift,
            observedAt, 12.9716, 77.5946, accuracy, 3.0, 90.0,
            LinkDriverLocation.Source.FUSED_HIGH_ACCURACY, 7)

    @Test fun driverLocationIsSignedBoundToAssignmentAndEncryptedForBothRecipients() {
        val phone = identity(); val screen = identity(); val backend = identity()
        val shift = UUID.randomUUID().toString(); val grantId = UUID.randomUUID().toString(); val boot = UUID.randomUUID().toString()
        val phoneGrant = LinkPeerBinding(grantId, shift, phone.keyId, screen.keyId, screen.publicSpki,
            now + 300_000, setOf("DRIVER_LOCATION"), DRIVER, SCREEN)
        val screenGrant = LinkPeerBinding(grantId, shift, screen.keyId, phone.keyId, phone.publicSpki,
            now + 300_000, setOf("DRIVER_LOCATION"), DRIVER, SCREEN)
        val fix = location(shift)
        val message = LinkDriverLocationCodec.encode(phone, phoneGrant,
            LinkDriverLocationCodec.BackendSealingKey("backend-key-thumbprint", backend.publicSpki), boot, fix, now)

        assertEquals(fix, LinkDriverLocationCodec.decodeForScreen(screen, screenGrant, message, now))
        val payload = JSONObject(String(Base64.getUrlDecoder().decode(message.split('.')[1])))
        val backendSealed = LinkPeerJwe.decrypt(payload.getString("sealed"), backend.privateKey,
            "backend-key-thumbprint", "ooro-link-sealed+jwe")
        val peerSealed = LinkPeerJwe.decrypt(payload.getString("peerSealed"), screen.privateKey,
            screen.keyId, "ooro-link-peer+jwe")
        assertEquals(String(backendSealed), String(peerSealed))
    }

    @Test fun wrongAssignmentStaleAndPoorQualityNeverProduceScreenPosition() {
        val phone = identity(); val screen = identity()
        val shift = UUID.randomUUID().toString(); val grantId = UUID.randomUUID().toString()
        val phoneGrant = LinkPeerBinding(grantId, shift, phone.keyId, screen.keyId, screen.publicSpki,
            now + 300_000, setOf("DRIVER_LOCATION"), DRIVER, SCREEN)
        val screenGrant = LinkPeerBinding(grantId, shift, screen.keyId, phone.keyId, phone.publicSpki,
            now + 300_000, setOf("DRIVER_LOCATION"), DRIVER, SCREEN)
        val server = identity()
        val key = LinkDriverLocationCodec.BackendSealingKey("backend-key-thumbprint", server.publicSpki)
        assertThrows(IllegalArgumentException::class.java) {
            LinkDriverLocationCodec.encode(phone, phoneGrant, key, UUID.randomUUID().toString(),
                location(UUID.randomUUID().toString()), now)
        }
        val poor = LinkDriverLocationCodec.encode(phone, phoneGrant, key, UUID.randomUUID().toString(),
            location(shift, accuracy = 150.0), now)
        assertNull(LinkDriverLocationCodec.decodeForScreen(screen, screenGrant, poor, now))
        val delayed = LinkDriverLocationCodec.encode(phone, phoneGrant, key, UUID.randomUUID().toString(),
            location(shift), now)
        assertNull(LinkDriverLocationCodec.decodeForScreen(screen, screenGrant, delayed, now + 16_000))
    }

    @Test fun signatureTamperingAndCoordinateCorruptionAreRejected() {
        val phone = identity(); val screen = identity(); val server = identity()
        val shift = UUID.randomUUID().toString(); val grantId = UUID.randomUUID().toString()
        val phoneGrant = LinkPeerBinding(grantId, shift, phone.keyId, screen.keyId, screen.publicSpki,
            now + 300_000, setOf("DRIVER_LOCATION"), DRIVER, SCREEN)
        val screenGrant = LinkPeerBinding(grantId, shift, screen.keyId, phone.keyId, phone.publicSpki,
            now + 300_000, setOf("DRIVER_LOCATION"), DRIVER, SCREEN)
        val message = LinkDriverLocationCodec.encode(phone, phoneGrant,
            LinkDriverLocationCodec.BackendSealingKey("backend-key-thumbprint", server.publicSpki),
            UUID.randomUUID().toString(), location(shift), now)
        val parts = message.split('.').toMutableList()
        parts[2] = Base64.getUrlEncoder().withoutPadding().encodeToString(ByteArray(64))
        assertNull(LinkDriverLocationCodec.decodeForScreen(screen, screenGrant, parts.joinToString("."), now))

        assertThrows(IllegalArgumentException::class.java) {
            LinkDriverLocationCodec.encode(phone, phoneGrant,
                LinkDriverLocationCodec.BackendSealingKey("backend-key-thumbprint", server.publicSpki),
                UUID.randomUUID().toString(), location(shift).copy(latitude = 91.0), now)
        }
        assertNotNull(message)
    }

    @Test fun locationPurposeLeaseExpiresBeforeLongLivedPeerGrant() {
        val phone = identity(); val screen = identity(); val server = identity()
        val shift = UUID.randomUUID().toString(); val grantId = UUID.randomUUID().toString()
        val leaseEnd = now + 20_000
        val phoneGrant = LinkPeerBinding(grantId, shift, phone.keyId, screen.keyId, screen.publicSpki,
            now + 3_600_000, setOf("DRIVER_LOCATION"), DRIVER, SCREEN, leaseEnd)
        val screenGrant = LinkPeerBinding(grantId, shift, screen.keyId, phone.keyId, phone.publicSpki,
            now + 3_600_000, setOf("DRIVER_LOCATION"), DRIVER, SCREEN, leaseEnd)
        val key = LinkDriverLocationCodec.BackendSealingKey("backend-key-thumbprint", server.publicSpki)
        val message = LinkDriverLocationCodec.encode(phone, phoneGrant, key, UUID.randomUUID().toString(), location(shift), now)
        assertNotNull(LinkDriverLocationCodec.decodeForScreen(screen, screenGrant, message, now + 10_000))
        assertNull(LinkDriverLocationCodec.decodeForScreen(screen, screenGrant, message, leaseEnd))
        assertThrows(IllegalArgumentException::class.java) {
            LinkDriverLocationCodec.encode(phone, phoneGrant, key, UUID.randomUUID().toString(), location(shift), leaseEnd)
        }
    }

    private companion object {
        const val DRIVER = "38000000-0000-4000-8000-000000000001"
        const val SCREEN = "38000000-0000-4000-8000-000000000002"
    }
}
