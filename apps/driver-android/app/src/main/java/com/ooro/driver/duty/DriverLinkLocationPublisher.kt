package com.ooro.driver.duty

import android.content.Context
import android.location.Location
import android.bluetooth.BluetoothDevice
import com.ooro.driver.network.DriverApi
import com.ooro.link.LinkDriverLocation
import com.ooro.link.LinkDriverLocationCodec
import com.ooro.link.LinkOutbox
import com.ooro.link.LinkPeerAuthorization
import com.ooro.link.LinkGattHandshake
import com.ooro.link.LinkGattPeerGate
import com.ooro.link.LinkReceiptVerifier
import com.ooro.link.LinkSigningIdentity
import com.ooro.link.LinkBleFrames
import com.ooro.link.LinkLocationLeaseRenewal
import java.time.Instant
import java.util.UUID

/** Creates durable origin messages and uses authenticated HTTPS until the BLE handshake is accepted. */
internal class DriverLinkLocationPublisher(
    context: Context,
    private val api: DriverApi,
    private val installationId: String,
    private val driverId: String,
    private val now: () -> Long = System::currentTimeMillis,
) {
    private val app = context.applicationContext
    private val counters = app.getSharedPreferences("ooro_link_source_v1", Context.MODE_PRIVATE)
    private var identity: LinkSigningIdentity? = null
    private var binding: com.ooro.link.LinkPeerBinding? = null
    private var grantToken: String? = null
    private var signingSpki: String? = null
    private var signingKid: String? = null
    private var trustedClockOffsetMillis = 0L
    private var backendKey: LinkDriverLocationCodec.BackendSealingKey? = null
    private var receipts: LinkReceiptVerifier? = null
    private var outbox: LinkOutbox? = null
    private var peerOutbox: LinkOutbox? = null
    private var peerReceiver: LinkBleFrames.Receiver? = null
    private var nextGrantCheckAt = 0L
    private var nextFlushAt = 0L

    suspend fun start() {
        val key = LinkSigningIdentity.getOrCreate(app)
        val config = api.linkConfiguration(installationId)
        val signing = config.getJSONObject("signing")
        val sealing = config.getJSONObject("sealing")
        val signer = LinkPeerAuthorization(signing.getString("spki"), signing.getString("kid"), key.keyId, key.publicSpki)
        api.enrollLinkIdentity(installationId, key.keyId, key.publicSpki, key.enrollmentProof(installationId))
        identity = key
        signingSpki = signing.getString("spki")
        signingKid = signing.getString("kid")
        outbox = LinkOutbox(app, key.keyId)
        receipts = LinkReceiptVerifier(signing.getString("spki"), signing.getString("kid"))
        backendKey = LinkDriverLocationCodec.BackendSealingKey(sealing.getString("kid"), sealing.getString("spki"))
        refreshGrant(signer)
        flush(force = true)
    }

    suspend fun publish(fix: Location, observedAt: Instant, provider: String) {
        val source = linkSource(provider) ?: return
        val key = identity ?: return
        val grant = binding ?: return
        if (now() >= grant.expiresAt || now() >= nextGrantCheckAt) {
            runCatching {
                val config = api.linkConfiguration(installationId).getJSONObject("signing")
                refreshGrant(LinkPeerAuthorization(config.getString("spki"), config.getString("kid"), key.keyId, key.publicSpki))
            }
                .onFailure { if (trustedNow() >= (binding?.locationAuthorizationExpiresAt ?: 0L)) return }
        }
        val current = binding ?: return
        if (current.localKeyId != key.keyId || current.driverId != driverId || current.assignmentEpoch.isBlank()) return
        if (fix.isFromMockProvider || !fix.latitude.isFinite() || !fix.longitude.isFinite() ||
            fix.latitude !in -90.0..90.0 || fix.longitude !in -180.0..180.0 ||
            !fix.hasAccuracy() || !fix.accuracy.isFinite() || fix.accuracy < 0f) return
        val sequence = nextSequence()
        val location = LinkDriverLocation(
            eventId = UUID.randomUUID().toString(), driverId = driverId, installationId = installationId,
            screenId = current.screenId ?: return, shiftId = current.assignmentEpoch,
            assignmentEpoch = current.assignmentEpoch, observedAtMillis = observedAt.toEpochMilli(),
            latitude = fix.latitude, longitude = fix.longitude, accuracyMeters = fix.accuracy.toDouble(),
            speedMetersPerSecond = if (fix.hasSpeed() && fix.speed.isFinite() && fix.speed >= 0f) fix.speed.toDouble() else null,
            bearingDegrees = if (fix.hasBearing() && fix.bearing.isFinite() && fix.bearing >= 0f && fix.bearing < 360f) fix.bearing.toDouble() else null,
            source = source, sourceSequence = sequence,
        )
        val encoded = LinkDriverLocationCodec.encode(key, current, backendKey ?: return, bootId(), location, now())
        val queue = outbox ?: return
        check(queue.enqueue(encoded) in setOf(LinkOutbox.EnqueueResult.STORED, LinkOutbox.EnqueueResult.DUPLICATE)) {
            "Link durable queue is full or event identity conflicted"
        }
        if (now() >= nextFlushAt) flush()
    }

    private suspend fun refreshGrant(signer: LinkPeerAuthorization) {
        val response = api.currentLinkGrant(installationId, identity?.keyId ?: return)
        val token = response.getString("grant")
        val epoch = response.getString("assignmentEpoch")
        val serverNow = Instant.parse(response.getString("serverTime")).toEpochMilli()
        require(kotlin.math.abs(now() - serverNow) <= MAX_CLOCK_SKEW_MILLIS) { "Device clock is outside the trusted Link grant window" }
        val verified = signer.bootstrapForOrigin(token, epoch, serverNow, clockTrusted = true)
            ?: throw IllegalStateException("The current Link grant could not be verified")
        require(verified.driverId == driverId && verified.localKeyId == identity?.keyId)
        binding = verified
        grantToken = token
        peerOutbox = LinkOutbox(app, verified.peerKeyId)
        peerReceiver = LinkBleFrames.Receiver(verified, peerOutbox!!)
        trustedClockOffsetMillis = serverNow - now()
        nextGrantCheckAt = now() + GRANT_REFRESH_MILLIS
    }

    fun pendingMessages(): List<String> = outbox?.pending(trustedNow(), 20)?.map { it.message } ?: emptyList()
    fun currentGrantId(): String? = binding?.grantId
    fun acknowledgeReceipt(receipt: String): Boolean = receipts?.let { outbox?.acknowledge(receipt, it) } == true
    fun acceptPeerMessage(message: String): Boolean {
        val receiver = peerReceiver ?: return false
        return receiver.acceptMessage(message, trustedNow(), clockTrusted = true) in setOf(
            LinkBleFrames.Receiver.Result.STORED, LinkBleFrames.Receiver.Result.DUPLICATE,
        )
    }
    /** A connected screen may relay a fresh server-signed lease while the phone has no HTTPS path. */
    fun acceptPeerLocationLease(message: String): Boolean {
        val key = identity ?: return false
        val current = binding ?: return false
        val signer = LinkPeerAuthorization(signingSpki ?: return false, signingKid ?: return false, key.keyId, key.publicSpki)
        val renewed = LinkLocationLeaseRenewal.accept(message, signer, current, trustedNow()) ?: return false
        binding = renewed.binding
        grantToken = renewed.token
        nextGrantCheckAt = now() + GRANT_REFRESH_MILLIS
        return true
    }

    fun gattPeerGate(): LinkGattPeerGate? {
        val key = identity ?: return null
        val initialBinding = binding ?: return null
        if (grantToken == null) return null
        val backendSpki = signingSpki ?: return null
        val backendKid = signingKid ?: return null
        var handshake: LinkGattHandshake? = null
        return object : LinkGattPeerGate {
            override fun authorize(device: BluetoothDevice): Boolean = stillAuthorized()
            override fun stillAuthorized(): Boolean {
                val current = binding ?: return false
                return current.localKeyId == key.keyId && current.grantId == initialBinding.grantId &&
                    current.assignmentEpoch == initialBinding.assignmentEpoch && trustedNow() < current.expiresAt
            }
            override fun beginHandshake(device: BluetoothDevice): ByteArray? {
                if (!stillAuthorized()) return null
                val current = binding ?: return null
                val currentToken = grantToken ?: return null
                val value = LinkGattHandshake.phone(key, backendSpki, backendKid, currentToken, current)
                handshake = value
                return value.begin(trustedNow(), clockTrusted = true)?.toByteArray(Charsets.UTF_8)
            }
            override fun handshake(device: BluetoothDevice, fromPhone: Boolean, packet: ByteArray): ByteArray? {
                if (fromPhone || !stillAuthorized() || packet.size !in 2..8192) return null
                val current = handshake ?: return null
                return current.receive(String(packet, Charsets.UTF_8), trustedNow(), clockTrusted = true)
                    ?.toByteArray(Charsets.UTF_8)
            }
            override fun sessionAuthenticated(device: BluetoothDevice): Boolean =
                stillAuthorized() && handshake?.state == LinkGattHandshake.State.AUTHENTICATED
            override fun handshakeFailed(device: BluetoothDevice): Boolean = handshake?.state == LinkGattHandshake.State.FAILED
            override fun receive(device: BluetoothDevice, fromPhone: Boolean, frame: ByteArray): ByteArray? = null
        }
    }

    internal suspend fun flush(force: Boolean = false): List<String> {
        val queue = outbox ?: return emptyList()
        val verifier = receipts ?: return emptyList()
        if (!force && now() < nextFlushAt) return emptyList()
        nextFlushAt = now() + FLUSH_INTERVAL_MILLIS
        val pending = queue.pending(trustedNow(), 20)
        if (pending.isNotEmpty()) {
            val returned = runCatching { api.deliverLinkMessages(installationId, pending.map { it.message }) }.getOrNull()
            returned?.take(pending.size)?.forEach { receipt -> if (receipt != null) queue.acknowledge(receipt, verifier) }
        }
        val peer = peerOutbox ?: return emptyList()
        val peerPending = peer.pending(trustedNow(), 20)
        if (peerPending.isNotEmpty()) {
            val returned = runCatching { api.deliverLinkMessages(installationId, peerPending.map { it.message }) }.getOrNull()
            returned?.take(peerPending.size)?.forEach { receipt -> if (receipt != null) peer.acknowledge(receipt, verifier) }
        }
        // Keep backend acknowledgements durable and resend them over BLE until the screen
        // verifies one. This is intentionally separate from the phone-origin outbox.
        return peer.history().asSequence().filter { it.state == LinkOutbox.State.ACCEPTED }
            .mapNotNull { it.receipt }.toList().takeLast(20)
    }

    private fun bootId(): String = synchronized(counters) {
        counters.getString("boot", null) ?: UUID.randomUUID().toString().also {
            check(counters.edit().putString("boot", it).commit()) { "Link boot identity could not be stored" }
        }
    }

    private fun trustedNow(): Long = now() + trustedClockOffsetMillis

    private fun nextSequence(): Long = synchronized(counters) {
        val previous = counters.getLong("sequence", 0)
        check(previous < Long.MAX_VALUE) { "Link source sequence exhausted" }
        val next = previous + 1
        check(counters.edit().putLong("sequence", next).commit()) { "Link source sequence could not be stored" }
        next
    }

    companion object {
        /** An unknown provider is not published under another provider's name. */
        internal fun linkSource(provider: String): LinkDriverLocation.Source? = when (provider) {
            "FUSED" -> LinkDriverLocation.Source.FUSED_HIGH_ACCURACY
            "NATIVE_GNSS" -> LinkDriverLocation.Source.ANDROID_GNSS
            else -> null
        }
        private const val GRANT_REFRESH_MILLIS = 5_000L
        private const val FLUSH_INTERVAL_MILLIS = 5_000L
        private const val MAX_CLOCK_SKEW_MILLIS = 120_000L
    }
}
