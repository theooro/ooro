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
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.google.android.gms.location.*
import com.ooro.driver.location.LocationSamplingPolicy
import com.ooro.driver.location.LocationQualityPolicy
import com.ooro.driver.location.LocationCaptureGate
import com.ooro.driver.location.LocationObservationDeduplicator
import com.ooro.driver.location.LocationProviderPolicy
import com.ooro.driver.location.LocationProviderLifecycle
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
    @Volatile private var callback: LocationCallback? = null
    private var requestedIntervalMillis: Long? = null
    private var lastFix: android.location.Location? = null
    private var nativeGnssListener: LocationListener? = null
    @Volatile private var trackingGeneration = 0L
    @Volatile private var fusedRequestGeneration = 0L
    private val providerLifecycle = LocationProviderLifecycle()
    private val observationDeduplicator = LocationObservationDeduplicator()
    private val mainHandler = Handler(Looper.getMainLooper())
    private var lastFinePermission: Boolean? = null
    private val permissionMonitor = object : Runnable {
        override fun run() {
            if (callback == null) return
            val fine = hasFineLocationPermission()
            when (LocationProviderPolicy.permissionAction(hasLocationPermission(), fine, lastFinePermission ?: fine)) {
                LocationProviderPolicy.PermissionAction.STOP -> { stopTracking(); stopSelf(); return }
                LocationProviderPolicy.PermissionAction.RESTART_WITH_NEW_PRECISION -> { stopTracking(); startTracking() }
                LocationProviderPolicy.PermissionAction.KEEP -> Unit
            }
            mainHandler.postDelayed(this, PERMISSION_CHECK_INTERVAL_MILLIS)
        }
    }
    @Volatile private var sessionId: String? = null
    @Volatile private var sessionOwner: String? = null
    @Volatile private var assignmentEpoch: String? = null
    @Volatile private var linkPublisher: DriverLinkLocationPublisher? = null
    private var linkCentral: com.ooro.link.LinkGattCentral? = null
    private var linkCentralGrantId: String? = null
    private val linkMutex = Mutex()
    private val pulseSettings by lazy { com.ooro.driver.pulse.PulseSettings(this) }
    override fun onCreate() {
        super.onCreate()
        getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel(CHANNEL, "OORO duty location", NotificationManager.IMPORTANCE_LOW))
    }
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_ASSIGNMENT_CHANGED) {
            if (intent.getStringExtra(EXTRA_SESSION_ID) != sessionId || sessionId == null) return START_NOT_STICKY
            val nextEpoch = intent.getStringExtra(EXTRA_ASSIGNMENT_EPOCH)
            if (nextEpoch != assignmentEpoch) {
                assignmentEpoch = nextEpoch
                stopTracking()
                startTracking()
            }
            return START_NOT_STICKY
        }
        val nextSessionId = intent?.getStringExtra(EXTRA_SESSION_ID) ?: sessionId
        val nextOwner = SecureSessionStore(this).get()?.driverId
        if (nextSessionId != sessionId || nextOwner != sessionOwner) {
            stopTracking()
            sessionId = nextSessionId
            sessionOwner = nextOwner
            assignmentEpoch = null
        }
        if (intent?.action == ACTION_END) {
            val id = sessionId
            // Capture and Link transport stop here, before any network call, and stay stopped if it fails.
            val owner = sessionOwner
            stopTracking()
            sessionId = null
            if (id == null) stopSelf()
            else {
                DutyStops.request(this, owner, id)
                scope.launch {
                runCatching {
                    val store = SecureSessionStore(this@DriverDutyLocationService)
                    ApiProvider(object : SecureTokenProvider { override fun token() = store.get()?.accessToken }).api
                        .stopDuty(id, "NOTIFICATION_ENDED", "android-notification-stop-${System.currentTimeMillis()}")
                }.onSuccess { DutyStops.confirm(this@DriverDutyLocationService, owner, id) }
                stopSelf()
                }
            }
            return START_NOT_STICKY
        }
        if (sessionId == null || sessionOwner == null || !hasLocationPermission()) { stopTracking(); stopSelf(); return START_NOT_STICKY }
        startForeground(ID, notification())
        startTracking()
        return START_NOT_STICKY
    }
    private fun startTracking() {
        if (callback != null) return
        val fine = hasFineLocationPermission()
        lastFinePermission = fine
        val dutyId = sessionId ?: return
        val owner = sessionOwner ?: return
        val captureAssignmentEpoch = assignmentEpoch
        val generation = synchronized(this) { ++trackingGeneration }
        val locationEngineActive = com.ooro.driver.BuildConfig.LOCATION_ENGINE_ENABLED || com.ooro.driver.BuildConfig.LINK_ENABLED
        val interval = when {
            !locationEngineActive && fine -> 30_000L
            !locationEngineActive -> 60_000L
            com.ooro.driver.BuildConfig.LINK_ENABLED && fine -> LocationSamplingPolicy.MOVING_INTERVAL_MILLIS
            com.ooro.driver.BuildConfig.LINK_ENABLED -> LocationSamplingPolicy.COARSE_INTERVAL_MILLIS
            fine -> LocationSamplingPolicy.MOVING_INTERVAL_MILLIS
            else -> LocationSamplingPolicy.COARSE_INTERVAL_MILLIS
        }
        callback = object : LocationCallback() {
            override fun onLocationAvailability(availability: LocationAvailability) {
                if (availability.isLocationAvailable) {
                    if (providerLifecycle.fusedAvailable(generation)) stopNativeGnssFallback()
                } else if (providerLifecycle.fusedUnavailable(generation)) {
                    startNativeGnssFallback(generation, dutyId, owner, captureAssignmentEpoch)
                }
            }
            override fun onLocationResult(result: LocationResult) {
                if (providerLifecycle.fusedAvailable(generation)) stopNativeGnssFallback()
                handleLocations(result.locations, fine, generation, dutyId, owner, captureAssignmentEpoch, "FUSED")
            }
        }
        providerLifecycle.begin(generation, locationEngineActive, fine)
        trackingSessionId = dutyId
        updateLocationRequest(interval, fine, locationEngineActive)
        if (com.ooro.driver.BuildConfig.LINK_ENABLED) startLinkPublisher(generation, dutyId, owner, captureAssignmentEpoch)
        mainHandler.removeCallbacks(permissionMonitor)
        mainHandler.postDelayed(permissionMonitor, PERMISSION_CHECK_INTERVAL_MILLIS)
    }
    /** Bound to one tracking generation: a publisher still starting when duty stops must never attach. */
    private fun startLinkPublisher(generation: Long, dutyId: String, owner: String, captureAssignmentEpoch: String?) {
        scope.launch {
            val store = SecureSessionStore(this@DriverDutyLocationService)
            fun current() = captureStillAuthorized(generation, dutyId, owner, store.get()?.driverId, captureAssignmentEpoch)
            val api = ApiProvider(object : SecureTokenProvider {
                override fun token() = store.get()?.takeIf { it.driverId == owner }?.accessToken
            }).api
            val publisher = DriverLinkLocationPublisher(this@DriverDutyLocationService, api,
                com.ooro.driver.pulse.DriverInstallation.id(this@DriverDutyLocationService), owner)
            while (current()) {
                if (runCatching { publisher.start() }.isSuccess) {
                    val attached = synchronized(this@DriverDutyLocationService) {
                        current().also { if (it) linkPublisher = publisher }
                    }
                    if (attached) ensureLinkCentral(publisher)
                    return@launch
                }
                delay(15_000L)
            }
        }
    }
    private fun handleLocations(locations: List<Location>, fine: Boolean, generation: Long, dutyId: String, owner: String, captureAssignmentEpoch: String?, source: String) {
        val activeOwner = SecureSessionStore(this).get()?.driverId
        if (!captureStillAuthorized(generation, dutyId, owner, activeOwner, captureAssignmentEpoch)) return
        if (!hasLocationPermission()) { stopTracking(); stopSelf(); return }
        val db = DriverDatabase.get(this@DriverDutyLocationService)
        val store = SecureSessionStore(this@DriverDutyLocationService)
        val producer = com.ooro.driver.pulse.DriverInstallation.id(this@DriverDutyLocationService)
        val nowElapsedNanos = android.os.SystemClock.elapsedRealtimeNanos()
        val usableLocations = locations.filter { fix ->
            if (!fix.hasAccuracy() || fix.elapsedRealtimeNanos <= 0L || fix.elapsedRealtimeNanos > nowElapsedNanos) return@filter false
            val ageMillis = (nowElapsedNanos - fix.elapsedRealtimeNanos) / 1_000_000L
            val quality = LocationQualityPolicy.assess(fix.latitude, fix.longitude, fix.hasAccuracy(), fix.accuracy, ageMillis)
            quality.rawAccepted && observationDeduplicator.firstOccurrence(fix.elapsedRealtimeNanos, fix.latitude, fix.longitude, source)
        }
        scope.launch {
            for (fix in usableLocations) {
                // A batch left over from an earlier generation is dropped; it must not end the one that replaced it.
                if (generation != trackingGeneration) return@launch
                if (!captureStillAuthorized(generation, dutyId, owner, store.get()?.driverId, captureAssignmentEpoch) || !hasLocationPermission()) {
                    stopTracking(); stopSelf(); return@launch
                }
                    val observedAt = capturedOnPhoneClock(fix)
                    db.dutyLocations().add(com.ooro.driver.data.DutyLocationEntity(UUID.randomUUID().toString(), dutyId, observedAt.toString(), fix.latitude, fix.longitude, fix.accuracy, if (fix.hasSpeed()) fix.speed else null, if (fix.hasBearing()) fix.bearing else null, assignmentEpoch = captureAssignmentEpoch, source = source))
                    if (com.ooro.driver.BuildConfig.LINK_ENABLED) linkMutex.withLock {
                        val publisher = linkPublisher
                        if (publisher != null && captureStillAuthorized(generation, dutyId, owner, store.get()?.driverId, captureAssignmentEpoch)) runCatching {
                            publisher.publish(fix, observedAt, source)
                            ensureLinkCentral(publisher)
                            publisher.flush().forEach { linkCentral?.sendMessage(it) }
                            linkCentral?.enqueueMessages(publisher.pendingMessages())
                        }
                    }
                    if (com.ooro.driver.BuildConfig.PULSE_ENABLED) {
                        if (pulseSettings.needsRefresh(owner)) runCatching {
                            val api = ApiProvider(object : SecureTokenProvider { override fun token() = store.get()?.takeIf { it.driverId == owner }?.accessToken }).api
                            val consent = api.pulseConsent()
                            if (store.get()?.driverId == owner) pulseSettings.remember(owner, consent)
                        }.onFailure { pulseSettings.stop(owner) }
                        com.ooro.driver.pulse.PulseNative(db, pulseSettings).capture(owner, { store.get()?.driverId }, dutyId, producer, fix, observedAt)
                    }
                    if (com.ooro.driver.BuildConfig.LOCATION_ENGINE_ENABLED || com.ooro.driver.BuildConfig.LINK_ENABLED) updateSampling(fix, fine)
            }
        }
    }
    /** Fused remains primary; use Android's GPS provider only while the fused provider reports unavailable. */
    @SuppressLint("MissingPermission")
    @Synchronized
    private fun startNativeGnssFallback(generation: Long, dutyId: String, owner: String, captureAssignmentEpoch: String?) {
        if (!providerLifecycle.acceptsNativeCallback(generation)) return
        if (!captureStillAuthorized(generation, dutyId, owner, SecureSessionStore(this).get()?.driverId, captureAssignmentEpoch)) return
        if (nativeGnssListener != null) return
        val manager = getSystemService(LocationManager::class.java)
        if (!runCatching { manager.isProviderEnabled(LocationManager.GPS_PROVIDER) }.getOrDefault(false)) return
        val listener = object : LocationListener {
            override fun onLocationChanged(location: Location) {
                if (providerLifecycle.acceptsNativeCallback(generation)) {
                    handleLocations(listOf(location), fine = true, generation = generation, dutyId = dutyId, owner = owner, captureAssignmentEpoch = captureAssignmentEpoch, source = "NATIVE_GNSS")
                }
            }
            @Suppress("DEPRECATION") override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) = Unit
            override fun onProviderEnabled(provider: String) {
                if (provider == LocationManager.GPS_PROVIDER && providerLifecycle.acceptsNativeCallback(generation)) {
                    startNativeGnssFallback(generation, dutyId, owner, captureAssignmentEpoch)
                }
            }
            override fun onProviderDisabled(provider: String) {
                if (provider == LocationManager.GPS_PROVIDER) stopNativeGnssFallback()
            }
        }
        val interval = requestedIntervalMillis ?: LocationSamplingPolicy.STATIONARY_INTERVAL_MILLIS
        runCatching { manager.requestLocationUpdates(LocationManager.GPS_PROVIDER, interval, 0f, listener, mainLooper) }
            .onSuccess { nativeGnssListener = listener }
            .onFailure { android.util.Log.w("OoroLocation", "Native GNSS fallback unavailable") }
    }
    @Synchronized
    private fun stopNativeGnssFallback() {
        nativeGnssListener?.let { runCatching { getSystemService(LocationManager::class.java).removeUpdates(it) } }
        nativeGnssListener = null
    }
    private fun hasLocationPermission() = hasFineLocationPermission() || ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
    private fun captureStillAuthorized(generation: Long, dutyId: String, owner: String, currentOwner: String?, captureAssignmentEpoch: String?): Boolean =
        LocationCaptureGate.accepts(generation, trackingGeneration, dutyId, sessionId, owner, currentOwner, captureAssignmentEpoch, assignmentEpoch) && trackingSessionId == dutyId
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
        val active = callback ?: return
        requestedIntervalMillis = intervalMillis
        val generation = trackingGeneration
        val dutyId = sessionId ?: return
        val owner = sessionOwner ?: return
        val captureAssignmentEpoch = assignmentEpoch
        val requestGeneration = ++fusedRequestGeneration
        val client = runCatching { LocationServices.getFusedLocationProviderClient(this) }.getOrNull()
        if (client == null) {
            if (providerLifecycle.registrationFailed(generation)) startNativeGnssFallback(generation, dutyId, owner, captureAssignmentEpoch)
            return
        }
        fun requestIsCurrent() = active === callback && requestGeneration == fusedRequestGeneration &&
            captureStillAuthorized(generation, dutyId, owner, SecureSessionStore(this).get()?.driverId, captureAssignmentEpoch)
        fun fallbackAfterRegistrationFailure() {
            if (requestIsCurrent() && providerLifecycle.registrationFailed(generation)) {
                startNativeGnssFallback(generation, dutyId, owner, captureAssignmentEpoch)
            }
        }
        fun register() {
            if (!requestIsCurrent()) return
            runCatching {
                client.requestLocationUpdates(request, active, mainLooper).addOnFailureListener { fallbackAfterRegistrationFailure() }
            }.onFailure {
                android.util.Log.w("OoroLocation", "Fused location registration unavailable")
                fallbackAfterRegistrationFailure()
            }
        }
        runCatching {
            client.removeLocationUpdates(active).addOnCompleteListener { if (requestIsCurrent()) register() }
        }.onFailure {
            android.util.Log.w("OoroLocation", "Fused location registration unavailable")
            fallbackAfterRegistrationFailure()
        }
    }
    @Synchronized
    private fun ensureLinkCentral(publisher: DriverLinkLocationPublisher) {
        if (!com.ooro.driver.BuildConfig.LINK_ENABLED) return
        // stopTracking detaches the publisher; a late callback must not reopen the radio.
        if (linkPublisher !== publisher) return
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
    private fun stopTracking() {
        synchronized(this) {
            trackingGeneration++; fusedRequestGeneration++
            linkPublisher = null
            linkCentral?.close(); linkCentral = null; linkCentralGrantId = null
        }
        providerLifecycle.stop()
        mainHandler.removeCallbacks(permissionMonitor)
        stopNativeGnssFallback()
        val oldCallback = callback
        callback = null
        if (oldCallback != null) runCatching { LocationServices.getFusedLocationProviderClient(this).removeLocationUpdates(oldCallback) }
        requestedIntervalMillis = null; lastFix = null; trackingSessionId = null
    }
    private fun notification(): Notification = NotificationCompat.Builder(this, CHANNEL).setSmallIcon(android.R.drawable.ic_menu_mylocation).setContentTitle("OORO duty is active").setContentText("Location sharing is on for this duty session").setOngoing(true).addAction(NotificationCompat.Action.Builder(android.R.drawable.ic_menu_close_clear_cancel, "End duty", PendingIntent.getService(this, 901, Intent(this, DriverDutyLocationService::class.java).setAction(ACTION_END).putExtra(EXTRA_SESSION_ID, sessionId).setPackage(packageName), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)).build()).build()
    override fun onDestroy() { mainHandler.removeCallbacks(permissionMonitor); stopTracking(); scope.coroutineContext.cancel(); super.onDestroy() }
    override fun onBind(intent: Intent?): IBinder? = null
    companion object {
        private const val CHANNEL = "ooro-duty-location"
        private const val ID = 7101
        private const val ACTION_END = "com.ooro.driver.END_DUTY"
        private const val ACTION_ASSIGNMENT_CHANGED = "com.ooro.driver.ASSIGNMENT_CHANGED"
        private const val EXTRA_SESSION_ID = "session_id"
        private const val EXTRA_ASSIGNMENT_EPOCH = "assignment_epoch"
        private const val PERMISSION_CHECK_INTERVAL_MILLIS = 3_000L
        @Volatile var trackingSessionId: String? = null
        fun intent(context: Context, sessionId: String) = Intent(context, DriverDutyLocationService::class.java).putExtra(EXTRA_SESSION_ID, sessionId)
        fun assignmentIntent(context: Context, sessionId: String, assignmentEpoch: String?) = Intent(context, DriverDutyLocationService::class.java)
            .setAction(ACTION_ASSIGNMENT_CHANGED).putExtra(EXTRA_SESSION_ID, sessionId).putExtra(EXTRA_ASSIGNMENT_EPOCH, assignmentEpoch)
    }
}
