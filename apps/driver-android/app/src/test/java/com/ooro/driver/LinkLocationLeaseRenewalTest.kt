package com.ooro.driver

import com.ooro.link.LinkLocationLeaseRenewal
import com.ooro.link.LinkPeerAuthorization
import com.ooro.link.LinkSigningIdentity
import com.ooro.link.LinkCompactSigner
import java.security.KeyPairGenerator
import java.security.spec.ECGenParameterSpec
import java.util.Base64
import java.util.UUID
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertNotNull
import org.junit.Test

class LinkLocationLeaseRenewalTest {
    private fun identity(): LinkSigningIdentity {
        val pair = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()
        return LinkSigningIdentity(UUID.randomUUID().toString(), Base64.getEncoder().encodeToString(pair.public.encoded), pair.private)
    }

    private fun token(server: LinkSigningIdentity, phone: LinkSigningIdentity, screen: LinkSigningIdentity,
                      grantId: String, epoch: String, issued: Long, locationExpiry: Long): String =
        LinkCompactSigner.sign(JSONObject().put("v", 1).put("gid", grantId).put("epoch", epoch).put("sid", epoch)
            .put("driver", DRIVER).put("screen", SCREEN).put("phoneKey", JSONObject().put("kid", phone.keyId).put("spki", phone.publicSpki))
            .put("screenKey", JSONObject().put("kid", screen.keyId).put("spki", screen.publicSpki))
            .put("types", org.json.JSONArray().put("DRIVER_LOCATION")).put("iat", issued).put("exp", issued + 3_600_000)
            .put("locationExp", locationExpiry).put("maxMessages", 100).put("maxBytes", 100_000), server.privateKey,
            "ooro-link-grant+jws", server.keyId)

    @Test fun renewedLeaseMustBeBackendSignedFreshAndSamePeerAndAssignment() {
        val server = identity(); val phone = identity(); val screen = identity()
        val signer = LinkPeerAuthorization(server.publicSpki, server.keyId, phone.keyId, phone.publicSpki)
        val epoch = UUID.randomUUID().toString(); val grantId = UUID.randomUUID().toString(); val now = System.currentTimeMillis()
        val initial = token(server, phone, screen, grantId, epoch, now - 5_000, now + 5_000)
        val current = signer.bootstrapForOrigin(initial, epoch, now, true)!!
        val fresh = token(server, phone, screen, grantId, epoch, now - 5_000, now + 20_000)
        val message = JSONObject().put("v", 1).put("type", "LINK_LOCATION_LEASE").put("assignmentEpoch", epoch).put("grant", fresh).toString()
        val accepted = LinkLocationLeaseRenewal.accept(message, signer, current, now)
        assertNotNull(accepted)
        assertEquals(now + 20_000, accepted!!.binding.locationAuthorizationExpiresAt)
        val rotatedGrant = token(server, phone, screen, UUID.randomUUID().toString(), epoch, now - 1, now + 20_000)
        val rotated = LinkLocationLeaseRenewal.accept(JSONObject(message).put("grant", rotatedGrant).toString(), signer, current, now)
        assertNotNull(rotated)
        assertNull(LinkLocationLeaseRenewal.accept(message, signer, current, now + 20_001))
        assertNull(LinkLocationLeaseRenewal.accept(JSONObject(message).put("assignmentEpoch", UUID.randomUUID().toString()).toString(), signer, current, now))
        val expired = token(server, phone, screen, grantId, epoch, now - 5_000, now - 1)
        assertNull(LinkLocationLeaseRenewal.accept(JSONObject(message).put("grant", expired).toString(), signer, current, now))
        val wrongScreen = identity()
        val wrongPeer = token(server, phone, wrongScreen, grantId, epoch, now - 5_000, now + 20_000)
        assertNull(LinkLocationLeaseRenewal.accept(JSONObject(message).put("grant", wrongPeer).toString(), signer, current, now))
    }

    private companion object {
        const val DRIVER = "38000000-0000-4000-8000-000000000001"
        const val SCREEN = "38000000-0000-4000-8000-000000000002"
    }
}
