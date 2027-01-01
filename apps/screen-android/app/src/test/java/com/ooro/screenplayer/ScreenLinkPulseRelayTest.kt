package com.ooro.screenplayer

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.ooro.link.LinkCompactSigner
import com.ooro.link.LinkBleFrames
import com.ooro.link.LinkDriverLocationCodec
import com.ooro.link.LinkGattControlAssembler
import com.ooro.link.LinkOutbox
import com.ooro.link.LinkPeerAuthorization
import com.ooro.link.LinkReceiptVerifier
import com.ooro.link.LinkSigningIdentity
import com.ooro.screenplayer.data.OoroDatabase
import com.ooro.screenplayer.data.ScreenPulseEntity
import com.ooro.screenplayer.api.DeviceApi
import com.ooro.screenplayer.api.MockDeviceApi
import com.ooro.screenplayer.model.DeviceCredentials
import com.ooro.screenplayer.pulse.ScreenPulseAuthorization
import java.security.KeyPairGenerator
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.util.Base64
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class ScreenLinkPulseRelayTest {
    private fun identity(): LinkSigningIdentity {
        val pair = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()
        return LinkSigningIdentity(UUID.randomUUID().toString(), Base64.getEncoder().encodeToString(pair.public.encoded), pair.private)
    }

    private fun receipt(entry: LinkOutbox.Entry, server: LinkSigningIdentity): String {
        val encoder = Base64.getUrlEncoder().withoutPadding()
        fun encode(value: ByteArray) = encoder.encodeToString(value)
        val header = encode(JSONObject().put("alg", "ES256").put("kid", server.keyId).put("typ", "ooro-link-receipt+jws").toString().toByteArray())
        val body = encode(JSONObject().put("v", 1).put("eid", entry.eventId).put("src", entry.producerKeyId)
            .put("dig", entry.digest).put("res", "ACCEPTED").put("code", JSONObject.NULL).put("iat", System.currentTimeMillis()).toString().toByteArray())
        val input = "$header.$body"
        val der = Signature.getInstance("SHA256withECDSA").run {
            initSign(server.privateKey); update(input.toByteArray(Charsets.US_ASCII)); sign()
        }
        var cursor = 2
        fun integer(): ByteArray {
            require(der[cursor++].toInt() == 2)
            val length = der[cursor++].toInt() and 255
            val value = der.copyOfRange(cursor, cursor + length); cursor += length
            val unsigned = if (value.size > 32) value.copyOfRange(value.size - 32, value.size) else value
            return ByteArray(32).also { unsigned.copyInto(it, 32 - unsigned.size) }
        }
        return "$input.${encode(integer() + integer())}"
    }

    @Test fun screenStagesNativePulseAndDeletesRoomRowOnlyAfterBackendReceipt() = kotlinx.coroutines.runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        listOf("ooro_link_outbox_v1", "ooro_link_grants_v1", "ooro_link_source_v1", "screen_pulse")
            .forEach { context.getSharedPreferences(it, Context.MODE_PRIVATE).edit().clear().commit() }
        val db = Room.inMemoryDatabaseBuilder(context, OoroDatabase::class.java).allowMainThreadQueries().build()
        val screen = identity(); val phone = identity(); val server = identity()
        val epoch = UUID.randomUUID().toString(); val displayId = "38000000-0000-4000-8000-000000000099"
        val deviceId = "screen-device-123"; val batchId = UUID.randomUUID().toString(); val sampleId = UUID.randomUUID().toString()
        val now = System.currentTimeMillis()
        val grantToken = LinkCompactSigner.sign(JSONObject().put("v", 1).put("gid", UUID.randomUUID().toString())
            .put("epoch", epoch).put("sid", epoch).put("driver", DRIVER).put("screen", displayId)
            .put("phoneKey", JSONObject().put("kid", phone.keyId).put("spki", phone.publicSpki))
            .put("screenKey", JSONObject().put("kid", screen.keyId).put("spki", screen.publicSpki))
            .put("types", JSONArray().put("PULSE_BATCH").put("DRIVER_LOCATION"))
            .put("iat", now - 1_000).put("exp", now + 3_599_000).put("locationExp", now + 15_000)
            .put("maxMessages", 100).put("maxBytes", 100_000), server.privateKey, "ooro-link-grant+jws", server.keyId)
        val authorization = LinkPeerAuthorization(server.publicSpki, server.keyId, screen.keyId, screen.publicSpki)
        val phoneAuthorization = LinkPeerAuthorization(server.publicSpki, server.keyId, phone.keyId, phone.publicSpki)
        val phoneBinding = phoneAuthorization.bootstrapForOrigin(grantToken, epoch, now, clockTrusted = true)!!
        val grants = LinkGrantStore(context)
        assertEquals(1, grants.accept(JSONObject().put("serverTime", java.time.Instant.ofEpochMilli(now).toString())
            .put("grants", JSONArray().put(JSONObject().put("phoneKeyId", phone.keyId).put("assignmentEpoch", epoch).put("grant", grantToken))), authorization, now))
        val pulseContext = JSONObject().put("producer", JSONObject().put("id", deviceId).put("type", "SCREEN_NATIVE"))
            .put("dutySessionId", UUID.randomUUID().toString()).put("shiftId", epoch).put("consentVersion", 1)
            .put("serverTime", java.time.Instant.ofEpochMilli(now).toString())
            .put("expiresAt", java.time.Instant.ofEpochMilli(now + 20_000).toString())
        ScreenPulseAuthorization.allowLocally {}
        ScreenPulseAuthorization.install(displayId, pulseContext, android.os.SystemClock.elapsedRealtime())
        val payload = JSONObject().put("schemaVersion", 1).put("batchId", batchId)
            .put("producer", JSONObject().put("id", deviceId).put("type", "SCREEN_NATIVE"))
            .put("consentVersion", 1).put("dutySessionId", pulseContext.getString("dutySessionId"))
            .put("shiftId", epoch).put("samples", JSONArray().put(JSONObject().put("eventId", sampleId).put("sequence", 1)
                .put("signal", "LOCATION").put("observedAt", java.time.Instant.ofEpochMilli(now - 100).toString())
                .put("latitude", 12.9).put("longitude", 77.5).put("accuracyM", 8.0)))
        db.screenPulseDao().add(ScreenPulseEntity(batchId, sampleId, displayId, epoch, payload.toString(), now))
        val sealingPair = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()
        val peerMessages = mutableListOf<String>()
        val runtime = ScreenLinkGattRuntime(context, grants, screen, server.publicSpki, server.keyId,
            LinkReceiptVerifier(server.publicSpki, server.keyId), db,
            LinkDriverLocationCodec.BackendSealingKey("backend-seal-key", Base64.getEncoder().encodeToString(sealingPair.public.encoded)),
            deviceId, enabled = { true }, pulseEnabled = { true }, peerMessageSender = { peerMessages += it; true })
        val credentials = DeviceCredentials(deviceId, displayId, "workspace", "token", "Screen")
        val outbox = LinkOutbox(context, screen.keyId)
        try {
            val offlineApi = object : DeviceApi by MockDeviceApi() {
                override suspend fun deliverLinkMessages(credentials: DeviceCredentials, messages: List<String>): List<String?> = error("HTTPS unavailable")
            }
            runtime.flush(credentials, offlineApi)
            assertEquals(1, peerMessages.size)
            val peerInbox = LinkBleFrames.Receiver(phoneBinding, outbox)
            val peerResults = LinkBleFrames.split(peerMessages.single(), 23).mapIndexed { index, frame ->
                peerInbox.accept(frame, now + index, clockTrusted = true)
            }
            assertTrue(peerResults.last() in setOf(LinkBleFrames.Receiver.Result.STORED, LinkBleFrames.Receiver.Result.DUPLICATE))
            val pending = outbox.pending(now).single()
            assertEquals(batchId, pending.eventId)
            assertEquals(1, db.screenPulseDao().count())
            assertFalse(runtime.acceptBackendReceipt("invalid"))
            runtime.acknowledgePulseRows(displayId)
            assertEquals(1, db.screenPulseDao().count())

            // A Screen origin record survives until a valid backend signature binds its digest and producer.
            val receiptFrames = LinkBleFrames.split(receipt(pending, server), 23)
            var acceptedReceipt = false
            receiptFrames.forEachIndexed { index, frame ->
                if (runtime.receivePeerReceiptFrame(frame, now + 2_000 + index)) acceptedReceipt = true
            }
            assertTrue(acceptedReceipt)
            runtime.acknowledgePulseRows(displayId)
            assertEquals(0, db.screenPulseDao().count())
            assertEquals(LinkOutbox.State.ACCEPTED, outbox.history().single().state)
            assertNotNull(pending.message)
        } finally {
            runtime.close()
            db.close()
            ScreenPulseAuthorization.clear()
            ScreenPulseAuthorization.allowLocally {}
            listOf("ooro_link_outbox_v1", "ooro_link_grants_v1", "ooro_link_source_v1", "screen_pulse")
                .forEach { context.getSharedPreferences(it, Context.MODE_PRIVATE).edit().clear().commit() }
        }
    }

    private companion object { const val DRIVER = "38000000-0000-4000-8000-000000000001" }
}
