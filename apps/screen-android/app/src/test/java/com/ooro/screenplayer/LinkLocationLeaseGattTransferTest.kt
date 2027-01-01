package com.ooro.screenplayer

import com.ooro.link.LinkGattControlAssembler
import com.ooro.link.LinkBleFrames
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
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class LinkLocationLeaseGattTransferTest {
    private fun identity(): LinkSigningIdentity {
        val pair = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()
        return LinkSigningIdentity(UUID.randomUUID().toString(), Base64.getEncoder().encodeToString(pair.public.encoded), pair.private)
    }

    private fun grant(server: LinkSigningIdentity, phone: LinkSigningIdentity, screen: LinkSigningIdentity,
                      grantId: String, epoch: String, issuedAt: Long, locationExpiresAt: Long): String =
        LinkCompactSigner.sign(JSONObject().put("v", 1).put("gid", grantId).put("epoch", epoch).put("sid", epoch)
            .put("driver", DRIVER).put("screen", SCREEN)
            .put("phoneKey", JSONObject().put("kid", phone.keyId).put("spki", phone.publicSpki))
            .put("screenKey", JSONObject().put("kid", screen.keyId).put("spki", screen.publicSpki))
            .put("types", org.json.JSONArray().put("DRIVER_LOCATION")).put("iat", issuedAt)
            .put("exp", issuedAt + 3_600_000).put("locationExp", locationExpiresAt)
            .put("maxMessages", 100).put("maxBytes", 100_000), server.privateKey, "ooro-link-grant+jws", server.keyId)

    @Test fun screenLeaseControlMessageSurvivesGattFragmentationAndDriverRejectsAfterExpiry() {
        val server = identity(); val phone = identity(); val screen = identity()
        val epoch = UUID.randomUUID().toString(); val grantId = UUID.randomUUID().toString(); val now = 2_000_000L
        val phoneAuth = LinkPeerAuthorization(server.publicSpki, server.keyId, phone.keyId, phone.publicSpki)
        val screenAuth = LinkPeerAuthorization(server.publicSpki, server.keyId, screen.keyId, screen.publicSpki)
        val oldGrant = grant(server, phone, screen, grantId, epoch, now - 5_000, now + 5_000)
        val phoneBinding = phoneAuth.bootstrapForOrigin(oldGrant, epoch, now, clockTrusted = true)!!
        val screenBinding = screenAuth.bootstrapForOrigin(oldGrant, epoch, now, clockTrusted = true)!!
        val renewedGrant = grant(server, phone, screen, grantId, epoch, now, now + 20_000)

        // This is the exact message builder used by ScreenLinkGattRuntime before sendMessage().
        val screenMessage = LinkLocationLeaseRenewal.message(renewedGrant, screenAuth, screenBinding, now)
        assertNotNull(screenMessage)
        val assembler = LinkGattControlAssembler()
        var received: ByteArray? = null
        LinkBleFrames.split(screenMessage!!, attPayloadBytes = 23).forEachIndexed { index, frame ->
            val complete = assembler.accept(frame, now + index)
            if (complete != null) received = complete
        }
        assertNotNull(received)
        val accepted = LinkLocationLeaseRenewal.accept(String(received!!, Charsets.UTF_8), phoneAuth, phoneBinding, now)
        assertNotNull(accepted)
        assertEquals(now + 20_000, accepted!!.binding.locationAuthorizationExpiresAt)
        assertEquals(epoch, accepted.binding.assignmentEpoch)
        assertNull(LinkLocationLeaseRenewal.accept(String(received!!, Charsets.UTF_8), phoneAuth, phoneBinding, now + 20_001))
        assertNull(LinkLocationLeaseRenewal.message(renewedGrant, screenAuth, screenBinding, now + 20_001))
    }

    private companion object {
        const val DRIVER = "38000000-0000-4000-8000-000000000001"
        const val SCREEN = "38000000-0000-4000-8000-000000000002"
    }
}
