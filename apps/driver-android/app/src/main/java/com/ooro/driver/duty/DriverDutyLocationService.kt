package com.ooro.driver.duty

import android.annotation.SuppressLint
import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.google.android.gms.location.*
import com.ooro.driver.location.LocationSamplingPolicy
import com.ooro.driver.R
import com.ooro.driver.data.DriverDatabase
import com.ooro.driver.data.SecureSessionStore
import com.ooro.driver.network.ApiProvider
import com.ooro.driver.network.SecureTokenProvider
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.time.Instant
import java.util.UUID

class DriverDutyLocationService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var callback: LocationCallback? = null
    private var requestedIntervalMillis: Long? = null
    private var lastFix: android.location.Location? = null
    private var sessionId: String? = null
    private var sessionOwner: String? = null
    private var linkPublisher: DriverLinkLocationPublisher? = null
    private var linkCentral: com.ooro.link.LinkGattCentral? = null
    private var linkCentralGrantId: String? = null
    private val linkMutex = Mutex()
    private val pulseSettings by lazy { com.ooro.driver.pulse.PulseSettings(this) }
    override fun onCreate() { super.onCreate(); getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel(CHANNEL, "OORO duty location", NotificationManager.IMPORTANCE_LOW)) }
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val requestedSession = intent?.getStringExtra(EXTRA_SESSION_ID)
        if (requestedSession != null && sessionId != null && requestedSession != sessionId) {
            stopTracking()
            sessionOwner = SecureSessionStore(this).get()?.driverId
        }
        sessionId = requestedSession ?: sessionId
        if (sessionOwner == null) sessionOwner = SecureSessionStore(this).get()?.driverId
        if (intent?.action == ACTION_END) {
            val id = sessionId
            if (id == null) { stopTracking(); stopSelf() }
            else scope.launch {
                runCatching {
                    val store = SecureSessionStore(this@DriverDutyLocationService)
                    ApiProvider(object : SecureTokenProvider { override fun token() = store.get()?.accessToken }).api
                        .stopDuty(id, "NOTIFICATION_ENDED", "android-notification-stop-${System.currentTimeMillis()}")
                }
                stopTracking(); stopSelf()
            }
            return START_NOT_STICKY
        }
        if (sessionId == null || ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED
        ) {
            stopTracking(); stopSelf(); return START_NOT_STICKY
        }
        startForeground(ID, notification())
        startTracking()
        return START_NOT_STICKY
    }
    private fun startTracking() {
        if (callback != null) return
        val fine = hasFineLocationPermission()
        val locationEngineActive = com.ooro.driver.BuildConfig.LOCATION_ENGINE_ENABLED || com.ooro.driver.BuildConfig.LINK_ENABLED
        val interval = when {
            !locationEngineActive && fine -> 30_000L
            !locationEngineActive -> 60_000L
            com.ooro.driver.BuildConfig.LINK_ENABLED && fine -> LocationSamplingPolicy.MOVING_INTERVAL_MILLIS
            com.ooro.driver.BuildConfig.LINK_ENABLED -> LocationSamplingPolicy.COARSE_INTERVAL_MILLIS
            fine -> LocationSamplingPolicy.MOVING_INTERVAL_MILLIS
            else -> LocationSamplingPolicy.COARSE_INTERVAL_MILLIS
        }
        if (com.ooro.driver.BuildConfig.LINK_ENABLED) {
            scope.launch {
                val owner = sessionOwner ?: return@launch
                val store = SecureSessionStore(this@DriverDutyLocationService)
                val api = ApiProvider(object : SecureTokenProvider {
                    override fun token() = store.get()?.takeIf { it.driverId == owner }?.accessToken
                }).api
                val publisher = DriverLinkLocationPublisher(this@DriverDutyLocationService, api,
                    com.ooro.driver.pulse.DriverInstallation.id(this@DriverDutyLocationService), owner)
                linkPublisher = publisher
                while (sessionOwner == owner && store.get()?.driverId == owner) {
                    val ready = runCatching { publisher.start() }.isSuccess
                    if (ready) {
                        ensureLinkCentral(publisher)
                        break
                    }
                    delay(15_000L)
                }
            }
        }
        callback = object : LocationCallback() { override fun onLocationResult(result: LocationResult) { val id = sessionId ?: return; val db = DriverDatabase.get(this@DriverDutyLocationService); val store = SecureSessionStore(this@DriverDutyLocationService); val owner = sessionOwner; if (owner == null || store.get()?.driverId != owner) { stopTracking(); stopSelf(); return }; val producer = com.ooro.driver.pulse.DriverInstallation.id(this@DriverDutyLocationService); scope.launch { result.locations.forEach { fix ->
                    val observedAt = capturedOnPhoneClock(fix)
                    db.dutyLocations().add(com.ooro.driver.data.DutyLocationEntity(UUID.randomUUID().toString(), id, observedAt.toString(), fix.latitude, fix.longitude, fix.accuracy, if (fix.hasSpeed()) fix.speed else null, if (fix.hasBearing()) fix.bearing else null))
                    if (com.ooro.driver.BuildConfig.LINK_ENABLED) linkMutex.withLock {
                        runCatching {
                            val publisher = linkPublisher
                            publisher?.publish(fix, observedAt)
                            publisher?.let(::ensureLinkCentral)
                            val receipts = publisher?.flush().orEmpty()
                            receipts.forEach { linkCentral?.sendMessage(it) }
                            linkCentral?.enqueueMessages(linkPublisher?.pendingMessages().orEmpty())
                        }
                    }
                    if (com.ooro.driver.BuildConfig.PULSE_ENABLED) {
                        if (pulseSettings.needsRefresh(owner)) runCatching {
                            val api = ApiProvider(object : SecureTokenProvider { override fun token() = store.get()?.takeIf { it.driverId == owner }?.accessToken }).api
                            val consent = api.pulseConsent()
                            if (store.get()?.driverId == owner) pulseSettings.remember(owner, consent)
                        }.onFailure { pulseSettings.stop(owner) }
                        com.ooro.driver.pulse.PulseNative(db, pulseSettings).capture(owner, { store.get()?.driverId }, id, producer, fix, observedAt)
                    }
                    if (locationEngineActive) updateSampling(fix, fine)
                } } } }
        updateLocationRequest(interval, fine, locationEngineActive)
        trackingSessionId = sessionId
    }
    private fun hasFineLocationPermission() = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
    @Synchronized
    private fun updateSampling(fix: android.location.Location, finePermission: Boolean) {
        val previous = lastFix
        val inferredSpeed = previous?.let {
            val elapsedMillis = (fix.elapsedRealtimeNanos - it.elapsedRealtimeNanos) / 1_000_000L
            if (elapsedMillis <= 0L) null else it.distanceTo(fix) * 1000f / elapsedMillis
        }
        lastFix = android.location.Location(fix)
        val interval = LocationSamplingPolicy.intervalMillis(finePermission, if (fix.hasSpeed()) fix.speed else null, inferredSpeed)
        if (interval != requestedIntervalMillis) updateLocationRequest(interval, finePermission, true)
    }
    @SuppressLint("MissingPermission")
    @Synchronized
    private fun updateLocationRequest(intervalMillis: Long, finePermission: Boolean, locationEngineEnabled: Boolean) {
        if (callback == null || intervalMillis == requestedIntervalMillis) return
        val highAccuracy = locationEngineEnabled && finePermission
        val priority = if (highAccuracy) Priority.PRIORITY_HIGH_ACCURACY else Priority.PRIORITY_BALANCED_POWER_ACCURACY
        val request = LocationRequest.Builder(priority, intervalMillis)
            .setMinUpdateIntervalMillis(if (highAccuracy) minOf(500L, intervalMillis) else intervalMillis / 2)
            .setMaxUpdateDelayMillis(if (highAccuracy && intervalMillis <= LocationSamplingPolicy.MOVING_INTERVAL_MILLIS) 2_000L else intervalMillis * 2)
            .build()
        val client = LocationServices.getFusedLocationProviderClient(this)
        callback?.let { active -> client.removeLocationUpdates(active); client.requestLocationUpdates(request, active, mainLooper) }
        requestedIntervalMillis = intervalMillis
    }
    @Synchronized
    private fun ensureLinkCentral(publisher: DriverLinkLocationPublisher) {
        if (!com.ooro.driver.BuildConfig.LINK_ENABLED) return
        val grantId = publisher.currentGrantId() ?: return
        if (linkCentral != null && linkCentralGrantId != grantId) {
            linkCentral?.close()
            linkCentral = null
            linkCentralGrantId = null
        }
        if (linkCentral != null) return
        val gate = publisher.gattPeerGate() ?: return
        lateinit var relay: com.ooro.link.LinkGattCentral
        val receiptAssembler = com.ooro.link.LinkGattControlAssembler()
        relay = com.ooro.link.LinkGattCentral(this, gate,
            onFrame = { _, frame ->
                val packet = receiptAssembler.accept(frame, android.os.SystemClock.elapsedRealtime())
                if (packet != null) {
                    val message = String(packet, Charsets.UTF_8)
                    if (publisher.acceptPeerLocationLease(message)) {
                        android.util.Log.i("OoroLink", "Backend-authorized location lease renewed through assigned screen")
                        scope.launch {
                            linkMutex.withLock {
                                linkCentral?.close()
                                linkCentral = null
                                linkCentralGrantId = null
                                ensureLinkCentral(publisher)
                                linkCentral?.enqueueMessages(publisher.pendingMessages())
                            }
                        }
                    } else if (publisher.acceptPeerMessage(message)) {
                        scope.launch {
                            linkMutex.withLock {
                                runCatching { publisher.flush(force = true) }.getOrDefault(emptyList())
                                    .forEach { relay.sendMessage(it) }
                            }
                        }
                    } else runCatching { publisher.acknowledgeReceipt(message) }
                }
            },
            onState = { status ->
                if (status.contains("disconnected", ignoreCase = true) || status.contains("stopped", ignoreCase = true)) receiptAssembler.reset()
                if (status == "grant-bound Link peer authenticated") {
                    scope.launch { runCatching { relay.enqueueMessages(publisher.pendingMessages()) } }
                }
            })
        if (relay.start()) { linkCentral = relay; linkCentralGrantId = grantId } else relay.close()
    }
    /** The fix's own time may come from satellites. The server corrects for this phone's clock, so use that. */
    private fun capturedOnPhoneClock(fix: android.location.Location) = Instant.ofEpochMilli(System.currentTimeMillis() - (android.os.SystemClock.elapsedRealtimeNanos() - fix.elapsedRealtimeNanos) / 1_000_000)
    private fun stopTracking() { callback?.let { LocationServices.getFusedLocationProviderClient(this).removeLocationUpdates(it) }; callback = null; requestedIntervalMillis = null; lastFix = null; trackingSessionId = null; linkCentral?.close(); linkCentral = null; linkCentralGrantId = null; linkPublisher = null }
    private fun notification(): Notification = NotificationCompat.Builder(this, CHANNEL).setSmallIcon(android.R.drawable.ic_menu_mylocation).setContentTitle("OORO duty is active").setContentText("Location sharing is on for this duty session").setOngoing(true).addAction(NotificationCompat.Action.Builder(android.R.drawable.ic_menu_close_clear_cancel, "End duty", PendingIntent.getService(this, 901, Intent(this, DriverDutyLocationService::class.java).setAction(ACTION_END).putExtra(EXTRA_SESSION_ID, sessionId).setPackage(packageName), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)).build()).build()
    override fun onDestroy() { stopTracking(); scope.coroutineContext.cancel(); super.onDestroy() }
    override fun onBind(intent: Intent?): IBinder? = null
    companion object { private const val CHANNEL = "ooro-duty-location"; private const val ID = 7101; private const val ACTION_END = "com.ooro.driver.END_DUTY"; private const val EXTRA_SESSION_ID = "session_id"; @Volatile var trackingSessionId: String? = null; fun intent(context: Context, sessionId: String) = Intent(context, DriverDutyLocationService::class.java).putExtra(EXTRA_SESSION_ID, sessionId) }
}
