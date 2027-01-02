package com.ooro.screenplayer

import android.content.Context
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import androidx.room.withTransaction
import com.ooro.screenplayer.api.*
import com.ooro.screenplayer.data.*
import com.ooro.screenplayer.model.*
import com.ooro.screenplayer.player.AssetManager
import com.ooro.screenplayer.player.ScheduleEngine
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.Job
import kotlinx.coroutines.isActive
import kotlinx.coroutines.delay
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.sync.Mutex
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.sync.withLock
import kotlin.random.Random
import com.ooro.screenplayer.player.ProofPolicy
import com.ooro.screenplayer.player.PlaybackStateTracker
import com.ooro.screenplayer.sync.CommandProcessor
import com.ooro.screenplayer.sync.RESTART_RESUME_EXTRA
import com.ooro.screenplayer.sync.ProofSyncScheduler
import android.util.Log
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Network
import android.os.SystemClock
import android.provider.Settings
import com.ooro.screenplayer.location.LocationReporter
import com.ooro.screenplayer.location.LocationSnapshot
import java.time.Instant

sealed interface ScreenState { data object Preparing : ScreenState; data class Setup(val message: String? = null, val repair: Boolean = false) : ScreenState; data class AuthRecovery(val kind: DeviceFailureKind, val message: String, val reconnecting: Boolean = false, val cachedManifest: DeviceManifest? = null) : ScreenState; data class Player(val manifest: DeviceManifest) : ScreenState; data class Admin(val manifest: DeviceManifest?) : ScreenState }
internal fun shouldEnqueueProofSync(pendingProofCount: Int): Boolean = pendingProofCount > 0

private const val PLAYBACK_CHECKPOINT_MILLIS = 5_000L

class ScreenViewModel(private val context: Context, private val store: DeviceStore, private val api: DeviceApi, private val db: OoroDatabase, private val assets: AssetManager) : ViewModel() {
    private var linkGattRuntime: ScreenLinkGattRuntime? = null
    private val _pairedScreenId = MutableStateFlow(store.credentials()?.screenId)
    val pairedScreenId: StateFlow<String?> = _pairedScreenId
    private val _state = MutableStateFlow<ScreenState>(if (store.credentials() == null) ScreenState.Setup() else ScreenState.Preparing)
    val state: StateFlow<ScreenState> = _state
    private val _diagnostic = MutableStateFlow("Not synced yet")
    val diagnostic: StateFlow<String> = _diagnostic
    private val _manifestSyncFailure = MutableStateFlow<String?>(null)
    val manifestSyncFailure: StateFlow<String?> = _manifestSyncFailure.asStateFlow()
    private val _diagnostics = MutableStateFlow(DiagnosticsState(lastManifestAttempt = loadLastManifestAttempt(context)))
    val diagnostics: StateFlow<DiagnosticsState> = _diagnostics
    private val _reconnecting = MutableStateFlow(false)
    val reconnecting: StateFlow<Boolean> = _reconnecting
    private val _pairing = MutableStateFlow(false)
    val pairing: StateFlow<Boolean> = _pairing
    val deviceId get() = store.deviceId
    val isPaired get() = store.credentials() != null
    val screenId get() = store.credentials()?.screenId ?: "—"
    val manifestVersion get() = active?.version?.toString() ?: "—"
    internal val radius by lazy {
        RadiusClient(context, api as? com.ooro.screenplayer.api.HttpDeviceApi, { store.credentials() }) { manifest ->
            if (active?.version != manifest.version || active?.screenId != manifest.screenId ||
                !_authorizationValid.value || !online || !hasValidatedInternet()) null
            else trustedScheduleTime(activeAuthorization, _pairedScreenId.value, SystemClock.elapsedRealtime(), currentBootCount())
        }
    }
    fun refreshLocationPermission() {
        val granted = androidx.core.content.ContextCompat.checkSelfPermission(context, android.Manifest.permission.ACCESS_FINE_LOCATION) == android.content.pm.PackageManager.PERMISSION_GRANTED || androidx.core.content.ContextCompat.checkSelfPermission(context, android.Manifest.permission.ACCESS_COARSE_LOCATION) == android.content.pm.PackageManager.PERMISSION_GRANTED
        if (granted) location.start() else location.stop()
        if (!granted) viewModelScope.launch { com.ooro.screenplayer.pulse.ScreenPulse(context, db).withdrawLocally(store.credentials()?.screenId.orEmpty()) }
        _location.value = location.current()
        if (_location.value == null && granted) _diagnostic.value = "Location fix unavailable · playback is unaffected"
        else if (!granted) _diagnostic.value = "Location permission unavailable for live screen tracking · playback is unaffected"
    }
    fun withdrawPulseLocally() {
        viewModelScope.launch {
            runCatching { com.ooro.screenplayer.pulse.ScreenPulse(context, db).withdrawLocally(store.credentials()?.screenId.orEmpty()) }
        }
    }
    fun allowPulseLocally() {
        val credentials = store.credentials() ?: return
        if (!BuildConfig.PULSE_ENABLED) return
        viewModelScope.launch {
            runCatching { com.ooro.screenplayer.pulse.ScreenPulse(context, db).allowLocally(credentials, api) }
                .onFailure { Log.w("OoroPulse", "Screen-local Pulse permission could not be confirmed") }
        }
    }
    var online = false; private set
    private var active: DeviceManifest? = null
    private class SponsorPlay(val started: ProofOfPlay, val sinceElapsed: Long)
    /** Sponsored displays on screen now, by event id. */
    private val sponsorPlays = mutableMapOf<String, SponsorPlay>()
    private val scheduler = ScheduleEngine(); private val journal = PlaybackJournal(db); private val recorder = com.ooro.screenplayer.data.PlayRecorder(viewModelScope, com.ooro.screenplayer.data.ProofReserve(java.io.File(context.noBackupFilesDir, "proof-reserve"))); private val playback = PlaybackStateTracker(); private val session get() = playback.current
    private var playbackPositionMs: Long? = null
    private var playbackStartedElapsed = 0L
    private val location = LocationReporter(context)
    private val _location = MutableStateFlow<LocationSnapshot?>(null)
    val latestLocation: StateFlow<LocationSnapshot?> = _location
    /** Phone-derived position is a separate source and never feeds native screen telemetry or playback proofs. */
    private val _linkedPhoneLocation = MutableStateFlow<com.ooro.screenplayer.api.LinkedPhoneLocation?>(null)
    val linkedPhoneLocation: StateFlow<com.ooro.screenplayer.api.LinkedPhoneLocation?> = _linkedPhoneLocation.asStateFlow()
    private val _linkedPhoneLocationReason = MutableStateFlow("NOT_CHECKED")
    val linkedPhoneLocationReason: StateFlow<String> = _linkedPhoneLocationReason.asStateFlow()
    private val _navigation = MutableStateFlow(NavigationState())
    val navigation: StateFlow<NavigationState> = _navigation
    private val _mapTilesRendered = MutableStateFlow(false)
    val mapTilesRendered: StateFlow<Boolean> = _mapTilesRendered
    private val _mapTileError = MutableStateFlow<String?>(null)
    val mapTileError: StateFlow<String?> = _mapTileError
    private val _currentCreative = MutableStateFlow<ManifestItem?>(null)
    val currentCreative: StateFlow<ManifestItem?> = _currentCreative
    private val _cachedPlaybackAllowed = MutableStateFlow(false)
    /** True while the last committed manifest is being used as the offline fallback. */
    val cachedPlaybackAllowed: StateFlow<Boolean> = _cachedPlaybackAllowed
    private val _authorizationValid = MutableStateFlow(false)
    val authorizationValid: StateFlow<Boolean> = _authorizationValid.asStateFlow()
    private val _playbackOffset = MutableStateFlow(0)
    val playbackOffset: StateFlow<Int> = _playbackOffset
    private val _scheduleClock = MutableStateFlow(Instant.EPOCH)
    val scheduleClock: StateFlow<Instant> = _scheduleClock.asStateFlow()
    private val _verifiedAssetIds = MutableStateFlow<Set<String>>(emptySet())
    val verifiedAssetIds: StateFlow<Set<String>> = _verifiedAssetIds
    private var reconnectJob: Job? = null
    private var manifestRefreshJob: Job? = null
    private var authorizationExpiryJob: Job? = null
    private var activeAuthorization: OfflineAuthorization? = null
    private var trustedTimeFailureMessage: String? = null
    private var technicianSnapshotJob: Job? = null
    private var reconnectAttempt = 0
    private var recoveryJob: Job? = null
    private var lastNetworkRecoveryAt = 0L
    @Volatile private var networkRecoveryReady = false
    private val connectivityManager = context.getSystemService(ConnectivityManager::class.java)
    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onLost(network: Network) {
            online = false
            lastNetworkRecoveryAt = 0L
            _validatedInternet.value = hasValidatedInternet()
            _cachedPlaybackAllowed.value = currentOfflineAuthorizationRemainingMillis() > 0L
        }
        override fun onAvailable(network: Network) {
            val validated = isValidated(network)
            _validatedInternet.value = validated
            if (!validated) online = false
            if (!validated) return
            recoverNetworkNow()
        }
        override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
            val validated = capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
            _validatedInternet.value = validated
            if (!validated) online = false
            if (validated) recoverNetworkNow()
        }
    }
    private fun recoverNetworkNow() {
            val now = SystemClock.elapsedRealtime()
            if (!networkRecoveryReady || !shouldRefreshAfterNetworkRecovery(now, lastNetworkRecoveryAt) || store.credentials() == null) return
            lastNetworkRecoveryAt = now
            reconnectJob?.cancel()
            reconnectJob = null
            // Its own job: a heartbeat that happens to succeed first must not cancel the schedule refresh.
            recoveryJob?.cancel()
            recoveryJob = viewModelScope.launch {
                delay(recoverySyncDelayMillis())
                sync()
            }
    }
    private fun isValidated(network: Network): Boolean = runCatching { connectivityManager?.getNetworkCapabilities(network)?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) == true }.getOrDefault(false)
    @Volatile private var repairMode = false
    private val syncMutex = Mutex()
    private val pulseSyncMutex = Mutex()
    private val syncQueued = AtomicBoolean(false)
    private val _validatedInternet = MutableStateFlow(networkInfo(context).internet)
    val validatedInternet: StateFlow<Boolean> = _validatedInternet.asStateFlow()
    // The first network heartbeat can fail immediately after a reboot. Do not
    // let that failure publish an empty fallback playlist before Room and the
    // verified asset cache have been restored.
    private val cachedStartupReady = CompletableDeferred<Unit>()
    init {
        recorder.prepare()
        runCatching { connectivityManager?.registerDefaultNetworkCallback(networkCallback) }
        location.start()
        viewModelScope.launch {
            while (true) {
                delay(PLAYBACK_CHECKPOINT_MILLIS)
                session?.let { current -> runCatching { journal.checkpoint(current.eventId, SystemClock.elapsedRealtime() - playbackStartedElapsed) } }
                sponsorPlays.toMap().forEach { (id, play) -> runCatching { journal.checkpoint(id, SystemClock.elapsedRealtime() - play.sinceElapsed) } }
            }
        }
        viewModelScope.launch {
            cachedStartupReady.await()
            while (true) {
                val pairedScreenId = store.credentials()?.screenId
                _scheduleClock.value = trustedScheduleTime(activeAuthorization, pairedScreenId, SystemClock.elapsedRealtime(), currentBootCount())
                    ?: Instant.EPOCH
                delay(1_000L)
            }
        }
        // Refresh consent separately from the 90 second manifest cycle. The server lease
        // is 20 seconds; while online, an explicit withdrawal normally reaches this loop
        // within 5 seconds. Offline devices stop capture when their lease expires.
        viewModelScope.launch {
            cachedStartupReady.await()
            while (true) {
                val credentials = store.credentials()
                if (credentials == null || !BuildConfig.PULSE_ENABLED) {
                    com.ooro.screenplayer.pulse.ScreenPulseAuthorization.clear()
                } else if (hasValidatedInternet()) {
                    val collector = com.ooro.screenplayer.pulse.ScreenPulse(context, db)
                    if (collector.localCollectionAllowed()) {
                        val refreshed = runCatching { pulseSyncMutex.withLock { collector.refreshAuthorization(credentials, api) } }.isSuccess
                        delay(if (refreshed) 5_000L else 30_000L)
                        continue
                    }
                }
                delay(5_000L)
            }
        }
        // Direct HTTPS is Link's online recovery path; poll below its 15-second server lease
        // so the screen can distinguish fresh shared phone fixes from an unavailable source.
        viewModelScope.launch {
            cachedStartupReady.await()
            while (true) {
                val credentials = store.credentials()
                if (!BuildConfig.LINK_ENABLED || credentials == null) {
                    _linkedPhoneLocation.value = null
                    _linkedPhoneLocationReason.value = if (BuildConfig.LINK_ENABLED) "NETWORK_OR_PAIRING_UNAVAILABLE" else "FEATURE_DISABLED"
                    delay(5_000L)
                    continue
                }
                if (!hasValidatedInternet()) {
                    val current = _linkedPhoneLocation.value
                    if (current == null || current.expiresAt <= Instant.now()) {
                        _linkedPhoneLocation.value = null
                        _linkedPhoneLocationReason.value = "OFFLINE_OR_STALE"
                    }
                    delay(1_000L)
                    continue
                }
                val result = runCatching { api.linkedPhoneLocation(credentials) }
                result.onSuccess { value ->
                    if (value.location != null) {
                        _linkedPhoneLocation.value = value.location
                        _linkedPhoneLocationReason.value = "AVAILABLE"
                    } else if (_linkedPhoneLocationReason.value != "AVAILABLE_VIA_LINK" ||
                        _linkedPhoneLocation.value?.expiresAt?.isAfter(Instant.now()) != true) {
                        _linkedPhoneLocation.value = null
                        _linkedPhoneLocationReason.value = value.unavailableReason ?: "UNAVAILABLE"
                    }
                }.onFailure {
                    if (_linkedPhoneLocationReason.value != "AVAILABLE_VIA_LINK" ||
                        _linkedPhoneLocation.value?.expiresAt?.isAfter(Instant.now()) != true) {
                        _linkedPhoneLocation.value = null
                        _linkedPhoneLocationReason.value = "HTTPS_RECOVERY_FAILED"
                    }
                }
                delay(if (result.isSuccess) 5_000L else 15_000L)
            }
        }
        // Enroll the screen's hardware-backed Link identity after authenticated pairing.
        // BLE remains unavailable until a server grant and peer challenge are validated.
        viewModelScope.launch {
            cachedStartupReady.await()
            var enrolledKeyId: String? = null
            var grantRefreshAt = 0L
            val grantStore = LinkGrantStore(context)
            while (true) {
                val credentials = store.credentials()
                if (!BuildConfig.LINK_ENABLED || credentials == null) {
                    linkGattRuntime?.close()
                    linkGattRuntime = null
                    grantStore.clear()
                    if (_linkedPhoneLocationReason.value == "AVAILABLE_VIA_LINK") {
                        _linkedPhoneLocation.value = null
                        _linkedPhoneLocationReason.value = "NO_CURRENT_ASSIGNMENT"
                    }
                    enrolledKeyId = null
                    grantRefreshAt = 0L
                } else {
                    val identity = runCatching { com.ooro.link.LinkSigningIdentity.getOrCreate(context) }.getOrNull()
                    if (identity != null && hasValidatedInternet()) runCatching {
                        val config = api.linkConfiguration(credentials)
                        val signing = config.getJSONObject("signing")
                        config.getJSONObject("sealing").let { grantStore.rememberSealingKey(it.getString("kid"), it.getString("spki")) }
                        grantStore.rememberSigningKey(signing.getString("kid"), signing.getString("spki"))
                        if (enrolledKeyId != identity.keyId) {
                            api.enrollLinkIdentity(credentials, identity.keyId, identity.publicSpki,
                                identity.enrollmentProof(credentials.deviceId))
                            enrolledKeyId = identity.keyId
                            grantRefreshAt = 0L
                        }
                        if (System.currentTimeMillis() >= grantRefreshAt) {
                            val verifier = com.ooro.link.LinkPeerAuthorization(signing.getString("spki"),
                                signing.getString("kid"), identity.keyId, identity.publicSpki)
                            val response = api.currentLinkGrants(credentials, identity.keyId)
                            grantStore.accept(response, verifier, System.currentTimeMillis())
                            // The one-hour grant authenticates the peer. Location sharing uses
                            // a distinct 20-second server-signed lease refreshed while online.
                            grantRefreshAt = System.currentTimeMillis() + 5_000L
                        }
                    }.onFailure { Log.w("OoroLink", "Screen Link enrollment will retry after HTTPS recovery") }
                    val cachedSigning = grantStore.signingKey()
                    val cachedSealing = grantStore.sealingKey()
                    if (identity != null && cachedSigning != null && cachedSealing != null && grantStore.trustedServerNow() != null) {
                        val current = linkGattRuntime
                        if (current == null) {
                            val runtime = ScreenLinkGattRuntime(context, grantStore, identity, cachedSigning.second,
                                cachedSigning.first, com.ooro.link.LinkReceiptVerifier(cachedSigning.second, cachedSigning.first),
                                db, com.ooro.link.LinkDriverLocationCodec.BackendSealingKey(cachedSealing.first, cachedSealing.second), credentials.deviceId,
                                enabled = { BuildConfig.LINK_ENABLED && store.credentials()?.screenId == credentials.screenId },
                                onPhoneLocation = { location ->
                                    if (store.credentials()?.screenId == location.screenId && location.live(grantStore.trustedServerNow() ?: 0L)) {
                                        _linkedPhoneLocation.value = LinkedPhoneLocation(location.eventId, location.driverId,
                                            location.installationId, location.screenId, null, location.shiftId, location.assignmentEpoch,
                                            Instant.ofEpochMilli(location.observedAtMillis), location.latitude, location.longitude,
                                            location.accuracyMeters, location.speedMetersPerSecond, location.bearingDegrees,
                                            location.source.name, location.sourceSequence,
                                            Instant.ofEpochMilli(location.observedAtMillis + com.ooro.link.LinkDriverLocation.LIVE_LEASE_MILLIS))
                                        _linkedPhoneLocationReason.value = "AVAILABLE_VIA_LINK"
                                    }
                                })
                            linkGattRuntime = runtime
                            runtime.start()
                        } else current.start()
                        runCatching { linkGattRuntime?.flush(credentials, api) }
                            .onFailure { Log.w("OoroLink", "Screen Link relay and backend receipt synchronization will retry") }
                    } else {
                        linkGattRuntime?.close()
                        linkGattRuntime = null
                        if (_linkedPhoneLocationReason.value == "AVAILABLE_VIA_LINK") {
                            _linkedPhoneLocation.value = null
                            _linkedPhoneLocationReason.value = "NO_CURRENT_ASSIGNMENT"
                        }
                    }
                }
                delay(if (enrolledKeyId == null) 15_000L else 5_000L)
            }
        }
        viewModelScope.launch {
            cachedStartupReady.await()
            while (true) {
                val fix = location.current()
                _location.value = fix
                _navigation.value = _navigation.value.copy(
                    currentLatitude = fix?.latitude,
                    currentLongitude = fix?.longitude,
                    updatedAt = fix?.occurredAt?.let(Instant::ofEpochMilli),
                )
                if (repairMode) { delay(BuildConfig.SYNC_INTERVAL_SECONDS * 1_000L); continue }
                val credentials = store.credentials()
                if (credentials != null) {
                    if (hasValidatedInternet()) runCatching {
                        reportHealth(credentials, fix)
                    }.onSuccess {
                        // The server answers again after failures: queued history need not sit out its backoff.
                        if (reconnectAttempt > 0 && db.proofDao().pendingCount() > 0) ProofSyncScheduler.enqueue(context, "server-recovered", recoveryProofDelayMillis(), replacePending = true)
                        if (online) {
                            reconnectAttempt = 0
                            reconnectJob?.cancel()
                            reconnectJob = null
                        }
                        viewModelScope.launch {
                            if (shouldEnqueueProofSync(db.proofDao().pendingCount())) ProofSyncScheduler.enqueue(context, "heartbeat-with-pending-proofs")
                        }
                    }.onFailure { error ->
                        persistDiagnosticError(error)
                        if (error is DeviceApiException && needsRepair(error, credentials)) showRecovery(error)
                        else { keepCachedPlayback(); scheduleReconnect() }
                    }
                    delay(BuildConfig.SYNC_INTERVAL_SECONDS * 1_000L)
                } else {
                    _pairedScreenId.first { it != null }
                    delay(1000)
                }
            }
        }
        // Commands have their own short cycle: the heartbeat above is too slow to carry a pause.
        viewModelScope.launch {
            cachedStartupReady.await()
            var failures = 0
            while (true) {
                delay(commandPollDelayMillis(failures))
                if (repairMode || store.credentials() == null || !hasValidatedInternet()) continue
                failures = runCatching { CommandProcessor(context, api, store, reportHealth = ::reportHealth).poll() }
                    .fold({ 0 }, { (failures + 1).coerceAtMost(8) })
            }
        }
        PlaybackControl.load(context)
        viewModelScope.launch { PlaybackControl.pausedScreen.collect { if (it != null && it == store.credentials()?.screenId) stopForPause() } }
        // Device management has its own loop and error boundary; it never delays playback or commands.
        viewModelScope.launch {
            cachedStartupReady.await()
            val management = com.ooro.screenplayer.manage.ManagementSync(context)
            while (true) {
                delay(com.ooro.screenplayer.manage.MANAGEMENT_COMMAND_INTERVAL_MILLIS)
                if (management.enrolled && hasValidatedInternet()) management.commands()
            }
        }
        // Keep playback local and uninterrupted. Check the server for a newer
        // approved manifest every three minutes only while Android reports
        // validated internet; connectivity recovery triggers an immediate sync.
        viewModelScope.launch {
            cachedStartupReady.await()
            var lastManifestUpdateCheck = SystemClock.elapsedRealtime()
            while (true) {
                delay(MANIFEST_UPDATE_POLL_INTERVAL_MILLIS)
                val now = SystemClock.elapsedRealtime()
                if (shouldPollForManifestUpdate(now, lastManifestUpdateCheck)) {
                    lastManifestUpdateCheck = now
                    if (store.credentials() != null && hasValidatedInternet()) {
                        Log.i("OoroScreen", "periodic manifest update check started intervalMs=$MANIFEST_UPDATE_POLL_INTERVAL_MILLIS")
                        sync()
                    }
                }
            }
        }
        viewModelScope.launch {
            // Before anything can play again, account for what a restart cut off.
            runCatching { if (journal.recover(currentBootCount()) > 0) ProofSyncScheduler.enqueue(context, "playback-recovered") }
                .onFailure { Log.e("OoroScreen", "playback recovery failed; records kept for the next start", it) }
            try {
                val revocation = retryAuthorizationRevocation(store) { db.manifestDao().invalidateAuthorization() }
                if (revocation is AuthorizationRevocationAttempt.Pending) {
                    activeAuthorization = null; active = null
                    _authorizationValid.value = false; _cachedPlaybackAllowed.value = false; _verifiedAssetIds.value = emptySet()
                    _state.value = ScreenState.Setup("Recovery is pending · old screen authorization is blocked while local cleanup retries.", true)
                    _diagnostic.value = revocation.diagnostic
                } else {
                val stored = db.manifestDao().active()
                val pairedScreenId = store.credentials()?.screenId
                val parsed = stored?.let { entity -> runCatching { ManifestCodec.parse(entity.json).also { validateLiveLayout(it) } }.onFailure { error ->
                    Log.e("OoroScreen", "cached manifest rejected; no cached playlist will be selected", error)
                }.getOrNull() }
                val identityMatched = parsed?.takeIf { it.screenId == pairedScreenId }?.let { hydrateDeliveryQuotas(it) }
                activeAuthorization = stored?.let { entity ->
                    val received = entity.authorizationReceivedElapsedMillis
                    val boot = entity.authorizationBootCount
                    val duration = entity.authorizationDurationMillis
                    val screen = entity.authorizationScreenId
                    val serverTime = entity.authorizationServerTimeUtcMillis
                    if (received != null && boot != null && duration != null && screen != null && serverTime != null) OfflineAuthorization(screen, received, boot, duration, serverTime) else null
                }
                val leaseRemaining = currentOfflineAuthorizationRemainingMillis()
                _authorizationValid.value = leaseRemaining > 0L
                _verifiedAssetIds.value = identityMatched?.let { manifest ->
                    runCatching { assets.verifiedItemIds(manifest.items + listOfNotNull(manifest.sponsoredItem)) }.getOrDefault(emptySet())
                } ?: emptySet()
                val trustedNow = trustedScheduleTime(activeAuthorization, pairedScreenId, SystemClock.elapsedRealtime(), currentBootCount())
                // Android 10 resets elapsedRealtime at reboot. Without a new
                // authenticated server-time anchor, cached campaign dates and
                // manifest expiry cannot be proven current, so playback fails closed.
                val scheduleNow = trustedNow ?: Instant.EPOCH
                _scheduleClock.value = scheduleNow
                val startup = resolveCachedStartup(identityMatched, pairedScreenId, _verifiedAssetIds.value, scheduler, scheduleNow)
                active = identityMatched
                _cachedPlaybackAllowed.value = identityMatched != null && identityMatched.screenId == pairedScreenId && leaseRemaining > 0L
                scheduleAuthorizationExpiry()
                _diagnostics.value = _diagnostics.value.copy(manifestLastSyncAt = lastManifestSyncAt(context))
                Log.i("OoroScreen", "offline startup resolved paired=${pairedScreenId != null} manifestPresent=${parsed != null} manifestVersion=${parsed?.version ?: -1} itemCount=${parsed?.items?.size ?: 0} verifiedAssetCount=${_verifiedAssetIds.value.size} result=${startup.block}")
                if (startup.block == CachedStartupBlock.SCREEN_ID_MISMATCH) {
                    Log.w("OoroScreen", "cached manifest identity does not match paired screen; cached playlist withheld")
                }
                active?.let { cached ->
                    if (pairedScreenId != null) {
                        _state.value = ScreenState.Player(cached)
                        if (startup.block == CachedStartupBlock.NONE && leaseRemaining > 0L) {
                            _diagnostic.value = "Playing authorized cached delivery · refreshing manifest when connected"
                            scheduleManifestRefresh(cached)
                        } else if (leaseRemaining <= 0L) _diagnostic.value = trustedTimeUnavailableDiagnostic()
                        else if (startup.block == CachedStartupBlock.NO_ELIGIBLE_VERIFIED_ASSET) _diagnostic.value = offlineEmptyMessage(cached, scheduleNow, _verifiedAssetIds.value, trustedTimeAvailable = trustedNow != null)
                    }
                }
                if (pairedScreenId == null) _diagnostic.value = "Screen is unpaired · pair this device to sync approved content."
                }
            } catch (error: Exception) {
                Log.e("OoroScreen", "cached startup restore failed; playlist unavailable", error)
                _diagnostic.value = "Cached content could not be verified · reconnect to refresh approved content"
            } finally {
                // Network work, including the heartbeat loop, is allowed only
                // after persisted authorization and local checksums are resolved.
                cachedStartupReady.complete(Unit)
            }
            networkRecoveryReady = true
            if (store.credentials() != null && !store.authorizationRevocationPending()) sync()
            ManifestRefreshBus.events.collect {
                if (store.credentials() == null) clearInMemoryAuthorizationAfterUnpair() else sync()
            }
        }
        viewModelScope.launch {
            UnpairPendingBus.events.collect {
                if (store.credentials() != null) {
                    _cachedPlaybackAllowed.value = false
                    _state.value = ScreenState.Setup("Unpair is pending · waiting for OORO to acknowledge. Keep this screen connected before pairing it again.", true)
                    _diagnostic.value = "Unpair pending acknowledgment · the current screen identity remains stored until OORO confirms."
                }
            }
        }
    }
    fun pair(rawCode: String) {
        if (_pairing.value) return
        val code = rawCode.trim().uppercase()
        if (code.isBlank()) {
            _state.value = ScreenState.Setup("Enter a pairing code", true)
            return
        }
        _pairing.value = true
        viewModelScope.launch {
            var stage = PairingFailureStage.REVOCATION_MARKER
            try {
                stage = PairingFailureStage.NETWORK_VALIDATION
                check(hasValidatedInternet()) { "Android has not validated an internet connection" }
                stage = PairingFailureStage.API_REQUEST
                val result = api.pair(PairRequest(code, deviceId, android.os.Build.MANUFACTURER, android.os.Build.MODEL, android.os.Build.VERSION.RELEASE, BuildConfig.VERSION_NAME))
                stage = PairingFailureStage.REVOCATION_MARKER
                if (!store.beginAuthorizationRevocation()) {
                    active = null; activeAuthorization = null
                    _authorizationValid.value = false; _cachedPlaybackAllowed.value = false; _currentCreative.value = null
                    val oldAuthorizationCleared = runCatching { db.manifestDao().invalidateAuthorization() }.isSuccess
                    _diagnostic.value = if (oldAuthorizationCleared) "Recovery marker could not be saved; cached authorization was cleared locally. Retry recovery when storage is healthy." else "Recovery marker and cached authorization cleanup both failed. Playback is paused; storage repair and a fresh authenticated sync are required."
                    throw IllegalStateException("authorization revocation marker could not be persisted")
                }
                authorizationExpiryJob?.cancel(); manifestRefreshJob?.cancel(); reconnectJob?.cancel()
                active = null; activeAuthorization = null; trustedTimeFailureMessage = null; online = false
                _authorizationValid.value = false; _cachedPlaybackAllowed.value = false; _verifiedAssetIds.value = emptySet(); _currentCreative.value = null
                _state.value = ScreenState.Setup("Recovery pending · old screen authorization is blocked while this display reconnects.", true)
                _diagnostic.value = "Recovery pending · local screen authorization cleanup must complete before playback."
                stage = PairingFailureStage.CREDENTIAL_PERSISTENCE
                store.save(result.credentials)
                _pairedScreenId.value = result.credentials.screenId
                stage = PairingFailureStage.AUTHORIZATION_RESET
                when (val cleanup = retryAuthorizationRevocation(store) { db.manifestDao().invalidateAuthorization() }) {
                    is AuthorizationRevocationAttempt.Pending -> {
                        _state.value = ScreenState.Setup("${cleanup.diagnostic} Pairing credentials are retained securely; playback stays blocked while cleanup retries.", true)
                        _diagnostic.value = cleanup.diagnostic
                        reportPairingFailure(stage, cleanup.diagnostic)
                        return@launch
                    }
                    AuthorizationRevocationAttempt.Cleared, AuthorizationRevocationAttempt.NotPending -> Unit
                }
                repairMode = false
                Log.i("OoroScreen", "pairing response stored and old authorization cleared screenId=${result.credentials.screenId}; awaiting authenticated manifest sync")
                if (hasValidatedInternet()) sync()
            } catch (error: Exception) {
                val failureKind = (error as? DeviceApiException)?.kind
                val message = pairingAttemptFailureMessage(stage, failureKind)
                if (stage in setOf(PairingFailureStage.NETWORK_VALIDATION, PairingFailureStage.API_REQUEST) && store.credentials() != null) {
                    repairMode = false
                    _diagnostic.value = message
                    keepCachedPlayback()
                    scheduleReconnect()
                } else _state.value = ScreenState.Setup(message, true)
                Log.w("OoroScreen", "pairing failed stage=$stage validatedInternet=${hasValidatedInternet()} failure=${failureKind ?: error.javaClass.simpleName}")
                if (stage in setOf(PairingFailureStage.API_REQUEST, PairingFailureStage.CREDENTIAL_PERSISTENCE, PairingFailureStage.AUTHORIZATION_RESET)) reportPairingFailure(stage, store.authorizationRevocationFailure())
            } finally {
                _pairing.value = false
            }
        }
    }
    private suspend fun reportPairingFailure(stage: PairingFailureStage, diagnostic: String?) {
        val credentials = store.credentials() ?: return
        if (!hasValidatedInternet()) return
        val failure = diagnostic?.let(::parseAuthorizationRevocationFailure)
        runCatching { api.reportPairingFailure(credentials, stage.name, failure?.exceptionClass, failure?.sqliteCode) }
            .onFailure { error -> Log.w("OoroScreen", "pairing failure report not acknowledged stage=$stage failure=${error.javaClass.simpleName}") }
    }
    fun reconnect() { if (_reconnecting.value) return; _reconnecting.value = true; val current = (_state.value as? ScreenState.AuthRecovery); if (current != null) _state.value = current.copy(reconnecting = true); viewModelScope.launch { try { sync() } finally { _reconnecting.value = false } } }
    fun beginRepair() { repairMode = true; _state.value = ScreenState.Setup("Enter a new pairing code. This keeps the existing screen identity and history.", true) }
    fun onActivityResumed(commandId: String?, restarted: Boolean) {
        if (commandId.isNullOrBlank()) return
        viewModelScope.launch { runCatching { CommandProcessor(context, api, store).confirmRestartResumed(commandId, restarted) } }
    }
    fun onDeviceClockChanged(action: String?) {
        // Time and timezone changes are audit/telemetry facts only. Delivery uses
        // the authenticated campaign state and the remaining device quota.
        Log.i("OoroScreen", "device time metadata changed action=${action ?: "unknown"}; campaign delivery eligibility unchanged")
    }
    private var renderedLayoutAssignmentId: String? = null
    fun acknowledgeRenderedLayout(manifest: DeviceManifest) {
        if (manifest.layoutDelivery == null || active?.version != manifest.version) return
        renderedLayoutAssignmentId = org.json.JSONObject(manifest.layoutDelivery).getString("assignmentId")
        val credentials = store.credentials() ?: return
        viewModelScope.launch { runCatching { api.acknowledgeLayout(credentials, manifest, "APPLIED") } }
    }
    /** At most one sync runs and one waits: callers that arrive meanwhile are served by the waiting one. */
    fun sync() {
        if (!syncQueued.compareAndSet(false, true)) return
        viewModelScope.launch {
            try {
                cachedStartupReady.await()
                syncMutex.withLock { syncQueued.set(false); syncInternal() }
            } finally {
                syncQueued.set(false)
            }
        }
    }
    private fun hasValidatedInternet(): Boolean = runCatching {
        val network = connectivityManager?.activeNetwork ?: return false
        connectivityManager.getNetworkCapabilities(network)
            ?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) == true
    }.getOrDefault(false)
    private suspend fun hydrateDeliveryQuotas(manifest: DeviceManifest): DeviceManifest {
        suspend fun hydrate(item: ManifestItem): ManifestItem {
            val grant = item.deliveryQuota ?: return item
            val dao = db.deliveryQuotaDao()
            dao.mergeIncoming(DeliveryQuotaEntity(grant.id, item.campaignId, grant.revision, grant.remainingPlays, grant.unlimited))
            val persisted = dao.find(grant.id) ?: return item
            return item.copy(deliveryQuota = DeliveryQuota(persisted.grantId, persisted.revision, persisted.remainingPlays, persisted.unlimited))
        }
        return manifest.copy(items = manifest.items.map { hydrate(it) }, sponsoredItem = manifest.sponsoredItem?.let { hydrate(it) })
    }
    private suspend fun refreshPersistedQuotas() {
        val manifest = active ?: return
        val quotas = db.deliveryQuotaDao().all().associateBy { it.grantId }
        fun update(item: ManifestItem): ManifestItem {
            val grant = item.deliveryQuota ?: return item
            val stored = quotas[grant.id] ?: return item
            return item.copy(deliveryQuota = DeliveryQuota(stored.grantId, stored.revision, stored.remainingPlays, stored.unlimited))
        }
        val updated = manifest.copy(items = manifest.items.map(::update), sponsoredItem = manifest.sponsoredItem?.let(::update))
        active = updated
        if (_state.value is ScreenState.Player) _state.value = ScreenState.Player(updated)
    }
    private suspend fun syncInternal() {
        manifestRefreshJob?.cancel()
        manifestRefreshJob = null
        if (store.authorizationRevocationPending()) {
            activeAuthorization = null; _authorizationValid.value = false; _cachedPlaybackAllowed.value = false
            val retry = retryAuthorizationRevocation(store) { db.manifestDao().invalidateAuthorization() }
            if (retry is AuthorizationRevocationAttempt.Pending) {
                _state.value = ScreenState.Setup("Recovery is pending · old screen authorization remains blocked until cleanup succeeds.", true)
                _diagnostic.value = retry.diagnostic; _manifestSyncFailure.value = retry.diagnostic
                return
            }
        }
        val c = store.credentials() ?: run { _pairedScreenId.value = null; _state.value = ScreenState.Setup("Screen is unpaired · enter a pairing code to restore authenticated playback.", true); _diagnostic.value = "Screen is unpaired · pair this device to sync approved content."; _authorizationValid.value = false; _cachedPlaybackAllowed.value = false; Log.w("OoroScreen", "sync skipped paired=false"); return }
        Log.w("OoroScreen", "sync started displayId=${c.screenId} tokenPresent=true paired=true")
        if (active == null) _state.value = ScreenState.Preparing

        val clientRequestId = java.util.UUID.randomUUID().toString()
        val androidNetworkValidated = hasValidatedInternet()
        var attempt = LastManifestAttemptDiagnostic(
            attemptedAtMillis = System.currentTimeMillis(),
            clientRequestId = clientRequestId,
            androidNetworkValidated = androidNetworkValidated,
            failureClass = "IN_PROGRESS",
            failureStage = "LOAD_LOCAL_ANCHOR",
        )
        updateLastManifestAttempt(attempt)

        if (!androidNetworkValidated) {
            attempt = attempt.copy(failureClass = "NETWORK_NOT_VALIDATED", failureStage = "NETWORK_GATE")
            updateLastManifestAttempt(attempt)
            _manifestSyncFailure.value = manifestSyncFailureMessage(null, networkValidated = false)
            online = false
            keepCachedPlayback(c)
            scheduleReconnect()
            return
        }

        _diagnostics.value = _diagnostics.value.copy(manifestLastAttemptAt = attempt.attemptedAtMillis)

        // Manifest authorization is an authenticated endpoint. Do not gate it on
        // the unauthenticated /api/health probe: that endpoint can fail or time out
        // independently while the device manifest endpoint remains available.

        var timeRequestStartElapsedMillis: Long? = null
        var previousTrustedServerTimeMillis: Long? = null
        var previousTrustedReceivedElapsedMillis: Long? = null
        var previousTrustedBootCount: Int? = null
        var timeRequestId: String? = null
        var timeServerInstanceId: String? = null
        var timeHttpStatus: Int? = null
        var expectedTrustedServerTimeMillis: Long? = null
        var rollbackDeltaMillis: Long? = null
        var trustedTimeResult = "NOT_RECEIVED"
        var incomingManifest: DeviceManifest? = null
        var failureStage = "LOAD_LOCAL_ANCHOR"
        val manifestResult = runCatching {
            failureStage = "READ_LOCAL_MANIFEST"
            attempt = attempt.copy(failureStage = failureStage)
            updateLastManifestAttempt(attempt)
            val previousAuthorizationEntity = db.manifestDao().active()
            timeRequestStartElapsedMillis = SystemClock.elapsedRealtime()
            val sameIdentityAuthorization = previousAuthorizationEntity?.takeIf { it.authorizationScreenId == c.screenId }
            previousTrustedServerTimeMillis = sameIdentityAuthorization?.authorizationServerTimeUtcMillis
            previousTrustedReceivedElapsedMillis = sameIdentityAuthorization?.authorizationReceivedElapsedMillis
            previousTrustedBootCount = sameIdentityAuthorization?.authorizationBootCount
            failureStage = "COMPARE_TRUSTED_ANCHOR"
            attempt = attempt.copy(failureStage = failureStage)
            updateLastManifestAttempt(attempt)
            expectedTrustedServerTimeMillis = expectedAuthenticatedServerTimeUtcMillis(
                previousTrustedServerTimeMillis,
                previousTrustedReceivedElapsedMillis,
                previousTrustedBootCount,
                timeRequestStartElapsedMillis ?: SystemClock.elapsedRealtime(),
                currentBootCount(),
            )
            failureStage = "REQUESTING_MANIFEST"
            attempt = attempt.copy(failureStage = failureStage)
            updateLastManifestAttempt(attempt)
            val incoming = fetchAuthenticatedManifest(api, c, clientRequestId)
            incomingManifest = incoming
            failureStage = "VALIDATE_TRUSTED_TIME"
            timeRequestId = incoming.requestId
            timeServerInstanceId = incoming.serverInstanceId
            timeHttpStatus = incoming.manifestHttpStatus
            val incomingServerTimeMillis = incoming.authenticatedServerTime?.toEpochMilli()
            val requestStart = timeRequestStartElapsedMillis ?: SystemClock.elapsedRealtime()
            rollbackDeltaMillis = authenticatedTimeDeltaMillis(expectedTrustedServerTimeMillis, incomingServerTimeMillis)
            trustedTimeResult = when {
                incoming.rawAuthenticatedServerTime.isNullOrBlank() -> "MISSING"
                incoming.authenticatedServerTime == null -> "MALFORMED"
                expectedTrustedServerTimeMillis != null && incomingServerTimeMillis != null && incomingServerTimeMillis < expectedTrustedServerTimeMillis!! -> "ROLLBACK"
                else -> "VALID"
            }
            attempt = attempt.copy(
                requestId = incoming.requestId,
                httpStatus = incoming.manifestHttpStatus,
                contentType = incoming.manifestContentType,
                serverInstanceId = incoming.serverInstanceId,
                trustedTimeResult = trustedTimeResult,
                authenticatedServerTimeUtc = incoming.authenticatedServerTime?.toString(),
                expectedServerTimeUtc = expectedTrustedServerTimeMillis?.let { Instant.ofEpochMilli(it).toString() },
                rollbackDeltaMillis = rollbackDeltaMillis,
                manifestVersion = incoming.version,
                manifestItemCount = incoming.items.size,
            )
            updateLastManifestAttempt(attempt)
            Log.i("OoroTrustedTime", "manifest time comparison clientRequestId=$clientRequestId requestId=${timeRequestId ?: "unavailable"} serverInstanceId=${safeDiagnosticId(timeServerInstanceId) ?: "unavailable"} status=${timeHttpStatus ?: "unknown"} result=$trustedTimeResult serverTimeUtc=${incoming.authenticatedServerTime ?: "unavailable"} expectedServerTimeUtc=${expectedTrustedServerTimeMillis?.let { Instant.ofEpochMilli(it) } ?: "unavailable"} rollbackDeltaMs=${rollbackDeltaMillis ?: "unavailable"} deviceElapsedStartMs=$requestStart deviceElapsedResponseMs=${SystemClock.elapsedRealtime()}")
            check(incomingServerTimeMillis != null) { "authenticated server time is missing or malformed" }
            check(expectedTrustedServerTimeMillis == null || incomingServerTimeMillis >= expectedTrustedServerTimeMillis!!) {
                "authenticated server time regressed against the monotonic anchor by ${rollbackDeltaMillis ?: "unknown"} ms"
            }
            check(incoming.screenId == c.screenId) { "manifest is assigned to a different screen" }
            failureStage = "VALIDATE_LAYOUT"
            validateLiveLayout(incoming)
            failureStage = "VERIFY_ASSETS"
            attempt = attempt.copy(failureStage = failureStage)
            updateLastManifestAttempt(attempt)
            val receivedElapsed = SystemClock.elapsedRealtime()
            val bootCount = currentBootCount()
            val authorization = issueOfflineAuthorization(c.screenId, incoming.generatedAt, incoming.validUntil, incoming.authenticatedServerTime, receivedElapsed, bootCount)
                ?: error("authenticated offline authorization lease is missing, expired, or invalid")
            val currentlyPlayingItems = active?.items.orEmpty().filter { it.id == session?.itemId }
            val required = incoming.items.filter { it.url.isNotBlank() }
            // Asked before the withdrawal is applied, which would make the answer "no".
            val revokes = revokesContent(active, incoming)
            val (cachedMainIds, sponsorCached) = revokeThenStage(db, sameIdentityAuthorization, active, incoming, publish = { reduced ->
                active = reduced
                _state.value = stateAfterSync(_state.value, repairMode, reduced)
            }) {
                if (active?.let { reauthorizes(it, incoming) } == true && renewAcceptedLease(db, incoming, authorization)) {
                    activeAuthorization = authorization
                    trustedTimeFailureMessage = null
                    _scheduleClock.value = trustedScheduleTime(authorization, c.screenId, SystemClock.elapsedRealtime(), currentBootCount()) ?: Instant.EPOCH
                    _authorizationValid.value = true
                    scheduleAuthorizationExpiry()
                }
                required.mapNotNull { item ->
                    if (SystemClock.elapsedRealtime() - receivedElapsed < STAGING_BUDGET_MILLIS) assets.ensure(item)?.let { item.id }
                    else assets.verifiedItemIds(listOf(item)).firstOrNull()
                }.toSet() to
                    (incoming.sponsoredItem?.let { item -> runCatching { assets.ensure(item) }.getOrNull() != null } == true)
            }
            val cachedIds = cachedMainIds + if (sponsorCached) setOfNotNull(incoming.sponsoredItem?.id) else emptySet()
            if (!canCommitDownloadedManifest(required.size, cachedMainIds.size, revokes)) error("required assets are unavailable")
            if (offlineAuthorizationRemainingMillis(authorization, c.screenId, SystemClock.elapsedRealtime(), currentBootCount()) <= 0L) error("manifest authorization expired while assets were prepared")
            failureStage = "ACTIVATE_MANIFEST"
            attempt = attempt.copy(failureStage = failureStage)
            updateLastManifestAttempt(attempt)
            val quotaHydrated = db.withTransaction {
                (incoming.items + listOfNotNull(incoming.sponsoredItem)).mapNotNull { it.deliveryQuota }.distinctBy { it.id }.forEach { quota ->
                    db.deliveryQuotaDao().mergeIncoming(DeliveryQuotaEntity(quota.id, incoming.items.firstOrNull { it.deliveryQuota?.id == quota.id }?.campaignId ?: incoming.sponsoredItem?.takeIf { it.deliveryQuota?.id == quota.id }?.campaignId.orEmpty(), quota.revision, quota.remainingPlays, quota.unlimited))
                }
                check(commitIfNewest(db, ManifestEntity(version=incoming.version,timezone=incoming.timezone,validUntil=incoming.validUntil?.toString(),json=ManifestCodec.encode(incoming),authorizationReceivedElapsedMillis=authorization.receivedElapsedMillis,authorizationBootCount=authorization.bootCount,authorizationDurationMillis=authorization.durationMillis,authorizationScreenId=authorization.screenId,authorizationServerTimeUtcMillis=authorization.serverTimeUtcMillis))) { "a newer playlist is already stored" }
                hydrateDeliveryQuotas(incoming)
            }
            recordManifestSync(context)
            active=quotaHydrated
            incoming.technicianAccess?.let { technician.provision(it) }
            if (incoming.layoutDelivery?.let { org.json.JSONObject(it).optString("assignmentId") } == renderedLayoutAssignmentId && renderedLayoutAssignmentId != null) {
                acknowledgeRenderedLayout(quotaHydrated)
            }
            activeAuthorization = authorization
            trustedTimeFailureMessage = null
            _manifestSyncFailure.value = null
            _scheduleClock.value = trustedScheduleTime(authorization, c.screenId, SystemClock.elapsedRealtime(), currentBootCount()) ?: Instant.EPOCH
            _authorizationValid.value = true
            _cachedPlaybackAllowed.value = false
            scheduleAuthorizationExpiry()
            _verifiedAssetIds.value = cachedIds
            val retainedItems = incoming.items + listOfNotNull(incoming.sponsoredItem) + currentlyPlayingItems
            assets.cleanup(
                retainedAssetIds(cachedIds, session?.itemId),
                retainedItems.mapNotNull { it.checksum?.takeIf { checksum -> checksum.matches(Regex("[0-9a-fA-F]{64}")) } }.toSet(),
            )
            online=true
            if (reconnectAttempt > 0 && db.proofDao().pendingCount() > 0) ProofSyncScheduler.enqueue(context, "server-recovered", recoveryProofDelayMillis(), replacePending = true)
            reconnectAttempt = 0
            reconnectJob?.cancel(); reconnectJob = null
            scheduleManifestRefresh(incoming)
            Log.w("OoroScreen", "manifest accepted displayId=${c.screenId} version=${incoming.version} items=${incoming.items.size}")
            attempt = attempt.copy(failureClass = "SUCCESS", trustedTimeResult = "VALID")
            updateLastManifestAttempt(attempt)
        }.onFailure { error ->
            _manifestSyncFailure.value = manifestSyncFailureMessage(error, networkValidated = hasValidatedInternet())
            incomingManifest?.takeIf { it.layoutDelivery != null }?.let { failed ->
                runCatching { api.acknowledgeLayout(c, failed, "FAILED", if (failureStage == "VERIFY_ASSETS") "ASSET_UNAVAILABLE" else "INVALID_LAYOUT") }
            }
            val apiFailure = error as? DeviceApiException
            val parsed = incomingManifest
            attempt = attempt.copy(
                requestId = apiFailure?.requestId ?: parsed?.requestId ?: timeRequestId,
                httpStatus = apiFailure?.status ?: parsed?.manifestHttpStatus ?: timeHttpStatus,
                contentType = apiFailure?.contentType ?: parsed?.manifestContentType,
                serverInstanceId = apiFailure?.serverInstanceId ?: parsed?.serverInstanceId ?: timeServerInstanceId,
                failureClass = manifestAttemptFailureClass(error, trustedTimeResult),
                failureStage = failureStage,
                exceptionClass = error.javaClass.simpleName,
                failureDetail = manifestAttemptFailureDetail(error),
                trustedTimeResult = trustedTimeResult,
                authenticatedServerTimeUtc = parsed?.authenticatedServerTime?.toString(),
                expectedServerTimeUtc = expectedTrustedServerTimeMillis?.let { Instant.ofEpochMilli(it).toString() },
                rollbackDeltaMillis = rollbackDeltaMillis,
                manifestVersion = parsed?.version,
                manifestItemCount = parsed?.items?.size,
            )
            updateLastManifestAttempt(attempt)
            if (timeRequestStartElapsedMillis != null) {
                Log.w("OoroTrustedTime", "manifest authorization failed clientRequestId=$clientRequestId requestId=${timeRequestId ?: apiFailure?.requestId ?: "unavailable"} serverInstanceId=${safeDiagnosticId(timeServerInstanceId ?: apiFailure?.serverInstanceId) ?: "unavailable"} httpStatus=${timeHttpStatus ?: apiFailure?.status ?: "unknown"} timeResult=$trustedTimeResult expectedServerTimeUtc=${expectedTrustedServerTimeMillis?.let { Instant.ofEpochMilli(it) } ?: "unavailable"} rollbackDeltaMs=${rollbackDeltaMillis ?: "unavailable"} failureClass=${attempt.failureClass}")
            }
            persistDiagnosticError(error)
            online=false
            if (currentOfflineAuthorizationRemainingMillis() <= 0L) trustedTimeFailureMessage = trustedTimeFailure(error)
            if (error is DeviceApiException && needsRepair(error, c)) showRecovery(error) else { keepCachedPlayback(c); trustedTimeFailureMessage?.let { _diagnostic.value = it }; scheduleReconnect() }
            Log.w("OoroManifestSync", "manifest unavailable clientRequestId=$clientRequestId requestId=${attempt.requestId ?: "unavailable"} status=${attempt.httpStatus ?: "unknown"} contentType=${attempt.contentType ?: "unavailable"} failureClass=${attempt.failureClass} serverInstanceId=${attempt.serverInstanceId ?: "unavailable"}")
        }
        _state.value = stateAfterSync(_state.value, repairMode, active ?: fallback(c))
        runCatching {
            Log.w("OoroScreen", "heartbeat sending displayId=${c.screenId} tokenPresent=true paired=true")
            val current = session
            api.heartbeat(c, if (current != null) PlayerStatus.PLAYING else if (manifestResult.isSuccess) PlayerStatus.READY else PlayerStatus.DEGRADED, active?.version ?: 0, withDeviceHealth(HeartbeatTelemetry(location.current(), current?.campaignId, current?.creativeId, current?.assetId, current?.let { "PLAYING" } ?: idleState(), current?.startedAt, playbackPositionMs, current?.expectedDurationMs)))
            Log.w("OoroScreen", "heartbeat accepted displayId=${c.screenId} tokenPresent=true paired=true")
            _diagnostic.value = trustedTimeFailureMessage ?: if (manifestResult.isSuccess) "Manifest accepted · heartbeat accepted" else "LKG/fallback active · heartbeat accepted"
        }.onFailure { error ->
            if (error is DeviceApiException && needsRepair(error, c)) showRecovery(error) else _diagnostic.value = "Heartbeat failed · cached content remains active"
            Log.w("OoroScreen", "heartbeat failed displayId=${c.screenId} tokenPresent=true paired=true", error)
        }
        runCatching { CommandProcessor(context, api, store, reportHealth = ::reportHealth).poll() }
            .onFailure { error -> Log.w("OoroScreen", "command poll failed displayId=${c.screenId}", error) }
        // Optional analytics runs after manifests, heartbeat and commands and never changes ad authority.
        runCatching { pulseSyncMutex.withLock { com.ooro.screenplayer.pulse.ScreenPulse(context, db).sync(c, api) } }
    }
    private fun keepCachedPlayback(credentials: DeviceCredentials? = store.credentials()) {
        val timeAuthorized = !store.authorizationRevocationPending() && credentials != null && active != null && currentOfflineAuthorizationRemainingMillis() > 0L
        _authorizationValid.value = timeAuthorized
        _diagnostic.value = when {
            timeAuthorized -> "Authorized cached playback active · reconnecting"
            else -> trustedTimeFailureMessage ?: trustedTimeUnavailableDiagnostic()
        }
        _cachedPlaybackAllowed.value = timeAuthorized
        if (credentials != null) _state.value = stateAfterSync(_state.value, repairMode, active ?: fallback(credentials))
    }
    private fun trustedTimeUnavailableDiagnostic(): String = trustedTimeUnavailableMessage(
        activeAuthorization,
        store.credentials()?.screenId,
        SystemClock.elapsedRealtime(),
        currentBootCount(),
    )
    private fun scheduleManifestRefresh(manifest: DeviceManifest) {
        manifestRefreshJob?.cancel()
        val remaining = currentOfflineAuthorizationRemainingMillis()
        if (remaining <= 0L) {
            Log.w("OoroScreen", "offline authorization lease is invalid; authenticated sync is required")
            return
        }
        val delayMillis = (remaining - MANIFEST_REFRESH_LEAD_MILLIS).coerceAtLeast(0L)
        manifestRefreshJob = viewModelScope.launch {
            Log.i("OoroScreen", "manifest refresh scheduled before monotonic authorization expiry delayMs=$delayMillis")
            if (delayMillis > 0) delay(delayMillis)
            if (store.credentials() != null && hasValidatedInternet()) {
                Log.i("OoroScreen", "manifest authorization refresh due")
                sync()
            }
        }
    }
    internal fun brightnessTime(): Instant? = trustedScheduleTime(activeAuthorization, _pairedScreenId.value,
        SystemClock.elapsedRealtime(), currentBootCount())
    private fun currentBootCount(): Int? = runCatching { Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT) }.getOrNull()
    private fun currentOfflineAuthorizationRemainingMillis(): Long {
        if (store.authorizationRevocationPending()) return 0L
        return offlineAuthorizationRemainingMillis(activeAuthorization, store.credentials()?.screenId, SystemClock.elapsedRealtime(), currentBootCount())
    }
    fun isOfflineAuthorizationValid(): Boolean = currentOfflineAuthorizationRemainingMillis() > 0L
    private fun scheduleAuthorizationExpiry() {
        authorizationExpiryJob?.cancel()
        val remaining = currentOfflineAuthorizationRemainingMillis()
        if (remaining <= 0L) {
            _authorizationValid.value = false
            _cachedPlaybackAllowed.value = false
            return
        }
        authorizationExpiryJob = viewModelScope.launch {
            delay(remaining)
            if (currentOfflineAuthorizationRemainingMillis() <= 0L) {
                _authorizationValid.value = false
                _cachedPlaybackAllowed.value = false
                _diagnostic.value = "Authenticated schedule authorization expired · validated internet is required for a fresh manifest sync before playback can resume."
                val playing = session?.let { current -> active?.items?.firstOrNull { it.id == current.itemId } }
                if (playing != null) creativeFinished(playing, shownMs(playing), false, "AUTHORIZATION_EXPIRED")
                Log.w("OoroScreen", "cached delivery withheld because the server authorization lease expired")
            }
        }
    }
    private fun scheduleReconnect() {
        if (reconnectJob?.isActive == true || store.credentials() == null) return
        reconnectJob = viewModelScope.launch {
            reconnectAttempt = (reconnectAttempt + 1).coerceAtMost(8)
            delay(syncRetryDelayMillis(reconnectAttempt, Random.nextDouble()))
            if (store.credentials() != null) sync()
        }
    }
    /** A refusal of a token that has been renewed meanwhile says nothing about this screen. */
    private fun needsRepair(error: DeviceApiException, used: DeviceCredentials) = error.kind.requiresRepair() && store.credentials()?.token == used.token && !store.restoreReplacedToken(used)
    private fun showRecovery(error: DeviceApiException) { _cachedPlaybackAllowed.value = false; _diagnostic.value = recoveryMessage(error.kind); _state.value = ScreenState.AuthRecovery(error.kind, recoveryMessage(error.kind), cachedManifest = active) }
    private fun trustedTimeFailure(error: Throwable?): String {
        if (error == null && !hasValidatedInternet()) return "Trusted time unavailable: Android has not validated this network; checking the authenticated OORO connection."
        val kind = (error as? DeviceApiException)?.kind
        return when (kind) {
            DeviceFailureKind.DNS_ERROR -> "Trusted time unavailable: OORO API DNS lookup failed."
            DeviceFailureKind.TLS_ERROR -> "Trusted time unavailable: HTTPS/TLS validation failed."
            DeviceFailureKind.AUTH_EXPIRED, DeviceFailureKind.AUTH_INVALID, DeviceFailureKind.AUTH_REVOKED, DeviceFailureKind.PAIRING_REQUIRED -> "Trusted time unavailable: device authentication was rejected."
            DeviceFailureKind.NETWORK_UNAVAILABLE, DeviceFailureKind.CONNECTION_REFUSED, DeviceFailureKind.TIMEOUT -> "Trusted time unavailable: OORO API connection failed."
            else -> "Trusted time unavailable: authenticated server time response was missing, invalid, expired, or moved backwards."
        }
    }
    private fun recoveryMessage(kind: DeviceFailureKind): String = when (kind) {
        DeviceFailureKind.DNS_ERROR, DeviceFailureKind.CONNECTION_REFUSED, DeviceFailureKind.TIMEOUT, DeviceFailureKind.TLS_ERROR, DeviceFailureKind.NETWORK_UNAVAILABLE -> "Unable to reach OORO. Check the network connection and try again."
        DeviceFailureKind.AUTH_EXPIRED -> "Device session expired. Reconnect to request a fresh session."
        DeviceFailureKind.AUTH_INVALID, DeviceFailureKind.AUTH_REVOKED -> "Device authentication needs to be repaired."
        DeviceFailureKind.DEVICE_NOT_FOUND -> "This device is no longer registered with OORO."
        DeviceFailureKind.PAIRING_REQUIRED -> "This device needs to be paired again."
        DeviceFailureKind.EDGE_REJECTED -> "Staging edge protection rejected the request. An administrator must inspect the matching edge request."
        DeviceFailureKind.SERVER_UNAVAILABLE -> "OORO is temporarily unavailable. Please try again."
        DeviceFailureKind.MANIFEST_PARSE_FAILED -> "OORO returned a response the screen could not parse. Please try again."
        DeviceFailureKind.REQUEST_FAILED -> "We couldn't connect this screen to OORO. Please try again."
    }

    fun currentItem(manifest: DeviceManifest, offset: Int = _playbackOffset.value, verifiedIds: Set<String> = _verifiedAssetIds.value, allowCachedOffline: Boolean = _cachedPlaybackAllowed.value, now: Instant = _scheduleClock.value): ManifestItem? {
        if (currentOfflineAuthorizationRemainingMillis() <= 0L) {
            _authorizationValid.value = false
            _cachedPlaybackAllowed.value = false
            return null
        }
        val current = manifest.items.find { it.id == session?.itemId && it.id in verifiedIds && it.isCampaignDateEligibleAt(now) }
        val emergency = manifest.items.any { it.priority >= 1000 && it.hasAuthorizedDeliveryQuota && it.isCampaignDateEligibleAt(now) }
        return current?.takeIf { !emergency || it.priority >= 1000 }
            ?: if (allowCachedOffline) nextVerifiedCachedItem(manifest, scheduler, now, offset, verifiedIds)
                else nextVerifiedManifestItem(manifest, scheduler, now, offset, verifiedIds)
    }

    fun markAssetUnavailable(itemId: String) {
        if (itemId in _verifiedAssetIds.value) {
            _verifiedAssetIds.value = _verifiedAssetIds.value - itemId
            _playbackOffset.value += 1
            Log.w("OoroScreen", "cached asset unavailable; skipping unplayable item")
        }
    }
    /** The renderer and offer panel use the same manifest item for every frame. */
    fun activatePresentation(item: ManifestItem) { if (_currentCreative.value?.id != item.id) _currentCreative.value = item }
    private val startingItems = mutableSetOf<String>()
    fun creativeStarted(item: ManifestItem) {
        if (!recorder.available.value || session?.itemId == item.id || !startingItems.add(item.id)) return
        val quota = item.deliveryQuota
        if (quota == null) { startingItems.remove(item.id); _diagnostic.value = "Delivery authorization missing · waiting for an authorized manifest"; return }
        val authenticatedStart = trustedScheduleTime(activeAuthorization, store.credentials()?.screenId, SystemClock.elapsedRealtime(), currentBootCount())
        val playbackSession = PlaybackSession(java.util.UUID.randomUUID().toString(), item.id, item.campaignId, item.creativeId, item.assetId, authenticatedStart ?: Instant.now(), item.durationSeconds * 1000L, quota.id, quota.revision, timingVerified = authenticatedStart != null, manifestVersion = active?.version)
        viewModelScope.launch {
            var attempted: ProofOfPlay? = null
            try {
                // PR #117's explicit unlimited grant is not a local play counter.
                // Keep bounded legacy quota accounting, but never reserve or
                // decrement plays for an unmetered grant.
                val requiresReservation = requiresLocalQuotaReservation(quota)
                val screenId = store.credentials()?.screenId ?: return@launch
                val started = proofForPlayback(playbackSession, screenId, deviceId, playbackSession.startedAt, 0L, false, "STARTED", BuildConfig.VERSION_NAME)
                attempted = started
                if (!journal.begin(started, currentBootCount(), requiresReservation)) {
                    _diagnostic.value = "Authorized delivery quota exhausted · waiting for a new server grant"
                    _playbackOffset.value += 1
                    return@launch
                }
                if (requiresReservation) refreshPersistedQuotas()
                if (!recorder.available.value || PlaybackControl.isPaused(context, screenId) || !playback.start(playbackSession)) { journal.abandon(playbackSession.eventId); return@launch }
                PlaybackControl.showing.value = true
                playbackStartedElapsed = SystemClock.elapsedRealtime()
                scheduler.recordStarted(item)
                _currentCreative.value = item
                playbackPositionMs = 0
                reportPlayback(item, "PLAYING")
            } catch (error: kotlinx.coroutines.CancellationException) {
                throw error
            } catch (error: Exception) {
                // Storage refused the start, so this showing is not a play. Advertising stops until a play can be recorded.
                Log.e("OoroPlayback", "play not recorded; storage refused the start reason=${error.javaClass.simpleName}")
                _diagnostic.value = "Storage is full · advertising is held until plays can be recorded"
                attempted?.let { start -> recorder.refused { journal.rehearse(start, currentBootCount()) } }
            } finally { startingItems.remove(item.id) }
        }
    }
    private fun idleState() = if (PlaybackControl.isPaused(context, store.credentials()?.screenId)) "PAUSED" else "IDLE"
    /** Ends the play under way with what was really shown. It is not a completed delivery. */
    private fun stopForPause() {
        val current = session ?: return
        val item = _currentCreative.value?.takeIf { it.id == current.itemId } ?: active?.items?.firstOrNull { it.id == current.itemId } ?: return
        creativeFinished(item, shownMs(item), false, PLAYBACK_PAUSED_REASON)
    }
    private fun shownMs(item: ManifestItem): Long = shownMillis(item, playbackPositionMs, playbackStartedElapsed, SystemClock.elapsedRealtime())
    /** A video that never started has no session to close; skip it instead of holding the playlist. */
    fun videoFailed(item: ManifestItem, positionMs: Long, reason: String?) {
        if (session?.itemId == item.id) creativeFinished(item, positionMs, false, reason) else markAssetUnavailable(item.id)
    }
    fun creativePosition(item: ManifestItem, positionMs: Long) { if (session?.itemId == item.id) playbackPositionMs = positionMs.coerceAtLeast(0) }
    /** False while plays cannot be recorded: no further advertising may be shown. */
    val playsRecordable: StateFlow<Boolean> = recorder.available
    private fun finishPlayback(event: ProofOfPlay) {
        recorder.record {
            com.ooro.screenplayer.sync.recordProofThenSchedule(
                record = { journal.finish(event); runCatching { refreshPersistedQuotas() } },
                schedule = { ProofSyncScheduler.enqueue(context, "playback-recorded") },
            )
        }
    }
    fun creativeFinished(item: ManifestItem, actualMs: Long, success: Boolean, reason: String? = null) { val s = playback.finish(item.id) ?: return; PlaybackControl.showing.value = false; val accepted = success && (item.type != CreativeType.VIDEO || ProofPolicy().videoSuccess(s.expectedDurationMs, actualMs)); val authenticatedEnd = trustedScheduleTime(activeAuthorization, store.credentials()?.screenId, SystemClock.elapsedRealtime(), currentBootCount()); reportPlayback(item, if (reason == PLAYBACK_PAUSED_REASON) "PAUSED" else if (accepted) "IDLE" else "FAILED", actualMs); playbackPositionMs = null; if (_currentCreative.value?.id == item.id) _currentCreative.value = null; _playbackOffset.value = _playbackOffset.value + 1; finishPlayback(ProofOfPlay(eventId = s.eventId, manifestVersion = s.manifestVersion, screenId = store.credentials()?.screenId ?: "", deviceId = deviceId, campaignId = s.campaignId, creativeId = s.creativeId, scheduleItemId = s.itemId, startedAt = s.startedAt, endedAt = authenticatedEnd ?: Instant.now(), expectedDurationMs = s.expectedDurationMs, actualPlayedMs = actualMs, success = accepted, failureReason = reason ?: if (!accepted) "PLAYBACK_BELOW_COMPLETION_POLICY" else null, appVersion = BuildConfig.VERSION_NAME, assetId = s.assetId, deliveryGrantId = item.deliveryQuota?.id, deliveryQuotaRevision = item.deliveryQuota?.revision, timingVerified = s.timingVerified && authenticatedEnd != null)) }
    /** Puts a sponsored display on record before it is shown. Null means it may not be shown. */
    suspend fun sponsoredDisplayStarting(item: ManifestItem): String? {
        val credentials = store.credentials() ?: return null
        val quota = item.deliveryQuota
        if (item.type != CreativeType.IMAGE || quota == null || !recorder.available.value) return null
        val authenticatedStart = trustedScheduleTime(activeAuthorization, credentials.screenId, SystemClock.elapsedRealtime(), currentBootCount())
        val at = authenticatedStart ?: Instant.now()
        val started = ProofOfPlay(eventId = java.util.UUID.randomUUID().toString(), manifestVersion = active?.version, screenId = credentials.screenId, deviceId = deviceId, campaignId = item.campaignId, creativeId = item.creativeId, scheduleItemId = item.id, startedAt = at, endedAt = at, expectedDurationMs = item.durationSeconds * 1_000L, actualPlayedMs = 0L, success = false, failureReason = "STARTED", appVersion = BuildConfig.VERSION_NAME, assetId = item.assetId, slot = "SPONSORED", deliveryGrantId = quota.id, deliveryQuotaRevision = quota.revision, timingVerified = authenticatedStart != null)
        // Not cancellable: a start that was written but never answered would be reported as a play cut short.
        return kotlinx.coroutines.withContext(kotlinx.coroutines.NonCancellable) {
            try {
                if (!journal.begin(started, currentBootCount(), requiresLocalQuotaReservation(quota))) {
                    Log.w("OoroPlayback", "sponsored display withheld: authorized quota unavailable campaignId=${item.campaignId} creativeId=${item.creativeId}")
                    return@withContext null
                }
                sponsorPlays[started.eventId] = SponsorPlay(started, SystemClock.elapsedRealtime())
                started.eventId
            } catch (error: Exception) {
                Log.e("OoroPlayback", "sponsored display withheld; storage refused the start reason=${error.javaClass.simpleName}")
                recorder.refused { journal.rehearse(started, currentBootCount()) }
                null
            }
        }.also { id -> if (id != null && (!kotlinx.coroutines.currentCoroutineContext().isActive || !recorder.available.value || PlaybackControl.isPaused(context, credentials.screenId))) { sponsoredDisplayEnded(id, 0L, false); return null } }
    }
    /** Closes a sponsored display with what was really shown. One cut short is reported as such and gives its delivery back. */
    fun sponsoredDisplayEnded(eventId: String, shownMs: Long, success: Boolean) {
        val started = sponsorPlays.remove(eventId)?.started ?: return
        if (shownMs < 1_000L) { recorder.record { journal.abandon(eventId) }; return }
        val authenticatedEnd = trustedScheduleTime(activeAuthorization, started.screenId, SystemClock.elapsedRealtime(), currentBootCount())
        finishPlayback(started.copy(endedAt = authenticatedEnd ?: Instant.now(), actualPlayedMs = shownMs, success = success, failureReason = if (success) null else "INTERRUPTED", timingVerified = started.timingVerified && authenticatedEnd != null))
    }
    fun setNavigationState(state: NavigationState) { _navigation.value = state.copy(currentLatitude = _location.value?.latitude, currentLongitude = _location.value?.longitude) }
    fun reportMapHealth(rendered: Boolean, error: String? = null) { _mapTilesRendered.value = rendered; _mapTileError.value = error }
    private fun reportPlayback(item: ManifestItem, state: String, positionMs: Long? = null) { viewModelScope.launch { if (hasValidatedInternet()) store.credentials()?.let { credentials -> runCatching { api.heartbeat(credentials, if (state == "PLAYING") PlayerStatus.PLAYING else if (state == "FAILED") PlayerStatus.ERROR else PlayerStatus.READY, db.manifestDao().active()?.version ?: 0, withDeviceHealth(HeartbeatTelemetry(location.current(), item.campaignId, item.creativeId, item.assetId, state, session?.startedAt, positionMs, item.durationSeconds * 1000L))) } } } }
    suspend fun localFile(item: ManifestItem): String? = assets.ensure(item)?.absolutePath
    private val technician = com.ooro.screenplayer.technician.TechnicianStore(context)
    private val _staffChallenge = MutableStateFlow<String?>(null)
    /** Non-null while the code dialog is open; the text explains the last refusal. */
    val staffChallenge: StateFlow<String?> = _staffChallenge
    private var technicianSessionJob: Job? = null
    /** Authenticated server time, or null when it cannot be established. */
    fun trustedNow(): Instant? = trustedScheduleTime(activeAuthorization, store.credentials()?.screenId, SystemClock.elapsedRealtime(), currentBootCount())
    fun showAdmin() {
        if (BuildConfig.TECHNICIAN_UNGATED) { openAdmin(); return }
        _staffChallenge.value = if (technicianGrant() == null) "Technician access is not set up for this screen. Contact OORO support." else ""
    }
    private fun technicianGrant() = BuildConfig.TECHNICIAN_TEST_SECRET.takeIf { it.isNotBlank() }
        ?.let { com.ooro.screenplayer.technician.TechnicianGrant(it.toByteArray(), emptyList()) } ?: technician.grant()
    fun submitStaffCode(code: String) {
        val trusted = trustedScheduleTime(activeAuthorization, store.credentials()?.screenId, SystemClock.elapsedRealtime(), currentBootCount())
            ?: BuildConfig.TECHNICIAN_TEST_SECRET.takeIf { it.isNotBlank() }?.let { Instant.now() }
        val (result, state) = com.ooro.screenplayer.technician.verifyTechnician(code, technicianGrant(), technician.state(), trusted?.epochSecond, SystemClock.elapsedRealtime(), currentBootCount() ?: 0)
        technician.save(state)
        technician.audit("ACCESS_${result.name}")
        when (result) {
            com.ooro.screenplayer.technician.TechnicianResult.GRANTED -> { _staffChallenge.value = null; openAdmin(); expireTechnicianSession() }
            com.ooro.screenplayer.technician.TechnicianResult.LOCKED -> _staffChallenge.value = "Too many attempts. Wait before trying again."
            com.ooro.screenplayer.technician.TechnicianResult.REFUSED -> _staffChallenge.value = "That code was not accepted."
            com.ooro.screenplayer.technician.TechnicianResult.NOT_CONFIGURED -> _staffChallenge.value = "Technician access is not set up for this screen. Contact OORO support."
        }
    }
    fun cancelStaffCode() { _staffChallenge.value = null }
    private fun expireTechnicianSession() {
        val opened = SystemClock.elapsedRealtime()
        technicianSessionJob?.cancel()
        technicianSessionJob = viewModelScope.launch {
            while (_state.value is ScreenState.Admin) {
                if (com.ooro.screenplayer.technician.technicianSessionExpired(opened, SystemClock.elapsedRealtime())) {
                    technician.audit("SESSION_EXPIRED"); closeAdmin(); break
                }
                delay(5_000)
            }
        }
    }
    private fun openAdmin() {
        _state.value = ScreenState.Admin(active)
        // Entering technician mode should not start an unrequested network probe.
        // Populate local cache/proof counts first; the visible Refresh action performs
        // the explicit API/heartbeat check.
        technicianSnapshotJob?.cancel()
        technicianSnapshotJob = viewModelScope.launch {
            val stored = db.manifestDao().active()
            val manifest = active ?: stored?.let { runCatching { ManifestCodec.parse(it.json) }.getOrNull() }
            val counts = manifest?.let { assets.verify(it.items) } ?: (0 to 0)
            val queued = db.proofDao().pendingCount()
            val recentErrors = db.errorDao().recent(5)
            _diagnostics.value = _diagnostics.value.copy(
                verifiedAssets = counts.first,
                missingAssets = counts.second,
                proofQueued = queued,
                recentErrors = recentErrors,
                manifestLastSyncAt = lastManifestSyncAt(context),
            )
        }
    }
    fun closeAdmin() {
        technicianSessionJob?.cancel()
        val credentials = store.credentials()
        _state.value = when {
            active != null -> ScreenState.Player(active!!)
            credentials != null -> ScreenState.Player(fallback(credentials))
            else -> ScreenState.Setup()
        }
    }
    fun unpair() {
        repairMode = false
        viewModelScope.launch {
            val credentials = store.credentials()
            if (credentials == null) { clearInMemoryAuthorizationAfterUnpair(); return@launch }
            if (!hasValidatedInternet()) { _state.value = ScreenState.Setup("Unpair was not sent · validated internet is required before OORO can acknowledge it.", true); return@launch }
            if (!store.authorizationRevocationPending() && !store.beginAuthorizationRevocation(forUnpair = true)) {
                active = null; activeAuthorization = null; _authorizationValid.value = false; _cachedPlaybackAllowed.value = false; _currentCreative.value = null
                val oldAuthorizationCleared = runCatching { db.manifestDao().invalidateAuthorization() }.isSuccess
                _state.value = ScreenState.Setup("Unpair was not sent · local authorization revocation could not be saved.", true)
                _diagnostic.value = if (oldAuthorizationCleared) "Authorization marker could not be saved; cached authorization was cleared locally. Retry unpair when storage is healthy." else "Authorization marker and cached authorization cleanup both failed. Playback is paused; storage repair is required."
                return@launch
            }
            active = null; activeAuthorization = null
            _authorizationValid.value = false; _cachedPlaybackAllowed.value = false; _currentCreative.value = null
            _state.value = ScreenState.Setup("Unpair pending · waiting for OORO acknowledgement.", true)
            runCatching { api.unpair(credentials) }.onSuccess {
                val cleanup = retryAuthorizationRevocation(store) { db.manifestDao().invalidateAuthorization() }
                val localAuthorizationRevoked = cleanup is AuthorizationRevocationAttempt.Cleared || cleanup is AuthorizationRevocationAttempt.NotPending
                store.clear()
                clearInMemoryAuthorizationAfterUnpair()
                technician.clear(); _state.value = ScreenState.Setup(if (localAuthorizationRevoked) "Unpair acknowledged · pair this device again before playback." else "OORO acknowledged unpair · local authorization cleanup was incomplete. Pair again while online to refresh safely.", true)
                if (cleanup is AuthorizationRevocationAttempt.Pending) _diagnostic.value = cleanup.diagnostic
            }.onFailure { error ->
                _state.value = ScreenState.Setup("Unpair acknowledgement is unavailable · local credentials are retained. Reconnect and check pairing status before retrying.", true)
                _diagnostic.value = "Unpair request outcome is unknown · local credentials remain stored until an acknowledgement is received."
                Log.w("OoroScreen", "unpair not acknowledged; retaining pairing state kind=${(error as? DeviceApiException)?.kind ?: error.javaClass.simpleName}")
            }
        }
    }
    private fun clearInMemoryAuthorizationAfterUnpair() {
        authorizationExpiryJob?.cancel(); manifestRefreshJob?.cancel(); reconnectJob?.cancel()
        activeAuthorization = null; trustedTimeFailureMessage = null; active = null; online = false
        _pairedScreenId.value = null; _authorizationValid.value = false; _cachedPlaybackAllowed.value = false
        _verifiedAssetIds.value = emptySet(); _currentCreative.value = null
        _state.value = ScreenState.Setup("Screen is unpaired · enter a pairing code to restore authenticated playback.", true)
        _diagnostic.value = "Screen is unpaired · pair this device to sync approved content."
    }
    fun runDiagnostics() { viewModelScope.launch {
        _diagnostics.value = _diagnostics.value.copy(running = true, message = "Running network and device checks…")
        val validated = hasValidatedInternet()
        val probe = if (validated) kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { probeApi(BuildConfig.API_BASE_URL) }
            else ApiProbe(java.net.URL(BuildConfig.API_BASE_URL).host, null, false, null, null, null, "Android has not validated an internet connection")
        var result = _diagnostics.value.copy(running = false, probe = probe, message = null)
        result = if (probe.connected) result.copy(apiLastSuccessAt = System.currentTimeMillis(), apiLastError = null)
            else result.copy(apiLastError = probe.error ?: "Could not connect to host")

        // Health is an unauthenticated connectivity probe. Always exercise the
        // paired heartbeat separately so health failures cannot hide auth status.
        val credentials = store.credentials()
        var heartbeatSucceeded = false
        result = result.copy(heartbeatLastAttemptAt = System.currentTimeMillis())
        if (credentials != null) {
            if (!validated) result = result.copy(heartbeatError = "Internet connectivity is not validated") else runCatching {
                api.heartbeat(credentials, PlayerStatus.DEGRADED, active?.version ?: db.manifestDao().active()?.version ?: 0,
                    withDeviceHealth(HeartbeatTelemetry(location.current())))
            }.onSuccess {
                heartbeatSucceeded = true
                result = result.copy(heartbeatLastSuccessAt = System.currentTimeMillis(), heartbeatStatus = null, heartbeatError = null)
            }.onFailure { error ->
                val status = (error as? DeviceApiException)?.status
                    ?: Regex("HTTP\\s+(\\d{3})").find(error.message.orEmpty())?.groupValues?.getOrNull(1)?.toIntOrNull()
                result = result.copy(heartbeatStatus = status, heartbeatError = sanitizeDiagnosticError(error.message))
            }
        } else result = result.copy(heartbeatError = "Device is not paired")

        val stored = db.manifestDao().active()
        val manifest = active ?: stored?.let { runCatching { ManifestCodec.parse(it.json) }.getOrNull() }
        val counts = manifest?.let { assets.verify(it.items) } ?: (0 to 0)
        val queued = db.proofDao().pendingCount()
        val recentErrors = db.errorDao().recent(5)
        _diagnostics.value = result.copy(
            manifestLastSyncAt = stored?.let { lastManifestSyncAt(context) },
            manifestLastAttemptAt = System.currentTimeMillis(),
            manifestError = _manifestSyncFailure.value ?: if (manifest == null) "No cached manifest" else null,
            verifiedAssets = counts.first,
            missingAssets = counts.second,
            proofQueued = queued,
            recentErrors = recentErrors,
            lastDiagnosis = diagnose(probe, credentials != null, heartbeatSucceeded, result.heartbeatStatus,
                result.heartbeatError, manifest, counts.second, queued),
        )
    } }
    private suspend fun reportHealth(credentials: DeviceCredentials) = reportHealth(credentials, location.current())
    private suspend fun reportHealth(credentials: DeviceCredentials, fix: com.ooro.screenplayer.location.LocationSnapshot?) {
        val current = session
        api.heartbeat(credentials, if (current != null) PlayerStatus.PLAYING else PlayerStatus.READY,
            db.manifestDao().active()?.version ?: 0,
            withDeviceHealth(HeartbeatTelemetry(fix, current?.campaignId, current?.creativeId, current?.assetId,
                current?.let { "PLAYING" } ?: idleState(), current?.startedAt,
                if (current != null) playbackPositionMs else null, current?.expectedDurationMs)))
    }
    private fun withDeviceHealth(telemetry: HeartbeatTelemetry): HeartbeatTelemetry {
        val network = networkInfo(context)
        val storage = android.os.StatFs(context.filesDir.absolutePath)
        return telemetry.copy(networkType = network.type, networkConnected = network.internet,
            storageFree = storage.availableBytes, storageTotal = storage.blockCountLong * storage.blockSizeLong,
            supportedCommands = com.ooro.screenplayer.sync.supportedCommands(context))
    }
    private fun diagnose(probe: ApiProbe, paired: Boolean, heartbeatSucceeded: Boolean, heartbeatStatus: Int?, heartbeatError: String?, manifest: DeviceManifest?, missingAssets: Int, queued: Int): String = when {
        !paired -> "Device is not paired"
        heartbeatStatus == 401 -> "Device authentication expired or invalid"
        heartbeatStatus != null && heartbeatStatus >= 500 -> "Authenticated heartbeat returned an OORO server error"
        heartbeatError != null && !networkInfo(context).internet -> "Internet connectivity is not validated; authenticated heartbeat could not complete"
        heartbeatError != null -> "Authenticated heartbeat failed: ${heartbeatError.take(100)}"
        !probe.connected && heartbeatSucceeded -> "Authenticated heartbeat succeeded; the separate /api/health probe failed"
        !probe.connected && probe.failureKind == "DNS_ERROR" -> "DNS_ERROR · API host could not be resolved"
        !probe.connected && probe.failureKind == "CONNECTION_REFUSED" -> "CONNECTION_REFUSED · API is not reachable on port 8080"
        !probe.connected && probe.failureKind == "TIMEOUT" -> "TIMEOUT · API did not respond"
        !probe.connected && probe.failureKind == "TLS_ERROR" -> "TLS_ERROR · secure connection failed"
        !probe.connected && BuildConfig.API_BASE_URL.startsWith("http://") -> "Development server IP may have changed or port 8080 is unreachable"
        !probe.connected -> "OORO server cannot be reached"
        location.current() == null -> "Waiting for GPS signal"
        manifest != null && missingAssets > 0 -> "Creative download failed"
        queued > 0 && !probe.connected -> "Proofs waiting for connection"
        else -> "No blocking issue detected"
    }
    fun diagnosticReport(): String { val d = _diagnostics.value; val n = networkInfo(context); val l = locationDiagnostics(context); val c = store.credentials(); val stat = android.os.StatFs(context.filesDir.absolutePath); val policy = context.getSystemService(android.app.admin.DevicePolicyManager::class.java); val owner = policy.isDeviceOwnerApp(context.packageName); val activity = context.getSystemService(android.app.ActivityManager::class.java); val lockTask = activity.lockTaskModeState != android.app.ActivityManager.LOCK_TASK_MODE_NONE; val home = runCatching { android.content.Intent(android.content.Intent.ACTION_MAIN).addCategory(android.content.Intent.CATEGORY_HOME).let { intent -> context.packageManager.resolveActivity(intent, android.content.pm.PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo?.packageName } }.getOrNull(); return buildString {
        appendLine("OORO DIAGNOSTIC"); appendLine("Screen ID       ${c?.screenId ?: "UNPAIRED"}"); appendLine("Device ID       $deviceId"); appendLine("App version     ${BuildConfig.VERSION_NAME}"); appendLine("Android         ${android.os.Build.VERSION.RELEASE} (API ${android.os.Build.VERSION.SDK_INT})"); appendLine("Build identity  ${android.os.Build.FINGERPRINT}"); appendLine("Device model    ${android.os.Build.MANUFACTURER} ${android.os.Build.MODEL}"); appendLine("API host        ${BuildConfig.API_BASE_URL}"); appendLine("Environment     ${backendEnvironment()}"); appendLine("Mock backend    ${if (BuildConfig.USE_MOCK_BACKEND) "ON" else "OFF"}"); appendLine("Network         ${n.type} · validated internet=${n.internet}"); appendLine("Device IP       ${n.ip ?: "unavailable"}"); appendLine("API             ${if (d.probe?.connected == true) "CONNECTED" else "UNREACHABLE"}"); appendLine("Pairing         ${if (c != null) "PAIRED" else "UNPAIRED"}"); appendLine("Manifest        ${active?.let { "v${it.version} · ${it.layout.name} · contract ${it.layoutContractVersion}" } ?: "UNKNOWN"}"); appendLine("Manifest sync   ${_manifestSyncFailure.value ?: "no recorded failure"}"); appendLine("Last sync       ${relativeTime(lastManifestSyncAt(context))}"); appendLine("Assets          ${d.verifiedAssets} verified, ${d.missingAssets} missing"); appendLine("Storage         ${stat.availableBytes} free / ${stat.blockCountLong * stat.blockSizeLong} bytes"); appendLine("Playback        ${_currentCreative.value?.creativeId ?: "Unknown"}"); appendLine("Proof queue     ${d.proofQueued} waiting"); appendLine("Home app        ${home ?: "Unknown"} · OORO=${home == context.packageName}"); appendLine("Device Owner    ${if (owner) "PRESENT" else "ABSENT"}"); appendLine("Lock Task       ${if (lockTask) "ACTIVE" else "INACTIVE"}"); appendLine("GPS             ${if (l.permission && (l.gps || l.network)) "AVAILABLE" else "UNAVAILABLE"}"); appendLine("Primary issue   ${d.lastDiagnosis ?: "Not run"}"); d.recentErrors.take(5).forEachIndexed { index, error -> appendLine("Recent error ${index + 1}  $error") }
        d.lastManifestAttempt?.let { attempt ->
            appendLine("Manifest attempt ${java.time.Instant.ofEpochMilli(attempt.attemptedAtMillis)} androidValidated=${attempt.androidNetworkValidated ?: "unknown"} clientRequestId=${attempt.clientRequestId} requestId=${attempt.requestId ?: "unavailable"} http=${attempt.httpStatus ?: "unavailable"} contentType=${attempt.contentType ?: "unavailable"} failure=${attempt.failureClass} detail=${attempt.failureDetail ?: "unavailable"} serverInstance=${attempt.serverInstanceId ?: "unavailable"} time=${attempt.trustedTimeResult} serverUtc=${attempt.authenticatedServerTimeUtc ?: "unavailable"} expectedUtc=${attempt.expectedServerTimeUtc ?: "unavailable"} rollbackDeltaMs=${attempt.rollbackDeltaMillis ?: "unavailable"} manifest=${attempt.manifestVersion ?: "unavailable"} items=${attempt.manifestItemCount ?: "unavailable"}")
        }
    } }
    private suspend fun persistDiagnosticError(error: Throwable) {
        val message = sanitizeDiagnosticError(error.message)
        runCatching { db.errorDao().add(ErrorEntity(message = message)); db.errorDao().prune() }
    }
    private fun updateLastManifestAttempt(value: LastManifestAttemptDiagnostic) {
        recordLastManifestAttempt(context, value)
        _diagnostics.value = _diagnostics.value.copy(lastManifestAttempt = loadLastManifestAttempt(context) ?: value)
    }
    fun retryQueue() { ProofSyncScheduler.enqueue(context, "diagnostic-retry") }
    private fun fallback(c: DeviceCredentials) = DeviceManifest(0,c.screenId,BuildConfig.DEFAULT_TIMEZONE,emptyList(),null)
    override fun onCleared() { PlaybackControl.showing.value = false; linkGattRuntime?.close(); linkGattRuntime = null; runCatching { connectivityManager?.unregisterNetworkCallback(networkCallback) }; manifestRefreshJob?.cancel(); authorizationExpiryJob?.cancel(); reconnectJob?.cancel(); location.stop(); super.onCleared() }
    companion object { fun factory(context: Context) = object: ViewModelProvider.Factory { override fun <T:ViewModel> create(type:Class<T>):T = ScreenViewModel(context,DeviceStore(context),ApiProvider(DeviceStore(context)).api,OoroDatabase.get(context),AssetManager(context)) as T } }
}

private fun DeviceFailureKind.requiresRepair() = this in setOf(DeviceFailureKind.AUTH_EXPIRED, DeviceFailureKind.AUTH_INVALID, DeviceFailureKind.AUTH_REVOKED, DeviceFailureKind.DEVICE_NOT_FOUND, DeviceFailureKind.PAIRING_REQUIRED)

internal fun pairingFailureMessage(kind: DeviceFailureKind): String = when (kind) {
    DeviceFailureKind.DNS_ERROR, DeviceFailureKind.CONNECTION_REFUSED, DeviceFailureKind.TIMEOUT, DeviceFailureKind.NETWORK_UNAVAILABLE -> "Waiting for internet access. Keep this screen recovery code and retry when the screen is online."
    DeviceFailureKind.TLS_ERROR -> "Secure connection to OORO failed. Keep this screen recovery code and retry after the network is restored."
    DeviceFailureKind.SERVER_UNAVAILABLE -> "OORO is temporarily unavailable. Keep this screen recovery code and retry shortly."
    DeviceFailureKind.AUTH_INVALID, DeviceFailureKind.AUTH_REVOKED, DeviceFailureKind.PAIRING_REQUIRED -> "This recovery code was rejected. Check the current code in Admin > Screens."
    else -> "Screen pairing did not complete. Keep this screen recovery code and retry."
}
