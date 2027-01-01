package com.ooro.screenplayer

import android.bluetooth.BluetoothDevice
import android.content.Context
import com.ooro.link.LinkBleFrames
import com.ooro.link.LinkGattHandshake
import com.ooro.link.LinkGattPeerGate
import com.ooro.link.LinkGattPeripheral
import com.ooro.link.LinkDriverLocation
import com.ooro.link.LinkDriverLocationCodec
import com.ooro.link.LinkOutbox
import com.ooro.link.LinkPeerAuthorization
import com.ooro.link.LinkReceiptVerifier
import com.ooro.link.LinkSigningIdentity
import com.ooro.link.LinkPulseBatchCodec
import com.ooro.screenplayer.data.OoroDatabase
import com.ooro.screenplayer.pulse.ScreenPulseAuthorization
import android.os.SystemClock
import com.ooro.screenplayer.api.DeviceApi
import com.ooro.screenplayer.model.DeviceCredentials
import java.util.UUID

/** Screen-side BLE lifecycle and durable inbox. Radio connection never identifies the phone. */
internal class ScreenLinkGattRuntime(
    context: Context,
    private val grants: LinkGrantStore,
    private val identity: LinkSigningIdentity,
    private val signingSpki: String,
    private val signingKid: String,
    private val receipts: LinkReceiptVerifier,
    private val db: OoroDatabase,
    private val backendKey: LinkDriverLocationCodec.BackendSealingKey,
    private val producerId: String,
    private val enabled: () -> Boolean,
    private val onPhoneLocation: (LinkDriverLocation) -> Unit = {},
    private val onState: (String) -> Unit = {},
    private val pulseEnabled: () -> Boolean = { com.ooro.screenplayer.BuildConfig.PULSE_ENABLED },
    private val peerMessageSender: ((String) -> Boolean)? = null,
) : AutoCloseable {
    private val app = context.applicationContext
    private var handshake: LinkGattHandshake? = null
    private var receiver: LinkBleFrames.Receiver? = null
    private var inbox: LinkOutbox? = null
    private var peripheral: LinkGattPeripheral? = null
    private val screenOutbox = LinkOutbox(app, identity.keyId)
    private val sourcePrefs = app.getSharedPreferences("ooro_link_source_v1", Context.MODE_PRIVATE)
    private val sentGrantTokens = mutableMapOf<String, String>()
    @Volatile private var connectedDevice: BluetoothDevice? = null
    @Volatile private var lastLocationObservedAt = -1L

    private val gate = object : LinkGattPeerGate {
        override fun authorize(device: BluetoothDevice): Boolean {
            if (!enabled() || grants.trustedServerNow() == null || grants.currentPhoneKeyIds().isEmpty()) return false
            connectedDevice = device
            handshake = LinkGattHandshake.screen(identity, signingSpki, signingKid, grants::matching)
            receiver = null
            inbox = null
            return true
        }

        override fun stillAuthorized(): Boolean {
            if (!enabled()) return false
            val trustedNow = grants.trustedServerNow() ?: return false
            val binding = handshake?.peerBinding ?: return grants.currentPhoneKeyIds().isNotEmpty()
            return binding.expiresAt > trustedNow && grants.matching(binding.peerKeyId, binding.assignmentEpoch) != null
        }

        override fun beginHandshake(device: BluetoothDevice): ByteArray? = null

        override fun handshake(device: BluetoothDevice, fromPhone: Boolean, packet: ByteArray): ByteArray? {
            if (!fromPhone || !stillAuthorized() || packet.size !in 2..8192) return null
            val trustedNow = grants.trustedServerNow() ?: return null
            val response = runCatching {
                handshake?.receive(String(packet, Charsets.UTF_8), trustedNow, clockTrusted = true)
            }.getOrNull()
            val binding = handshake?.peerBinding
            if (binding != null && receiver == null) {
                val peerInbox = LinkOutbox(app, binding.peerKeyId)
                inbox = peerInbox
                receiver = LinkBleFrames.Receiver(binding, peerInbox)
                publishLatestLocation(binding, peerInbox, trustedNow)
            }
            return response?.toByteArray(Charsets.UTF_8)
        }

        override fun sessionAuthenticated(device: BluetoothDevice): Boolean =
            enabled() && handshake?.state == LinkGattHandshake.State.AUTHENTICATED && stillAuthorized()

        override fun handshakeFailed(device: BluetoothDevice): Boolean = handshake?.state == LinkGattHandshake.State.FAILED

        override fun receive(device: BluetoothDevice, fromPhone: Boolean, frame: ByteArray): ByteArray? {
            if (!fromPhone || !sessionAuthenticated(device)) return null
            val trustedNow = grants.trustedServerNow() ?: return null
            // Receipts use the same bounded BLE fragmentation as events, but have a distinct
            // backend signature. Only that signature can release a screen-origin batch.
            if (receivePeerReceiptFrame(frame, SystemClock.elapsedRealtime())) return null
            val attempt = runCatching { receiver?.accept(frame, trustedNow, clockTrusted = true) }
            if (attempt.isFailure) onState("Link frame was rejected; phone queue remains durable")
            val result = attempt.getOrNull()
            if (result == LinkBleFrames.Receiver.Result.STORED || result == LinkBleFrames.Receiver.Result.DUPLICATE) {
                val binding = handshake?.peerBinding ?: return null
                inbox?.let { publishLatestLocation(binding, it, trustedNow) }
            }
            return null
        }
    }
    private val controlReceiptAssembler = com.ooro.link.LinkGattControlAssembler()

    fun start(): Boolean {
        if (!enabled() || grants.trustedServerNow() == null) return false
        restoreLatestPosition()
        val value = peripheral ?: LinkGattPeripheral(app, gate, onState).also { peripheral = it }
        val started = runCatching { value.start() }.getOrElse {
            onState("Link Bluetooth permission or peripheral service is unavailable")
            false
        }
        if (!started) {
            value.close()
            if (peripheral === value) peripheral = null
        }
        return started
    }

    private fun restoreLatestPosition() {
        val trustedNow = grants.trustedServerNow() ?: return
        val authorization = LinkPeerAuthorization(signingSpki, signingKid, identity.keyId, identity.publicSpki)
        for (grant in grants.activeGrants()) {
            val binding = authorization.bootstrapForOrigin(grant.grantToken, grant.assignmentEpoch, trustedNow, clockTrusted = true) ?: continue
            publishLatestLocation(binding, LinkOutbox(app, grant.phoneKeyId), trustedNow)
        }
    }

    private fun publishLatestLocation(binding: com.ooro.link.LinkPeerBinding, queue: LinkOutbox, trustedNow: Long) {
        // Identity authentication belongs to the GATT session. Resolve the latest
        // server-signed purpose lease separately so the long-lived session never
        // extends the location-sharing authorization cached during its handshake.
        val token = grants.matching(binding.peerKeyId, binding.assignmentEpoch) ?: return
        val authorization = LinkPeerAuthorization(signingSpki, signingKid, identity.keyId, identity.publicSpki)
        val locationBinding = authorization.bootstrapForOrigin(token, binding.assignmentEpoch, trustedNow, clockTrusted = true)
            ?.takeIf { it.grantId == binding.grantId && it.localKeyId == binding.localKeyId &&
                it.locationAuthorizationExpiresAt > trustedNow } ?: return
        val latest = queue.history().asSequence().filter { it.state != LinkOutbox.State.QUARANTINED }
            .mapNotNull { LinkDriverLocationCodec.decodeForScreen(identity, locationBinding, it.message, trustedNow) }
            .maxByOrNull { it.observedAtMillis } ?: return
        if (latest.observedAtMillis <= lastLocationObservedAt) return
        lastLocationObservedAt = latest.observedAtMillis
        onPhoneLocation(latest)
    }

    suspend fun flush(credentials: DeviceCredentials, api: DeviceApi) {
        if (!enabled()) return
        val trustedNow = grants.trustedServerNow() ?: return
        stageScreenPulse(credentials, trustedNow)
        acknowledgePulseRows(credentials.screenId)
        sendLocationLeaseRenewals(trustedNow)
        sendPendingScreenPulseToPeer(trustedNow)
        val sent = mutableSetOf<String>()
        for (phoneKeyId in grants.currentPhoneKeyIds()) {
            val queue = LinkOutbox(app, phoneKeyId)
            val pending = queue.pending(trustedNow, 20)
            if (pending.isNotEmpty()) {
                val returned = runCatching { api.deliverLinkMessages(credentials, pending.map { it.message }) }.getOrNull()
                returned?.take(pending.size)?.forEach { receipt ->
                    if (receipt != null && queue.acknowledge(receipt, receipts)) {
                        sendReceiptToPhone(receipt)
                        sent += receipt
                    }
                }
            }
            queue.history().filter { it.state == LinkOutbox.State.ACCEPTED }.mapNotNull { it.receipt }
                .takeLast(20).filterNot { it in sent }.forEach(::sendReceiptToPhone)
        }
        val pending = screenOutbox.pending(trustedNow, 20)
        if (pending.isNotEmpty()) {
            val returned = runCatching { api.deliverLinkMessages(credentials, pending.map { it.message }) }.getOrNull()
            returned?.take(pending.size)?.forEach { receipt -> if (receipt != null) screenOutbox.acknowledge(receipt, receipts) }
            acknowledgePulseRows(credentials.screenId)
        }
    }

    internal suspend fun stageScreenPulse(credentials: DeviceCredentials, trustedNow: Long) {
        if (!pulseEnabled() || credentials.screenId.isBlank() || producerId != credentials.deviceId) return
        val localAuthorization = ScreenPulseAuthorization.current(SystemClock.elapsedRealtime()) ?: return
        if (localAuthorization.screenId != credentials.screenId || localAuthorization.producerId != producerId) return
        val verifier = LinkPeerAuthorization(signingSpki, signingKid, identity.keyId, identity.publicSpki)
        val boot = sourcePrefs.getString("boot", null) ?: UUID.randomUUID().toString().also {
            check(sourcePrefs.edit().putString("boot", it).commit()) { "Link source boot identity could not be stored" }
        }
        val counterKey = "${identity.keyId}.sequence"
        var sequence = sourcePrefs.getLong(counterKey, 0L)
        val candidates = grants.activeGrants().filter { it.assignmentEpoch == localAuthorization.shiftId }
        for (candidate in candidates) {
            val peerBinding = verifier.bootstrapForOrigin(candidate.grantToken, candidate.assignmentEpoch, trustedNow, clockTrusted = true) ?: continue
            if (peerBinding.localKeyId != identity.keyId || peerBinding.peerKeyId != candidate.phoneKeyId || "PULSE_BATCH" !in peerBinding.allowedTypes) continue
            for (batch in db.screenPulseDao().pending(credentials.screenId, localAuthorization.shiftId, 20)) {
                if (ScreenPulseAuthorization.current(SystemClock.elapsedRealtime()) != localAuthorization) return
                if (runCatching { org.json.JSONObject(batch.payload).getJSONObject("producer").getString("id") != producerId }.getOrDefault(true)) continue
                if (sequence == Long.MAX_VALUE) return
                val message = runCatching { LinkPulseBatchCodec.encode(identity, peerBinding, backendKey, boot, sequence, batch.payload, trustedNow) }.getOrNull() ?: continue
                if (screenOutbox.enqueue(message) == LinkOutbox.EnqueueResult.STORED) {
                    sequence++
                    check(sourcePrefs.edit().putLong(counterKey, sequence).commit()) { "Link source sequence could not be stored" }
                }
            }
        }
    }

    private fun sendLocationLeaseRenewals(trustedNow: Long) {
        val device = connectedDevice ?: return
        val verifier = LinkPeerAuthorization(signingSpki, signingKid, identity.keyId, identity.publicSpki)
        for (candidate in grants.activeGrants()) {
            val token = candidate.grantToken
            val binding = verifier.bootstrapForOrigin(token, candidate.assignmentEpoch, trustedNow, clockTrusted = true) ?: continue
            if (binding.localKeyId != identity.keyId || binding.peerKeyId != candidate.phoneKeyId ||
                binding.locationAuthorizationExpiresAt <= trustedNow || binding.locationAuthorizationExpiresAt > trustedNow + 20_000) continue
            if (sentGrantTokens[candidate.phoneKeyId] == token) continue
            val message = com.ooro.link.LinkLocationLeaseRenewal.message(token, verifier, binding, trustedNow) ?: continue
            if (peripheral?.sendMessage(device, message) == true) sentGrantTokens[candidate.phoneKeyId] = token
        }
    }

    internal suspend fun acknowledgePulseRows(screenId: String) {
        for (entry in screenOutbox.history()) {
            when (entry.state) {
                LinkOutbox.State.ACCEPTED -> db.screenPulseDao().acknowledge(entry.eventId, screenId)
                LinkOutbox.State.QUARANTINED -> db.screenPulseDao().quarantine(entry.eventId, screenId, entry.reason ?: "LINK_REJECTED")
                LinkOutbox.State.PENDING -> Unit
            }
        }
    }

    internal fun acceptBackendReceipt(receipt: String): Boolean = screenOutbox.acknowledge(receipt, receipts)

    internal fun receivePeerReceiptFrame(frame: ByteArray, now: Long): Boolean {
        val receipt = runCatching { controlReceiptAssembler.accept(frame, now) }.getOrNull() ?: return false
        return acceptBackendReceipt(String(receipt, Charsets.UTF_8))
    }

    private fun sendPendingScreenPulseToPeer(trustedNow: Long) {
        val pending = screenOutbox.pending(trustedNow, 20)
        val sender = peerMessageSender
        if (sender != null) {
            pending.forEach { sender(it.message) }
            return
        }
        val device = connectedDevice ?: return
        pending.forEach { entry -> peripheral?.sendMessage(device, entry.message) }
    }

    private fun sendReceiptToPhone(receipt: String) {
        val device = connectedDevice ?: return
        peripheral?.sendMessage(device, receipt)
    }

    override fun close() {
        peripheral?.close()
        peripheral = null
        handshake = null
        receiver = null
        inbox = null
        connectedDevice = null
    }
}
