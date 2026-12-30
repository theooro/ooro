package com.ooro.link

import android.annotation.SuppressLint
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattServer
import android.bluetooth.BluetoothGattServerCallback
import android.bluetooth.BluetoothGattService
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertiseSettings
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.os.ParcelUuid
import android.os.Handler
import android.os.Looper
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean

/** Callbacks must use the existing backend grant and Link frame verifier; BLE addresses are never identity. */
interface LinkGattPeerGate {
    fun authorize(device: BluetoothDevice): Boolean
    fun stillAuthorized(): Boolean
    fun receive(device: BluetoothDevice, fromPhone: Boolean, frame: ByteArray): ByteArray?
}

internal object LinkGattCccdPolicy {
    enum class Decision { ENABLE, DISABLE, REFUSE }

    val DESCRIPTOR_UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")
    val ENABLE_VALUE = byteArrayOf(0x01, 0x00)
    val DISABLE_VALUE = byteArrayOf(0x00, 0x00)

    fun decide(running: Boolean, authorized: Boolean, descriptorUuid: UUID, characteristicUuid: UUID,
        preparedWrite: Boolean, offset: Int, value: ByteArray): Decision {
        if (!running || !authorized || descriptorUuid != DESCRIPTOR_UUID || characteristicUuid != LinkGattPeripheral.SCREEN_TO_PHONE ||
            preparedWrite || offset != 0) return Decision.REFUSE
        return when {
            value.contentEquals(ENABLE_VALUE) -> Decision.ENABLE
            value.contentEquals(DISABLE_VALUE) -> Decision.DISABLE
            else -> Decision.REFUSE
        }
    }

    fun shouldCommitSubscription(decision: Decision, responseQueued: Boolean): Boolean =
        responseQueued && decision != Decision.REFUSE
}

internal object LinkGattConnectionPolicy {
    fun shouldAccept(running: Boolean, successful: Boolean, peerAuthorized: Boolean): Boolean =
        running && successful && peerAuthorized
}

/** Screen-side peripheral. Advertisement contains only the service UUID and no device identity. */
@SuppressLint("MissingPermission")
class LinkGattPeripheral(private val context: Context, private val gate: LinkGattPeerGate,
    private val onState: (String) -> Unit = {}) : AutoCloseable {
    private val manager = context.getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager
    private val active = ConcurrentHashMap<String, BluetoothDevice>()
    private val subscribed = ConcurrentHashMap.newKeySet<String>()
    private var server: BluetoothGattServer? = null
    private var advertiser: android.bluetooth.le.BluetoothLeAdvertiser? = null
    private var tx: BluetoothGattCharacteristic? = null
    private val running = AtomicBoolean(false)
    private var advertiseCallback: AdvertiseCallback? = null

    private val callback = object : BluetoothGattServerCallback() {
        override fun onServiceAdded(status: Int, service: BluetoothGattService) {
            if (status != BluetoothGatt.GATT_SUCCESS || !running.get()) { close(); return }
            val peripheral = advertiser ?: return
            val listener = object : AdvertiseCallback() {
                override fun onStartFailure(errorCode: Int) { onState("Link advertising failed ($errorCode)"); close() }
                override fun onStartSuccess(settingsInEffect: AdvertiseSettings) { onState("Link peripheral advertising service UUID") }
            }
            advertiseCallback = listener
            peripheral.startAdvertising(AdvertiseSettings.Builder().setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY)
                .setConnectable(true).setTimeout(0).build(), AdvertiseData.Builder().addServiceUuid(ParcelUuid(LinkBleCapabilities.SERVICE_UUID)).build(), listener)
        }
        override fun onConnectionStateChange(device: BluetoothDevice, status: Int, newState: Int) {
            if (newState == BluetoothProfile.STATE_CONNECTED) {
                val peerAuthorized = if (running.get() && status == BluetoothGatt.GATT_SUCCESS)
                    runCatching { gate.authorize(device) }.getOrDefault(false) else false
                if (LinkGattConnectionPolicy.shouldAccept(running.get(), status == BluetoothGatt.GATT_SUCCESS, peerAuthorized)) {
                    active[device.address] = device
                }
                else {
                    onState("Link peer authorization refused")
                    disconnectPeer(device)
                }
            } else if (newState == BluetoothProfile.STATE_DISCONNECTED || status != BluetoothGatt.GATT_SUCCESS) {
                active.remove(device.address); subscribed.remove(device.address)
            }
        }
        override fun onDescriptorWriteRequest(device: BluetoothDevice, requestId: Int,
            descriptor: android.bluetooth.BluetoothGattDescriptor, preparedWrite: Boolean, responseNeeded: Boolean,
            offset: Int, value: ByteArray) {
            val authorized = running.get() && active[device.address] != null && gate.stillAuthorized()
            val decision = LinkGattCccdPolicy.decide(running.get(), authorized, descriptor.uuid,
                descriptor.characteristic.uuid, preparedWrite, offset, value)
            val disconnect = decision == LinkGattCccdPolicy.Decision.REFUSE && !authorized
            val priorValue = descriptor.value?.copyOf()
            val response = when (decision) {
                LinkGattCccdPolicy.Decision.ENABLE -> {
                    descriptor.value = LinkGattCccdPolicy.ENABLE_VALUE.copyOf()
                    BluetoothGatt.GATT_SUCCESS
                }
                LinkGattCccdPolicy.Decision.DISABLE -> {
                    descriptor.value = LinkGattCccdPolicy.DISABLE_VALUE.copyOf()
                    BluetoothGatt.GATT_SUCCESS
                }
                LinkGattCccdPolicy.Decision.REFUSE -> {
                    if (authorized) BluetoothGatt.GATT_REQUEST_NOT_SUPPORTED else BluetoothGatt.GATT_INSUFFICIENT_AUTHENTICATION
                }
            }
            val responseQueued = !responseNeeded || server?.sendResponse(device, requestId, response, 0, null) == true
            if (LinkGattCccdPolicy.shouldCommitSubscription(decision, responseQueued)) {
                when (decision) {
                    LinkGattCccdPolicy.Decision.ENABLE -> subscribed.add(device.address)
                    LinkGattCccdPolicy.Decision.DISABLE -> subscribed.remove(device.address)
                    LinkGattCccdPolicy.Decision.REFUSE -> Unit
                }
            } else if (decision != LinkGattCccdPolicy.Decision.REFUSE) {
                descriptor.value = priorValue ?: LinkGattCccdPolicy.DISABLE_VALUE.copyOf()
                onState("Link notification response unavailable; peer queue retained")
            }
            if (disconnect) disconnectPeer(device)
        }
        override fun onCharacteristicWriteRequest(device: BluetoothDevice, requestId: Int, characteristic: BluetoothGattCharacteristic,
            preparedWrite: Boolean, responseNeeded: Boolean, offset: Int, value: ByteArray) {
            val allowed = running.get() && characteristic.uuid == PHONE_TO_SCREEN && offset == 0 && !preparedWrite &&
                active[device.address] != null && gate.stillAuthorized()
            if (!allowed && active[device.address] != null && !gate.stillAuthorized()) disconnectPeer(device)
            val ack = if (allowed) runCatching { gate.receive(device, true, value) }.getOrNull() else null
            if (responseNeeded) server?.sendResponse(device, requestId,
                if (allowed) BluetoothGatt.GATT_SUCCESS else BluetoothGatt.GATT_INSUFFICIENT_AUTHENTICATION, 0, ack)
            if (ack != null) notify(device, ack)
        }
    }

    fun start(): Boolean {
        if (!running.compareAndSet(false, true)) return true
        val adapter = manager.adapter ?: return failStart()
        val peripheral = adapter.bluetoothLeAdvertiser ?: return failStart()
        val opened = manager.openGattServer(context, callback) ?: return failStart()
        val service = BluetoothGattService(LinkBleCapabilities.SERVICE_UUID, BluetoothGattService.SERVICE_TYPE_PRIMARY)
        val phoneToScreen = BluetoothGattCharacteristic(PHONE_TO_SCREEN,
            BluetoothGattCharacteristic.PROPERTY_WRITE or BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE,
            BluetoothGattCharacteristic.PERMISSION_WRITE)
        val screenToPhone = BluetoothGattCharacteristic(SCREEN_TO_PHONE,
            BluetoothGattCharacteristic.PROPERTY_NOTIFY, BluetoothGattCharacteristic.PERMISSION_READ)
        screenToPhone.addDescriptor(android.bluetooth.BluetoothGattDescriptor(LinkGattCccdPolicy.DESCRIPTOR_UUID,
            android.bluetooth.BluetoothGattDescriptor.PERMISSION_READ or android.bluetooth.BluetoothGattDescriptor.PERMISSION_WRITE))
        service.addCharacteristic(phoneToScreen); service.addCharacteristic(screenToPhone)
        if (!opened.addService(service)) { opened.close(); return failStart() }
        server = opened; advertiser = peripheral; tx = screenToPhone
        onState("Link GATT service starting")
        return true
    }

    fun notify(device: BluetoothDevice, frame: ByteArray): Boolean {
        if (!running.get() || frame.size !in 1..512 || active[device.address] == null) return false
        if (!gate.stillAuthorized()) { disconnectPeer(device); return false }
        if (!subscribed.contains(device.address)) return false
        val characteristic = tx ?: return false
        characteristic.value = frame
        return server?.notifyCharacteristicChanged(device, characteristic, false) == true
    }

    private fun failStart(): Boolean { close(); return false }
    private fun disconnectPeer(device: BluetoothDevice) {
        active.remove(device.address); subscribed.remove(device.address)
        runCatching { server?.cancelConnection(device) }
    }
    override fun close() {
        if (!running.getAndSet(false)) return
        advertiseCallback?.let { cb -> runCatching { advertiser?.stopAdvertising(cb) } }
        active.values.forEach { runCatching { server?.cancelConnection(it) } }
        active.clear(); subscribed.clear(); runCatching { server?.close() }; server = null; advertiser = null; tx = null
    }

    companion object {
        val PHONE_TO_SCREEN = UUID.fromString("f738a71b-bc84-447c-a190-456b38f419b8")
        val SCREEN_TO_PHONE = UUID.fromString("f738a71b-bc84-447c-a190-456b38f419b9")
    }
}

/** Phone-side scanner/client. Each write advances only from the Android GATT completion callback. */
@SuppressLint("MissingPermission")
class LinkGattCentral(private val context: Context, private val gate: LinkGattPeerGate,
    private val onFrame: (BluetoothDevice, ByteArray) -> Unit, private val onState: (String) -> Unit = {}) : AutoCloseable {
    private val manager = context.getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager
    private var scanner: android.bluetooth.le.BluetoothLeScanner? = null
    private var gatt: BluetoothGatt? = null
    private var tx: BluetoothGattCharacteristic? = null
    private var mtuPayload = 20
    private var frames: List<ByteArray> = emptyList()
    private var nextFrame = 0
    private var attempts = 0
    private var authorized = false
    private var ready = false
    private val running = AtomicBoolean(false)
    private val scanScheduled = AtomicBoolean(false)
    private val mainHandler = Handler(Looper.getMainLooper())
    private val cccd = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")

    private val scanCallback = object : ScanCallback() {
        override fun onScanResult(callbackType: Int, result: ScanResult) {
            if (!running.get() || gatt != null) return
            onState("peer found; authorizing")
            runCatching { scanner?.stopScan(this) }
            if (!gate.authorize(result.device)) { onState("peer authorization refused"); scheduleScan(); return }
            authorized = true
            gatt = runCatching { result.device.connectGatt(context, false, callback, BluetoothDevice.TRANSPORT_LE) }
                .getOrNull() ?: run { authorized = false; onState("connection unavailable; retrying scan"); scheduleScan(); return }
        }
        override fun onScanFailed(errorCode: Int) { onState("BLE scan failed ($errorCode); retry scheduled"); scheduleScan() }
    }
    private val callback = object : BluetoothGattCallback() {
        override fun onConnectionStateChange(g: BluetoothGatt, status: Int, newState: Int) {
            if (g !== this@LinkGattCentral.gatt) { runCatching { g.close() }; return }
            if (status != BluetoothGatt.GATT_SUCCESS) { onState("BLE disconnected; queue retained"); reset(g); scheduleScan(); return }
            if (newState == BluetoothProfile.STATE_CONNECTED && authorized && gate.stillAuthorized()) {
                onState("connected; negotiating MTU")
                if (!g.requestMtu(247)) discoverServices(g)
            } else if (newState == BluetoothProfile.STATE_CONNECTED) {
                onState("peer authorization expired; relay stopped")
                close()
            } else if (newState == BluetoothProfile.STATE_DISCONNECTED) { reset(g); scheduleScan() }
        }
        override fun onMtuChanged(g: BluetoothGatt, mtu: Int, status: Int) {
            if (g !== this@LinkGattCentral.gatt) return
            mtuPayload = (if (status == BluetoothGatt.GATT_SUCCESS) mtu else 23) - 3
            discoverServices(g)
        }
        override fun onServicesDiscovered(g: BluetoothGatt, status: Int) {
            if (g !== this@LinkGattCentral.gatt) return
            if (!gate.stillAuthorized()) { onState("peer authorization expired; relay stopped"); close(); return }
            if (status != BluetoothGatt.GATT_SUCCESS) { onState("service discovery refused; queue retained"); reset(g); scheduleScan(); return }
            val service = g.getService(LinkBleCapabilities.SERVICE_UUID)
            tx = service?.getCharacteristic(LinkGattPeripheral.PHONE_TO_SCREEN)
            val rx = service?.getCharacteristic(LinkGattPeripheral.SCREEN_TO_PHONE)
            if (tx == null || rx == null || !g.setCharacteristicNotification(rx, true)) { onState("Link GATT service unavailable; queue retained"); reset(g); scheduleScan(); return }
            val descriptor = rx.getDescriptor(cccd)
            if (descriptor == null) { onState("Link notification channel unavailable; queue retained"); reset(g); scheduleScan(); return }
            descriptor.value = android.bluetooth.BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
            if (!g.writeDescriptor(descriptor)) { onState("Link notification setup failed; queue retained"); reset(g); scheduleScan(); return }
            onState("authorizing Link notification channel")
        }
        override fun onDescriptorWrite(g: BluetoothGatt, descriptor: android.bluetooth.BluetoothGattDescriptor, status: Int) {
            if (g !== this@LinkGattCentral.gatt || descriptor.uuid != cccd) return
            if (status == BluetoothGatt.GATT_SUCCESS && gate.stillAuthorized()) {
                ready = true
                onState("authorized Link GATT ready")
                sendNext()
            } else if (!gate.stillAuthorized()) { onState("peer authorization expired; relay stopped"); close() }
            else { onState("Link notification authorization failed; queue retained"); reset(g); scheduleScan() }
        }
        override fun onCharacteristicWrite(g: BluetoothGatt, characteristic: BluetoothGattCharacteristic, status: Int) {
            if (g !== this@LinkGattCentral.gatt || !ready || characteristic.uuid != LinkGattPeripheral.PHONE_TO_SCREEN) return
            if (!gate.stillAuthorized()) { onState("peer authorization expired; relay stopped"); close() }
            else if (status == BluetoothGatt.GATT_SUCCESS) { attempts = 0; nextFrame++; sendNext() }
            else if (++attempts <= MAX_RETRIES) sendNext()
            else { onState("transfer interrupted; durable queue retained"); reset(g); scheduleScan() }
        }
        override fun onCharacteristicChanged(g: BluetoothGatt, characteristic: BluetoothGattCharacteristic, value: ByteArray) {
            if (g !== this@LinkGattCentral.gatt) return
            if (!gate.stillAuthorized()) { onState("peer authorization expired; relay stopped"); close(); return }
            if (characteristic.uuid == LinkGattPeripheral.SCREEN_TO_PHONE) onFrame(g.device, value.copyOf())
        }
        @Suppress("DEPRECATION")
        override fun onCharacteristicChanged(g: BluetoothGatt, characteristic: BluetoothGattCharacteristic) {
            characteristic.value?.let { onCharacteristicChanged(g, characteristic, it) }
        }
    }

    fun start(): Boolean {
        if (!running.compareAndSet(false, true)) return true
        val bleScanner = manager.adapter?.bluetoothLeScanner ?: run { close(); onState("Bluetooth unavailable"); return false }
        scanner = bleScanner
        beginScan()
        return running.get()
    }

    private fun beginScan() {
        if (!running.get() || gatt != null) return
        try {
            scanner?.startScan(listOf(ScanFilter.Builder().setServiceUuid(ParcelUuid(LinkBleCapabilities.SERVICE_UUID)).build()),
                ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build(), scanCallback)
            onState("scanning for authorized Link service")
        } catch (_: SecurityException) {
            close()
            onState("Bluetooth permission is required; durable queue retained")
        } catch (_: IllegalStateException) {
            onState("Bluetooth scan unavailable; retry scheduled")
            scheduleScan()
        }
    }

    private fun discoverServices(g: BluetoothGatt) {
        if (g !== this.gatt) return
        if (!g.discoverServices()) {
            onState("Link service discovery unavailable; queue retained")
            reset(g); scheduleScan()
        }
    }

    private fun scheduleScan() {
        if (!running.get() || !scanScheduled.compareAndSet(false, true)) return
        mainHandler.postDelayed({ scanScheduled.set(false); beginScan() }, RETRY_DELAY_MS)
    }

    /** Caller passes only messages already held by the shared durable outbox. */
    @Synchronized fun enqueueMessages(messages: List<String>): Boolean {
        if (!ready || !authorized || !gate.stillAuthorized() || messages.size > 20 || messages.any { it.length > LinkOutbox.MAX_EVENT_BYTES }) return false
        if (nextFrame < frames.size) return false
        frames = messages.flatMap { LinkBleFrames.split(it, mtuPayload) }; nextFrame = 0; attempts = 0
        sendNext(); return true
    }
    @Synchronized private fun sendNext() {
        if (!running.get()) return
        if (!authorized || !gate.stillAuthorized()) { onState("peer authorization expired; relay stopped"); close(); return }
        if (!ready) return
        if (nextFrame >= frames.size) { if (frames.isNotEmpty()) onState("frames transferred; backend receipt still required"); frames = emptyList(); nextFrame = 0; return }
        val characteristic = tx ?: return
        val activeGatt = gatt ?: return
        characteristic.writeType = BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
        characteristic.value = frames[nextFrame]
        if (!activeGatt.writeCharacteristic(characteristic)) {
            if (++attempts > MAX_RETRIES) { onState("GATT backpressure; queue retained"); reset(activeGatt); scheduleScan() }
            else mainHandler.postDelayed({ sendNext() }, RETRY_DELAY_MS)
        }
    }
    private fun reset(g: BluetoothGatt) {
        if (gatt === g) { gatt = null; tx = null; authorized = false; ready = false; frames = emptyList(); nextFrame = 0 }
        runCatching { g.close() }
    }
    private fun closeConnection() {
        runCatching { gatt?.disconnect() }; runCatching { gatt?.close() }
        gatt = null; tx = null; authorized = false; ready = false; frames = emptyList(); nextFrame = 0
    }
    override fun close() {
        if (!running.getAndSet(false)) return
        runCatching { scanner?.stopScan(scanCallback) }; scanner = null; closeConnection()
        mainHandler.removeCallbacksAndMessages(null); scanScheduled.set(false)
        onState("Link GATT stopped")
    }
    companion object { private const val MAX_RETRIES = 3; private const val RETRY_DELAY_MS = 250L }
}
