package com.ooro.link

import android.content.Context
import org.json.JSONObject
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.util.Base64
import java.util.UUID

/** Durable origin queue. BLE transport is deliberately unregistered until physical acceptance passes. */
class LinkOutbox(context: Context, internal val producerKeyId: String) {
    private val prefs = context.applicationContext.getSharedPreferences("ooro_link_outbox_v1", Context.MODE_PRIVATE)

    enum class State { PENDING, ACCEPTED, QUARANTINED }
    enum class EnqueueResult { STORED, DUPLICATE, CONFLICT, FULL }
    data class Entry(val eventId: String, val producerKeyId: String, val digest: String, val message: String,
                     val expiresAt: Long, val state: State, val receipt: String?, val reason: String?)

    /**
     * Internal origin storage, called only after the trusted origin signer seals/signs a message.
     * Checks wire shape, not origin authority. This is not a BLE peer-admission API: a future receiver
     * must independently verify the origin signature and assignment grant before accepting a peer.
     */
    fun enqueue(message: String): EnqueueResult = synchronized(lock) {
        val entry = parseMessage(message)
        val key = storageKey(entry.eventId)
        val existing = prefs.getString(key, null)
        if (existing != null) {
            val saved = decode(existing)
            return@synchronized if (saved.digest == entry.digest) EnqueueResult.DUPLICATE else EnqueueResult.CONFLICT
        }
        // Include all retained records, including receipts and quarantines. Never evict evidence to fit.
        val encoded = encode(entry)
        if (storedBytes() + storageCost(entry) > MAX_QUEUE_BYTES) {
            return@synchronized EnqueueResult.FULL
        }
        check(prefs.edit().putString(key, encoded).commit()) { "Link queue write failed" }
        EnqueueResult.STORED
    }

    /** Direct HTTPS and relay use the same IDs. A peer ACK never changes state or removes a row. */
    fun pending(now: Long, limit: Int = 20): List<Entry> = synchronized(lock) {
        require(now >= 0 && limit in 1..20)
        val own = entries()
        val expired = own.filter { it.state == State.PENDING && it.expiresAt <= now }
        if (expired.isNotEmpty()) {
            val editor = prefs.edit()
            expired.forEach { editor.putString(storageKey(it.eventId), encode(it.copy(state = State.QUARANTINED, reason = "EXPIRED"))) }
            check(editor.commit()) { "Link expiry quarantine failed" }
        }
        own.filter { it.state == State.PENDING && it.expiresAt > now }.take(limit)
    }

    /** Only a server-signed receipt bound to this exact source/event/content can release a record. */
    fun acknowledge(receipt: String, verifier: LinkReceiptVerifier): Boolean = synchronized(lock) {
        val body = verifier.verify(receipt) ?: return@synchronized false
        val eventId = body.optString("eid")
        val encoded = prefs.getString(storageKey(eventId), null) ?: return@synchronized false
        val entry = decode(encoded)
        if (body.optString("src") != producerKeyId || body.optString("dig") != entry.digest) return@synchronized false
        val state = when (body.optString("res")) {
            "ACCEPTED" -> State.ACCEPTED
            "REJECTED" -> State.QUARANTINED
            "RETRY" -> return@synchronized false
            else -> return@synchronized false
        }
        // Accepted is terminal. A delayed rejection cannot undo a previously authenticated acceptance.
        if (entry.state == State.ACCEPTED) return@synchronized state == State.ACCEPTED
        val reason = if (body.isNull("code")) null else body.optString("code").take(100)
        val updated = encode(entry.copy(state = state, receipt = receipt, reason = reason))
        if (storedBytes() - storageCost(entry) + storageCost(entry.copy(state = state, receipt = receipt, reason = reason)) > MAX_QUEUE_BYTES) return@synchronized false
        check(prefs.edit().putString(storageKey(eventId), updated).commit()) { "Link receipt write failed" }
        true
    }

    /** Retained diagnostics contain no decrypted telemetry and are scoped to this producer key. */
    fun history(): List<Entry> = synchronized(lock) { entries() }

    private fun entries(): List<Entry> = prefs.all.values.mapNotNull { value ->
        (value as? String)?.let { runCatching { decode(it) }.getOrNull() }
    }.filter { it.producerKeyId == producerKeyId }

    // Reserve room before capture, so a full queue can always retain its authenticated receipt.
    private fun storageCost(entry: Entry) = encode(entry).toByteArray(StandardCharsets.UTF_8).size + if (entry.receipt == null) RECEIPT_RESERVE_BYTES else 0
    private fun storedBytes() = prefs.all.values.sumOf { value ->
        if (value !is String) 0 else runCatching { storageCost(decode(value)) }
            .getOrDefault(value.toByteArray(StandardCharsets.UTF_8).size + RECEIPT_RESERVE_BYTES)
    }

    private fun storageKey(eventId: String) = "$producerKeyId:$eventId"

    private fun parseMessage(message: String): Entry {
        require(message.toByteArray(StandardCharsets.UTF_8).size <= MAX_EVENT_BYTES)
        val parts = message.split('.')
        require(parts.size == 3)
        val header = JSONObject(String(Base64.getUrlDecoder().decode(parts[0]), StandardCharsets.UTF_8))
        require(header.getString("alg") == "ES256" && header.getString("typ") == "ooro-link-msg+jws")
        require(header.getString("kid") == producerKeyId && !header.has("crit") && !header.has("b64"))
        require(Base64.getUrlDecoder().decode(parts[2]).size == 64)
        val body = JSONObject(String(Base64.getUrlDecoder().decode(parts[1]), StandardCharsets.UTF_8))
        require(body.getInt("v") == 1)
        val eventId = body.getString("eid").also { UUID.fromString(it) }
        val type = body.getString("typ").also { require(it in setOf("HEARTBEAT", "PULSE_BATCH", "DRIVER_LOCATION")) }
        if (type == "DRIVER_LOCATION") {
            val peerSealed = body.getString("peerSealed")
            require(peerSealed.split('.').size == 5)
        } else if (body.has("peerSealed") && !body.isNull("peerSealed")) {
            require(body.getString("peerSealed").split('.').size == 5)
        }
        val observed = body.getLong("obs").also { require(it >= 0) }
        val sequence = body.getLong("seq").also { require(it >= 0) }
        val boot = body.getString("boot").also { UUID.fromString(it) }
        val expiry = body.getLong("exp").also { require(it > observed) }
        val sealed = body.getString("sealed").also { require(it.split('.').size == 5) }
        val digest = MessageDigest.getInstance("SHA-256")
            .digest(listOf(eventId, type, observed, sequence, boot, sealed).joinToString("\n").toByteArray(StandardCharsets.UTF_8))
        return Entry(eventId, producerKeyId, Base64.getUrlEncoder().withoutPadding().encodeToString(digest), message, expiry, State.PENDING, null, null)
    }

    private fun encode(entry: Entry) = JSONObject().put("eid", entry.eventId).put("src", entry.producerKeyId)
        .put("dig", entry.digest).put("msg", entry.message).put("exp", entry.expiresAt)
        .put("state", entry.state.name).put("receipt", entry.receipt ?: JSONObject.NULL).put("reason", entry.reason ?: JSONObject.NULL).toString()

    private fun decode(value: String): Entry {
        val body = JSONObject(value)
        return Entry(body.getString("eid"), body.getString("src"), body.getString("dig"), body.getString("msg"),
            body.getLong("exp"), State.valueOf(body.getString("state")),
            if (body.isNull("receipt")) null else body.getString("receipt"), if (body.isNull("reason")) null else body.getString("reason"))
    }

    companion object {
        const val MAX_EVENT_BYTES = 32 * 1024
        const val MAX_QUEUE_BYTES = 1024 * 1024
        private const val RECEIPT_RESERVE_BYTES = 9 * 1024
        private val lock = Any()
    }
}
