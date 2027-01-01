package com.ooro.driver

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.ooro.link.LinkOutbox
import com.ooro.link.LinkReceiptVerifier
import com.ooro.link.LinkSyncCoordinator
import com.ooro.link.LinkBleFrames
import com.ooro.link.LinkPeerBinding
import com.ooro.link.LinkPeerJwe
import com.ooro.link.LinkGattHandshake
import com.ooro.link.LinkSigningIdentity
import com.ooro.link.LinkCompactSigner
import com.ooro.link.LinkGattControlAssembler
import com.ooro.link.LinkGattSessionPolicy
import com.ooro.link.LinkGattCccdPolicy
import com.ooro.link.LinkGattConnectionPolicy
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.security.KeyPairGenerator
import java.security.PrivateKey
import java.security.KeyPair
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.util.Base64
import java.util.UUID

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class)
class LinkOutboxTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private fun keys() = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()
    private val server = keys()
    private val verifier = LinkReceiptVerifier(Base64.getEncoder().encodeToString(server.public.encoded), "backend-key")
    private val now = 1_800_000_000_000L
    private fun queue(key: String = "source-key") = LinkOutbox(context, key)
    @Before fun reset() { context.getSharedPreferences("ooro_link_outbox_v1", Context.MODE_PRIVATE).edit().clear().commit() }
    private fun b64(bytes: ByteArray) = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
    private fun b64(value: JSONObject) = b64(value.toString().toByteArray())
    private fun signedPeerMessage(pair: KeyPair, grantId: String, expiresAt: Long = now + 60_000, keyId: String = "peer-key",
        type: String = "PULSE_BATCH", peerSealed: String? = null): String {
        val header = b64(JSONObject().put("alg", "ES256").put("typ", "ooro-link-msg+jws").put("kid", keyId))
        val messageExpiresAt = if (type == "DRIVER_LOCATION") minOf(expiresAt, now + 15_000) else expiresAt
        val body = b64(JSONObject().put("v", 1).put("eid", UUID.randomUUID().toString()).put("typ", type).put("obs", now)
            .put("exp", messageExpiresAt).put("seq", 1).put("boot", UUID.randomUUID().toString())
            .put("gid", grantId).put("sealed", "a.b.c.d.e")
            .apply { if (type == "DRIVER_LOCATION") put("locationExp", now + 20_000); peerSealed?.let { put("peerSealed", it) } })
        val input = "$header.$body"
        val der = Signature.getInstance("SHA256withECDSA").run { initSign(pair.private); update(input.toByteArray()); sign() }
        var pos = 2
        fun integer(): ByteArray {
            check(der[pos++].toInt() == 2)
            val length = der[pos++].toInt() and 255
            val value = der.copyOfRange(pos, pos + length); pos += length
            val clean = if (value.size > 32) value.copyOfRange(value.size - 32, value.size) else value
            return ByteArray(32).also { clean.copyInto(it, 32 - clean.size) }
        }
        return "$input.${b64(integer() + integer())}"
    }
    private fun message(id: String = UUID.randomUUID().toString(), padding: String = ""): String {
        val header = b64(JSONObject().put("alg", "ES256").put("typ", "ooro-link-msg+jws").put("kid", "source-key"))
        val body = b64(JSONObject().put("v", 1).put("eid", id).put("typ", "PULSE_BATCH").put("obs", now)
            .put("exp", now + 60_000).put("seq", 1).put("boot", "00000000-0000-4000-8000-000000000001")
            .put("gid", JSONObject.NULL).put("sealed", "a.b.c.d.e$padding"))
        return "$header.$body.${b64(ByteArray(64))}"
    }

    @Test fun cccdSubscriptionRequiresAuthorizedPeerAndExactDescriptorWrite() {
        val descriptor = LinkGattCccdPolicy.DESCRIPTOR_UUID
        val characteristic = com.ooro.link.LinkGattPeripheral.SCREEN_TO_PHONE
        fun decide(authorized: Boolean = true, descriptorUuid: UUID = descriptor, characteristicUuid: UUID = characteristic,
            prepared: Boolean = false, offset: Int = 0, value: ByteArray = LinkGattCccdPolicy.ENABLE_VALUE) =
            LinkGattCccdPolicy.decide(true, authorized, descriptorUuid, characteristicUuid, prepared, offset, value)

        assertEquals(LinkGattCccdPolicy.Decision.ENABLE, decide())
        assertEquals(LinkGattCccdPolicy.Decision.DISABLE, decide(value = LinkGattCccdPolicy.DISABLE_VALUE))
        assertEquals(LinkGattCccdPolicy.Decision.REFUSE, decide(authorized = false))
        assertEquals(LinkGattCccdPolicy.Decision.REFUSE, decide(descriptorUuid = UUID.randomUUID()))
        assertEquals(LinkGattCccdPolicy.Decision.REFUSE, decide(characteristicUuid = UUID.randomUUID()))
        assertEquals(LinkGattCccdPolicy.Decision.REFUSE, decide(prepared = true))
        assertEquals(LinkGattCccdPolicy.Decision.REFUSE, decide(offset = 1))
        assertEquals(LinkGattCccdPolicy.Decision.REFUSE, decide(value = byteArrayOf(2, 0)))
        assertEquals(LinkGattCccdPolicy.Decision.REFUSE,
            LinkGattCccdPolicy.decide(false, true, descriptor, characteristic, false, 0, LinkGattCccdPolicy.ENABLE_VALUE))
        assertTrue(LinkGattCccdPolicy.shouldCommitSubscription(LinkGattCccdPolicy.Decision.ENABLE, responseQueued = true))
        assertTrue(LinkGattCccdPolicy.shouldCommitSubscription(LinkGattCccdPolicy.Decision.DISABLE, responseQueued = true))
        assertFalse(LinkGattCccdPolicy.shouldCommitSubscription(LinkGattCccdPolicy.Decision.ENABLE, responseQueued = false))
        assertFalse(LinkGattCccdPolicy.shouldCommitSubscription(LinkGattCccdPolicy.Decision.REFUSE, responseQueued = true))
    }

    @Test fun peripheralAcceptsOnlySuccessfulAuthorizedConnectionsWhileRunning() {
        assertTrue(LinkGattConnectionPolicy.shouldAccept(running = true, successful = true, peerAuthorized = true, noActivePeer = true))
        assertFalse(LinkGattConnectionPolicy.shouldAccept(running = false, successful = true, peerAuthorized = true, noActivePeer = true))
        assertFalse(LinkGattConnectionPolicy.shouldAccept(running = true, successful = false, peerAuthorized = true, noActivePeer = true))
        assertFalse(LinkGattConnectionPolicy.shouldAccept(running = true, successful = true, peerAuthorized = false, noActivePeer = true))
        assertFalse(LinkGattConnectionPolicy.shouldAccept(running = true, successful = true, peerAuthorized = true, noActivePeer = false))
        assertFalse(LinkGattSessionPolicy.canTransferPayload(grantValid = true, mutualHandshakeComplete = false))
        assertFalse(LinkGattSessionPolicy.canTransferPayload(grantValid = false, mutualHandshakeComplete = true))
        assertTrue(LinkGattSessionPolicy.canTransferPayload(grantValid = true, mutualHandshakeComplete = true))
    }

    @Test fun gattControlAssemblerRequiresOrderedCompleteUnexpiredFragments() {
        val body = JSONObject().put("v", 1).put("typ", "screen-receipt").put("receipt", "signed-evidence-".repeat(12)).toString()
        val fragments = LinkBleFrames.split(body, 32)
        assertTrue(fragments.size > 1)
        val receiver = LinkGattControlAssembler()
        fragments.dropLast(1).forEachIndexed { index, fragment ->
            assertNull(receiver.accept(fragment, 10_000L + index))
        }
        val complete = receiver.accept(fragments.last(), 10_000L + fragments.size)
        assertNotNull(complete)
        assertEquals(body, String(requireNotNull(complete), Charsets.UTF_8))

        val outOfOrder = LinkGattControlAssembler()
        assertNull(outOfOrder.accept(fragments[1], 20_000L))
        assertNull(outOfOrder.accept(fragments[0], 20_001L))
        assertNull(outOfOrder.accept(fragments[1], 20_002L))

        val expired = LinkGattControlAssembler()
        assertNull(expired.accept(fragments[0], 30_000L))
        assertNull(expired.accept(fragments[1], 60_001L))
    }

    private fun receipt(entry: LinkOutbox.Entry, result: String = "ACCEPTED", key: PrivateKey = server.private,
                        source: String = entry.producerKeyId, digest: String = entry.digest, event: String = entry.eventId,
                        kid: String = "backend-key", typ: String = "ooro-link-receipt+jws", padding: String = ""): String {
        val header = b64(JSONObject().put("alg", "ES256").put("kid", kid).put("typ", typ))
        val body = b64(JSONObject().put("eid", event).put("src", source).put("dig", digest).put("res", result).put("audit", padding).put("code", if (result == "REJECTED") "REFUSED" else JSONObject.NULL))
        val input = "$header.$body"
        val der = Signature.getInstance("SHA256withECDSA").run { initSign(key); update(input.toByteArray()); sign() }
        var pos = 2
        fun readInteger(): ByteArray {
            check(der[pos++].toInt() == 2)
            val length = der[pos++].toInt() and 255
            val bytes = der.copyOfRange(pos, pos + length); pos += length
            return ByteArray(32).also { target ->
                val value = if (bytes.size > 32) bytes.copyOfRange(bytes.size - 32, bytes.size) else bytes
                value.copyInto(target, 32 - value.size)
            }
        }
        return "$input.${b64(readInteger() + readInteger())}"
    }

    @Test fun persistedMessagesSurviveRecreationAndRemainUntilBackendAcknowledges() {
        val message = message()
        assertEquals(LinkOutbox.EnqueueResult.STORED, queue().enqueue(message))
        assertEquals(message, queue().pending(now).single().message)
        assertEquals(message, queue().pending(now).single().message)
        assertTrue(queue("another-driver-key").pending(now).isEmpty())
    }

    @Test fun backendReceiptReleasesOnlyExactRecordAndRetainsEvidence() {
        queue().enqueue(message()); queue().enqueue(message())
        val first = queue().pending(now).first(); val signed = receipt(first)
        assertTrue(queue().acknowledge(signed, verifier))
        assertEquals(1, queue().pending(now).size)
        val accepted = queue().history().single { it.eventId == first.eventId }
        assertEquals(LinkOutbox.State.ACCEPTED, accepted.state)
        assertEquals(signed, accepted.receipt); assertEquals(first.message, accepted.message)
        assertTrue(queue().acknowledge(signed, verifier))
        assertFalse(queue().acknowledge(receipt(first, "REJECTED"), verifier))
    }

    @Test fun fakeMisboundAndRetryReceiptsNeverReleasePendingData() {
        queue().enqueue(message()); val entry = queue().pending(now).single()
        listOf(receipt(entry, key = keys().private), receipt(entry, source = "peer"), receipt(entry, digest = "other"),
            receipt(entry, event = UUID.randomUUID().toString()), receipt(entry, kid = "peer-key"),
            receipt(entry, typ = "ooro-link-msg+jws"), receipt(entry, result = "RETRY"), "garbage").forEach {
            assertFalse(queue().acknowledge(it, verifier))
            assertEquals(LinkOutbox.State.PENDING, queue().history().single().state)
        }
    }

    @Test fun rejectionAndExpiryQuarantineRatherThanDelete() {
        queue().enqueue(message()); queue().enqueue(message()); val first = queue().pending(now).first()
        assertTrue(queue().acknowledge(receipt(first, "REJECTED"), verifier))
        assertTrue(queue().pending(now + 60_000).isEmpty())
        assertEquals(2, queue().history().size)
        assertTrue(queue().history().all { it.state == LinkOutbox.State.QUARANTINED })
        assertEquals(setOf("REFUSED", "EXPIRED"), queue().history().map { it.reason }.toSet())
    }

    @Test fun rejectedReceiptIsReviewRequiredAndNeverReportedAsBackendConfirmed() {
        val outbox = queue()
        outbox.enqueue(message())
        val coordinator = LinkSyncCoordinator(outbox, verifier, { _ ->
            listOf(receipt(outbox.pending(now).single(), "REJECTED"))
        }, enabled = { true })

        val result = coordinator.synchronize(now, internetAvailable = true)

        assertEquals(LinkSyncCoordinator.State.REVIEW_REQUIRED, result.state)
        assertEquals(0, result.backendConfirmed)
        assertEquals(1, result.rejected)
        assertEquals(0, result.pending)
        assertEquals(LinkOutbox.State.QUARANTINED, outbox.history().single().state)
    }

    @Test fun relayReceiverRequiresPeerScopedInboxAndStoresOnlyVerifiedPeerEnvelope() {
        val pair = keys(); val grantId = UUID.randomUUID().toString(); val epoch = UUID.randomUUID().toString()
        val binding = LinkPeerBinding(grantId, epoch, "local-key", "peer-key", Base64.getEncoder().encodeToString(pair.public.encoded), now + 120_000, setOf("PULSE_BATCH"))
        assertThrows(IllegalArgumentException::class.java) { LinkBleFrames.Receiver(binding, queue("local-key")) }

        val inbox = queue("peer-key")
        val receiver = LinkBleFrames.Receiver(binding, inbox)
        val signed = signedPeerMessage(pair, grantId)
        val frames = LinkBleFrames.split(signed, 64)
        val results = frames.map { receiver.accept(it, now, clockTrusted = true) }

        assertEquals(LinkBleFrames.Receiver.Result.STORED, results.last())
        assertTrue(results.dropLast(1).all { it == LinkBleFrames.Receiver.Result.FRAME_PENDING })
        assertEquals(1, inbox.pending(now).size)
        val duplicate = LinkBleFrames.Receiver(binding, inbox)
        assertEquals(LinkBleFrames.Receiver.Result.DUPLICATE, LinkBleFrames.split(signed, 512)
            .single().let { duplicate.accept(it, now, clockTrusted = true) })
    }

    @Test fun relayReceiverRejectsOutOfOrderBadSignatureAndExpiredMessages() {
        val pair = keys(); val grantId = UUID.randomUUID().toString(); val epoch = UUID.randomUUID().toString()
        val binding = LinkPeerBinding(grantId, epoch, "local-key", "peer-key", Base64.getEncoder().encodeToString(pair.public.encoded), now + 120_000, setOf("PULSE_BATCH"))
        val receiver = LinkBleFrames.Receiver(binding, queue("peer-key"))
        val validFrames = LinkBleFrames.split(signedPeerMessage(pair, grantId), 64)
        assertEquals(LinkBleFrames.Receiver.Result.REFUSED, receiver.accept(validFrames[1], now, clockTrusted = true))

        val badParts = signedPeerMessage(pair, grantId).split('.')
        val signature = Base64.getUrlDecoder().decode(badParts[2]).also { it[0] = (it[0].toInt() xor 1).toByte() }
        val badMessage = "${badParts[0]}.${badParts[1]}.${b64(signature)}"
        val badFrames = LinkBleFrames.split(badMessage, 512)
        assertEquals(LinkBleFrames.Receiver.Result.REFUSED, receiver.accept(badFrames.single(), now, clockTrusted = true))

        val expiredFrames = LinkBleFrames.split(signedPeerMessage(pair, grantId, expiresAt = now), 512)
        assertEquals(LinkBleFrames.Receiver.Result.REFUSED, receiver.accept(expiredFrames.single(), now, clockTrusted = true))
    }

    @Test fun driverLocationRelayRequiresPeerCiphertextForThisScreenKey() {
        val pair = keys(); val screenKey = keys(); val grantId = UUID.randomUUID().toString(); val epoch = UUID.randomUUID().toString()
        val binding = LinkPeerBinding(grantId, epoch, "screen-key", "driver-key", Base64.getEncoder().encodeToString(pair.public.encoded), now + 120_000, setOf("DRIVER_LOCATION"))
        val receiver = LinkBleFrames.Receiver(binding, queue("driver-key"))
        val location = JSONObject().put("purpose", "SCREEN_POSITIONING").put("schemaVersion", 1).put("latitude", 12.9716).put("longitude", 77.5946).toString()
        val encrypted = LinkPeerJwe.encrypt(location.toByteArray(), Base64.getEncoder().encodeToString(screenKey.public.encoded), "screen-key", "ooro-link-peer+jwe")
        val correct = signedPeerMessage(pair, grantId, keyId = "driver-key", type = "DRIVER_LOCATION", peerSealed = encrypted)
        val correctResult = LinkBleFrames.split(correct, 512).map { receiver.accept(it, now, true) }.last()
        assertEquals(LinkBleFrames.Receiver.Result.STORED, correctResult)
        assertEquals(location, String(LinkPeerJwe.decrypt(encrypted, screenKey.private, "screen-key", "ooro-link-peer+jwe")))

        val wrongScreen = keys()
        val wrongHeader = b64(JSONObject().put("alg", "ECDH-ES").put("enc", "A256GCM").put("typ", "ooro-link-peer+jwe").put("kid", "another-screen"))
        val wrong = signedPeerMessage(pair, grantId, keyId = "driver-key", type = "DRIVER_LOCATION",
            peerSealed = "$wrongHeader..${b64(ByteArray(12))}.${b64(byteArrayOf(1))}.${b64(ByteArray(16))}")
        val wrongFrames = LinkBleFrames.split(wrong, 512)
        assertEquals(LinkBleFrames.Receiver.Result.REFUSED, wrongFrames.map { receiver.accept(it, now, true) }.last())
        val missing = signedPeerMessage(pair, grantId, keyId = "driver-key", type = "DRIVER_LOCATION")
        val missingFrames = LinkBleFrames.split(missing, 512)
        assertEquals(LinkBleFrames.Receiver.Result.REFUSED, missingFrames.map { receiver.accept(it, now, true) }.last())
        assertThrows(java.security.GeneralSecurityException::class.java) { LinkPeerJwe.decrypt(encrypted, wrongScreen.private, "screen-key", "ooro-link-peer+jwe") }
    }

    @Test fun twoPeerHarnessTransfersBothDirectionsAcrossInterruptedAndDuplicateFrames() {
        val driverKey = keys(); val screenKey = keys(); val wrongKey = keys()
        val grantId = UUID.randomUUID().toString(); val epoch = UUID.randomUUID().toString()
        val driverInbox = queue("screen-key"); val screenInbox = queue("driver-key")
        val driverReceiver = LinkBleFrames.Receiver(LinkPeerBinding(grantId, epoch, "driver-key", "screen-key",
            Base64.getEncoder().encodeToString(screenKey.public.encoded), now + 120_000, setOf("PULSE_BATCH")), driverInbox)
        val screenReceiver = LinkBleFrames.Receiver(LinkPeerBinding(grantId, epoch, "screen-key", "driver-key",
            Base64.getEncoder().encodeToString(driverKey.public.encoded), now + 120_000, setOf("PULSE_BATCH")), screenInbox)

        val phoneMessage = signedPeerMessage(driverKey, grantId, keyId = "driver-key")
        val phoneFrames = LinkBleFrames.split(phoneMessage, 64)
        assertTrue(phoneFrames.size > 1)
        assertEquals(LinkBleFrames.Receiver.Result.FRAME_PENDING, screenReceiver.accept(phoneFrames.first(), now, true))
        // Reconnection restarts the same durable message at frame zero with a new transfer id.
        val recoveredPhoneFrames = LinkBleFrames.split(phoneMessage, 64)
        val phoneResults = recoveredPhoneFrames.map { screenReceiver.accept(it, now, true) }
        assertEquals(LinkBleFrames.Receiver.Result.STORED, phoneResults.last())
        assertTrue(phoneResults.dropLast(1).all { it == LinkBleFrames.Receiver.Result.FRAME_PENDING })
        assertEquals(LinkBleFrames.Receiver.Result.DUPLICATE, LinkBleFrames.split(phoneMessage, 512)
            .single().let { screenReceiver.accept(it, now, true) })
        val wrong = signedPeerMessage(wrongKey, grantId, keyId = "driver-key")
        assertEquals(LinkBleFrames.Receiver.Result.REFUSED, LinkBleFrames.split(wrong, 512)
            .single().let { screenReceiver.accept(it, now, true) })

        val screenMessage = signedPeerMessage(screenKey, grantId, keyId = "screen-key")
        val screenResults = LinkBleFrames.split(screenMessage, 64).map { driverReceiver.accept(it, now, true) }
        assertEquals(LinkBleFrames.Receiver.Result.STORED, screenResults.last())
        assertEquals(1, driverInbox.pending(now).size)
        assertEquals(1, screenInbox.pending(now).size)
    }

    @Test fun grantBoundGattHandshakeAuthenticatesBothDirectionsBeforePayload() {
        val serverKeys = keys()
        val phoneKeys = keys()
        val screenKeys = keys()
        val phoneId = UUID.randomUUID().toString()
        val screenId = UUID.randomUUID().toString()
        val grantId = UUID.randomUUID().toString()
        val epoch = UUID.randomUUID().toString()
        fun identity(id: String, key: KeyPair) = LinkSigningIdentity(id, Base64.getEncoder().encodeToString(key.public.encoded), key.private)
        val phone = identity(phoneId, phoneKeys)
        val screen = identity(screenId, screenKeys)
        val grant = LinkCompactSigner.sign(JSONObject().put("v", 1).put("gid", grantId).put("epoch", epoch).put("sid", epoch)
            .put("iat", now - 1_000).put("exp", now + 600_000).put("locationExp", now + 20_000)
            .put("phoneKey", JSONObject().put("kid", phoneId).put("spki", phone.publicSpki))
            .put("screenKey", JSONObject().put("kid", screenId).put("spki", screen.publicSpki))
            .put("types", org.json.JSONArray().put("DRIVER_LOCATION")).put("maxMessages", 100).put("maxBytes", 100_000)
            .put("driver", "driver-1").put("screen", "screen-1"), serverKeys.private, "ooro-link-grant+jws", "backend-key")
        val phoneBinding = LinkPeerBinding(grantId, epoch, phoneId, screenId, screen.publicSpki, now + 600_000,
            setOf("DRIVER_LOCATION"), "driver-1", "screen-1")
        val phoneHandshake = LinkGattHandshake.phone(phone, Base64.getEncoder().encodeToString(serverKeys.public.encoded), "backend-key", grant, phoneBinding)
        val screenHandshake = LinkGattHandshake.screen(screen, Base64.getEncoder().encodeToString(serverKeys.public.encoded), "backend-key") { key, assignment ->
            if (key == phoneId && assignment == epoch) grant else null
        }

        val hello = phoneHandshake.begin(now, clockTrusted = true)
        assertEquals(LinkGattHandshake.State.WAITING_FOR_CHALLENGE, phoneHandshake.state)
        assertEquals(LinkGattHandshake.State.NEW, screenHandshake.state)
        val challenge = screenHandshake.receive(requireNotNull(hello), now, clockTrusted = true)
        assertEquals(LinkGattHandshake.State.WAITING_FOR_PROOF, screenHandshake.state)
        val phoneProof = phoneHandshake.receive(requireNotNull(challenge), now + 1, clockTrusted = true)
        assertEquals(LinkGattHandshake.State.WAITING_FOR_ACK, phoneHandshake.state)
        val ack = screenHandshake.receive(requireNotNull(phoneProof), now + 2, clockTrusted = true)
        assertEquals(LinkGattHandshake.State.AUTHENTICATED, screenHandshake.state)
        assertEquals(screenId, screenHandshake.peerBinding?.localKeyId)
        assertEquals(phoneId, screenHandshake.peerBinding?.peerKeyId)
        assertNull(phoneHandshake.receive(requireNotNull(ack), now + 3, clockTrusted = true))
        assertEquals(LinkGattHandshake.State.AUTHENTICATED, phoneHandshake.state)
        assertEquals(phoneId, phoneHandshake.peerBinding?.localKeyId)
        assertEquals(screenId, phoneHandshake.peerBinding?.peerKeyId)
    }

    @Test fun gattHandshakeRejectsUnknownGrantAndExpiredChallenge() {
        val serverKeys = keys(); val phoneKeys = keys(); val screenKeys = keys()
        val phoneId = UUID.randomUUID().toString(); val screenId = UUID.randomUUID().toString()
        val phone = LinkSigningIdentity(phoneId, Base64.getEncoder().encodeToString(phoneKeys.public.encoded), phoneKeys.private)
        val screen = LinkSigningIdentity(screenId, Base64.getEncoder().encodeToString(screenKeys.public.encoded), screenKeys.private)
        val phoneHandshake = LinkGattHandshake.phone(phone, Base64.getEncoder().encodeToString(serverKeys.public.encoded), "backend-key",
            "invalid", LinkPeerBinding(UUID.randomUUID().toString(), UUID.randomUUID().toString(), phoneId, screenId,
                screen.publicSpki, now + 60_000, setOf("DRIVER_LOCATION")))
        val hello = requireNotNull(phoneHandshake.begin(now, clockTrusted = true))
        val screenHandshake = LinkGattHandshake.screen(screen, Base64.getEncoder().encodeToString(serverKeys.public.encoded), "backend-key") { _, _ -> null }
        assertNull(screenHandshake.receive(hello, now, clockTrusted = true))
        assertEquals(LinkGattHandshake.State.FAILED, screenHandshake.state)
        assertNull(phoneHandshake.receive("{}", now + 31_000, clockTrusted = true))
        assertEquals(LinkGattHandshake.State.FAILED, phoneHandshake.state)
    }

    @Test fun gattControlFramesReassembleBoundedUtf8HandshakePacketsAcrossReconnect() {
        val packet = "{\"typ\":\"CHALLENGE\",\"proof\":\"${"x".repeat(700)}\"}"
        val partial = LinkBleFrames.split(packet, 32)
        val firstConnection = LinkGattControlAssembler()
        assertNull(firstConnection.accept(partial.first(), now))
        // A fresh connection starts from frame zero and may use a new transfer id.
        val resumed = LinkBleFrames.split(packet, 64)
        val secondConnection = LinkGattControlAssembler()
        assertEquals(packet, resumed.mapNotNull { secondConnection.accept(it, now + 1) }.single().toString(Charsets.UTF_8))

        val outOfOrder = LinkGattControlAssembler()
        assertNull(outOfOrder.accept(partial[1], now))
        assertEquals(packet, partial.mapNotNull { outOfOrder.accept(it, now + 1) }.single().toString(Charsets.UTF_8))
    }

    @Test fun deduplicationAndQuotaNeverEvictEarlierEvents() {
        val id = UUID.randomUUID().toString(); val original = message(id)
        assertEquals(LinkOutbox.EnqueueResult.STORED, queue().enqueue(original))
        assertEquals(LinkOutbox.EnqueueResult.DUPLICATE, queue().enqueue(original))
        assertEquals(LinkOutbox.EnqueueResult.CONFLICT, queue().enqueue(message(id, "changed")))
        var result = LinkOutbox.EnqueueResult.STORED; var stored = 1
        while (result != LinkOutbox.EnqueueResult.FULL) {
            result = queue().enqueue(message(padding = "x".repeat(20_000)))
            if (result == LinkOutbox.EnqueueResult.STORED) stored++
        }
        assertEquals(stored, queue().history().size)
        assertEquals(original, queue().history().single { it.eventId == id }.message)
        // Filling capture capacity cannot block durable backend acknowledgements.
        queue().pending(now).forEach { assertTrue(queue().acknowledge(receipt(it, padding = "x".repeat(5000)), verifier)) }
        assertEquals(20, queue().history().count { it.state == LinkOutbox.State.ACCEPTED })
    }

    @Test(expected = IllegalArgumentException::class)
    fun oversizedEventsFailBeforePersistence() { queue().enqueue(message(padding = "x".repeat(32 * 1024))) }
}
