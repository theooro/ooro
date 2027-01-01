package com.ooro.link

import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.security.SecureRandom
import java.util.Base64
import java.util.UUID

/** Opaque bounded GATT frames. No device name, MAC, identity or GPS is placed in discovery adverts. */
object LinkBleFrames {
    private const val HEADER_BYTES = 13
    fun split(message: String, attPayloadBytes: Int = 20): List<ByteArray> {
        require(attPayloadBytes in 20..512)
        val data = message.toByteArray(Charsets.UTF_8)
        require(data.isNotEmpty() && data.size <= LinkOutbox.MAX_EVENT_BYTES)
        val room = attPayloadBytes - HEADER_BYTES
        val count = (data.size + room - 1) / room
        val transfer = SecureRandom().nextInt()
        return (0 until count).map { index ->
            val part = data.copyOfRange(index * room, minOf(data.size, (index + 1) * room))
            ByteBuffer.allocate(HEADER_BYTES + part.size).put(1.toByte()).putInt(transfer)
                .putShort(index.toShort()).putShort(count.toShort()).putInt(data.size).put(part).array()
        }
    }

    /** One authenticated connection, one in-progress transfer. Origin retains data through any reset. */
    class Receiver(private val binding: LinkPeerBinding, private val peerOutbox: LinkOutbox) {
        init {
            require(peerOutbox.producerKeyId != binding.localKeyId && peerOutbox.producerKeyId == binding.peerKeyId) {
                "Relay inbox must be isolated to the authorized peer key"
            }
        }
        enum class Result { FRAME_PENDING, STORED, DUPLICATE, FULL, REFUSED }
        private val verifier = LinkJwsVerifier(binding.peerSpki, binding.peerKeyId)
        private var transfer: Int? = null
        private var next = 0
        private var frames = 0
        private var length = 0
        private var started = 0L
        private var bytes = ByteArrayOutputStream()

        @Synchronized fun accept(frame: ByteArray, now: Long, clockTrusted: Boolean): Result {
            if (!clockTrusted || now < 0 || now >= binding.expiresAt || frame.size !in (HEADER_BYTES + 1)..512) return refuse()
            val input = ByteBuffer.wrap(frame)
            if (input.get().toInt() != 1) return refuse()
            val id = input.int
            val index = input.short.toInt() and 0xffff
            val total = input.short.toInt() and 0xffff
            val expectedLength = input.int
            if (total !in 1..8192 || expectedLength !in 1..LinkOutbox.MAX_EVENT_BYTES || index >= total) return refuse()
            if (index == 0) {
                transfer = id; next = 0; frames = total; length = expectedLength; started = now
                bytes = ByteArrayOutputStream(minOf(length, 1024))
            }
            if (id != transfer || index != next || total != frames || expectedLength != length || now - started > 30_000 || bytes.size() + input.remaining() > length) return refuse()
            bytes.write(frame, HEADER_BYTES, input.remaining()); next++
            if (next < frames) return Result.FRAME_PENDING
            if (bytes.size() != length) return refuse()
            val message = runCatching {
                Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(bytes.toByteArray())).toString()
            }.getOrNull() ?: return refuse()
            reset()
            return acceptMessage(message, now, clockTrusted)
        }

        @Synchronized fun acceptMessage(message: String, now: Long, clockTrusted: Boolean): Result {
            if (!clockTrusted || now < 0 || now >= binding.expiresAt || message.toByteArray(Charsets.UTF_8).size !in 1..LinkOutbox.MAX_EVENT_BYTES) return Result.REFUSED
            val envelope = verifier.verify(message, "ooro-link-msg+jws") ?: return Result.REFUSED
            val valid = runCatching {
                val fields = envelope.keys().asSequence().toSet()
                require(fields == setOf("v", "eid", "typ", "obs", "exp", "seq", "boot", "gid", "sealed") ||
                    fields == setOf("v", "eid", "typ", "obs", "exp", "seq", "boot", "gid", "sealed", "peerSealed") ||
                    fields == setOf("v", "eid", "typ", "obs", "exp", "seq", "boot", "gid", "locationExp", "sealed", "peerSealed"))
                require(envelope.getInt("v") == 1 && envelope.getString("gid") == binding.grantId)
                UUID.fromString(envelope.getString("eid")); UUID.fromString(envelope.getString("boot"))
                require(envelope.getLong("seq") >= 0)
                val observed = envelope.getLong("obs")
                val expiry = envelope.getLong("exp")
                require(observed >= 0 && observed <= now + 300_000 && expiry > now && expiry <= binding.expiresAt && expiry > observed && expiry - observed <= 3_600_000)
                val type = envelope.getString("typ")
                require(type in binding.allowedTypes)
                if (type == "DRIVER_LOCATION") {
                    require(envelope.has("locationExp"))
                    val locationExpiry = envelope.getLong("locationExp")
                    require(locationExpiry > now && locationExpiry <= now + 20_000 && expiry <= locationExpiry)
                } else require(!envelope.has("locationExp"))
                require(envelope.getString("sealed").split('.').size == 5)
                if (envelope.getString("typ") == "DRIVER_LOCATION") {
                    val peerSealed = envelope.getString("peerSealed")
                    val protected = peerSealed.substringBefore('.').let { part ->
                        org.json.JSONObject(String(Base64.getUrlDecoder().decode(part), Charsets.UTF_8))
                    }
                    require(peerSealed.split('.').size == 5)
                    require(protected.getString("alg") == "ECDH-ES" && protected.getString("enc") == "A256GCM")
                    require(protected.getString("typ") == "ooro-link-peer+jwe" && protected.getString("kid") == binding.localKeyId)
                }
            }.isSuccess
            if (!valid) return Result.REFUSED
            return when (peerOutbox.enqueue(message)) {
                LinkOutbox.EnqueueResult.STORED -> Result.STORED
                LinkOutbox.EnqueueResult.DUPLICATE -> Result.DUPLICATE
                LinkOutbox.EnqueueResult.FULL -> Result.FULL
                LinkOutbox.EnqueueResult.CONFLICT -> Result.REFUSED
            }
        }
        private fun reset() { transfer = null; next = 0; frames = 0; length = 0; bytes.reset() }
        private fun refuse(): Result { reset(); return Result.REFUSED }
    }
}
