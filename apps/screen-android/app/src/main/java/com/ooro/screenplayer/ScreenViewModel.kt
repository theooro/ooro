package com.ooro.screenplayer

import android.content.Context
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.ooro.screenplayer.api.*
import com.ooro.screenplayer.data.*
import com.ooro.screenplayer.model.*
import com.ooro.screenplayer.player.AssetManager
import com.ooro.screenplayer.player.ScheduleEngine
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlin.random.Random
import com.ooro.screenplayer.repository.ProofOfPlayRepository
import com.ooro.screenplayer.player.ProofPolicy
import com.ooro.screenplayer.player.PlaybackStateTracker
import com.ooro.screenplayer.sync.CommandProcessor
import com.ooro.screenplayer.sync.ProofSyncScheduler
import com.ooro.screenplayer.sync.recordProofThenSchedule
import android.util.Log
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.SystemClock
import com.ooro.screenplayer.location.LocationReporter
import com.ooro.screenplayer.location.LocationSnapshot
import java.time.Instant

sealed interface ScreenState { data object Preparing : ScreenState; data class Setup(val message: String? = null, val repair: Boolean = false) : ScreenState; data class AuthRecovery(val kind: DeviceFailureKind, val message: String, val reconnecting: Boolean = false, val cachedManifest: DeviceManifest? = null) : ScreenState; data class Player(val manifest: DeviceManifest) : ScreenState; data class Admin(val manifest: DeviceManifest?) : ScreenState }
internal fun shouldEnqueueProofSync(pendingProofCount: Int): Boolean = pendingProofCount > 0

class ScreenViewModel(private val context: Context, private val store: DeviceStore, private val api: DeviceApi, private val db: OoroDatabase, private val assets: AssetManager) : ViewModel() {
    private val _pairedScreenId = MutableStateFlow(store.credentials()?.screenId)
    val pairedScreenId: StateFlow<String?> = _pairedScreenId
    private val _state = MutableStateFlow<ScreenState>(if (store.credentials() == null) ScreenState.Setup() else ScreenState.Preparing)
    val state: StateFlow<ScreenState> = _state
    private val scheduleEligibilityInvalidator = ScheduleEligibilityInvalidator()
    val scheduleEligibilityRevision: StateFlow<Long> = scheduleEligibilityInvalidator.revision
    private val _diagnostic = MutableStateFlow("Not synced yet")
    val diagnostic: StateFlow<String> = _diagnostic
    private val _diagnostics = MutableStateFlow(DiagnosticsState())
    val diagnostics: StateFlow<DiagnosticsState> = _diagnostics
    private val _reconnecting = MutableStateFlow(false)
    val reconnecting: StateFlow<Boolean> = _reconnecting
    private val _pairing = MutableStateFlow(false)
    val pairing: StateFlow<Boolean> = _pairing
    val deviceId get() = store.deviceId
    val isPaired get() = store.credentials() != null
    val screenId get() = store.credentials()?.screenId ?: "—"
    val manifestVersion get() = active?.version?.toString() ?: "—"
    fun refreshLocationPermission() {
        val granted = androidx.core.content.ContextCompat.checkSelfPermission(context, android.Manifest.permission.ACCESS_FINE_LOCATION) == android.content.pm.PackageManager.PERMISSION_GRANTED || androidx.core.content.ContextCompat.checkSelfPermission(context, android.Manifest.permission.ACCESS_COARSE_LOCATION) == android.content.pm.PackageManager.PERMISSION_GRANTED
        if (granted) location.start() else location.stop()
        _location.value = location.current()
        if (_location.value == null && granted) _diagnostic.value = "Location fix unavailable · playback is unaffected"
        else if (!granted) _diagnostic.value = "Location permission unavailable for live screen tracking · playback is unaffected"
    }
    var online = false; private set
    private var active: DeviceManifest? = null
    private val scheduler = ScheduleEngine(); private val proof = ProofOfPlayRepository(db); private val playback = PlaybackStateTracker(); private val session get() = playback.current
    private var playbackPositionMs: Long? = null
    private val location = LocationReporter(context)
    private val _location = MutableStateFlow<LocationSnapshot?>(null)
    val latestLocation: StateFlow<LocationSnapshot?> = _location
    private val _navigation = MutableStateFlow(NavigationState())
    val navigation: StateFlow<NavigationState> = _navigation
    private val _mapTilesRendered = MutableStateFlow(false)
    val mapTilesRendered: StateFlow<Boolean> = _mapTilesRendered
    private val _mapTileError = MutableStateFlow<String?>(null)
    val mapTileError: StateFlow<String?> = _mapTileError
    private val _currentCreative = MutableStateFlow<ManifestItem?>(null)
    val currentCreative: StateFlow<ManifestItem?> = _currentCreative
    private val _playbackOffset = MutableStateFlow(0)
    val playbackOffset: StateFlow<Int> = _playbackOffset
    private val _verifiedAssetIds = MutableStateFlow<Set<String>>(emptySet())
    val verifiedAssetIds: StateFlow<Set<String>> = _verifiedAssetIds
    private var reconnectJob: Job? = null
    private var manifestRefreshJob: Job? = null
    private var periodicManifestCheckJob: Job? = null
    private var technicianSnapshotJob: Job? = null
    private var reconnectAttempt = 0
    private var lastNetworkRecoveryAt = 0L
    @Volatile private var networkRecoveryReady = false
    @Volatile private var validatedInternetAvailable = false
    private val cachedStateReadiness = CachedStateReadiness()
    private val connectivityManager = context.getSystemService(ConnectivityManager::class.java)
    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            updateValidatedNetwork(hasValidatedInternet())
        }

        override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
            updateValidatedNetwork(
                capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
                    capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED),
            )
        }

        override fun onLost(network: Network) {
            updateValidatedNetwork(hasValidatedInternet())
        }
    }
    @Volatile private var repairMode = false
    private val syncMutex = Mutex()
    init {
        runCatching { connectivityManager?.registerDefaultNetworkCallback(networkCallback) }
        location.start()
        viewModelScope.launch {
            // The first heartbeat used to race the Room restore. On an offline boot
            // that could send the screen into fallback before its authorized cache
            // and verified assets had been selected.
            cachedStateReadiness.await()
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
                    val current = session
                    runCatching {
                        api.heartbeat(credentials, if (current != null) PlayerStatus.PLAYING else PlayerStatus.READY,
                            db.manifestDao().active()?.version ?: 0,
                            HeartbeatTelemetry(fix, current?.campaignId, current?.creativeId, current?.assetId,
                                current?.let { "PLAYING" } ?: "IDLE", current?.startedAt,
                                if (current != null) playbackPositionMs else null, current?.expectedDurationMs))
                    }.onSuccess {
                        if (online) {
                            reconnectAttempt = 0
                            reconnectJob?.cancel()
                            reconnectJob = null
                        }
                        viewModelScope.launch {
                            if (shouldEnqueueProofSync(db.proofDao().pendingCount())) ProofSyncScheduler.enqueue(context, "heartbeat-with-pending-proofs")
                        }
                    }.onFailure { error ->
                        if (error is DeviceApiException && error.kind.requiresRepair()) showRecovery(error)
                        else { keepCachedPlayback(); scheduleReconnect() }
                    }
                    runCatching { CommandProcessor(context, api, store).poll() }
                    delay(BuildConfig.SYNC_INTERVAL_SECONDS * 1_000L)
                } else delay(90_000)
            }
        }
        viewModelScope.launch {
            try {
            val restoreStarted = SystemClock.elapsedRealtime()
            Log.i("OoroScreen", "cached manifest restore started elapsedRealtimeMs=$restoreStarted activityResumeDeltaMs=${RuntimeDiagnostics.activityResumeDeltaMs()}")
            val dbReadStarted = SystemClock.elapsedRealtime()
            val stored = db.manifestDao().active()
            Log.i("OoroScreen", "cached manifest database read finished durationMs=${SystemClock.elapsedRealtime() - dbReadStarted} found=${stored != null} activityResumeDeltaMs=${RuntimeDiagnostics.activityResumeDeltaMs()}")
            val pairedScreenId = store.credentials()?.screenId
            val parseStarted = SystemClock.elapsedRealtime()
            val parsed = stored?.let { entity -> runCatching { ManifestCodec.parse(entity.json) }.onFailure { error ->
                Log.e("OoroScreen", "cached manifest rejected; no cached playlist will be selected", error)
            }.getOrNull() }
            Log.i("OoroScreen", "cached manifest parse finished durationMs=${SystemClock.elapsedRealtime() - parseStarted} valid=${parsed != null} activityResumeDeltaMs=${RuntimeDiagnostics.activityResumeDeltaMs()}")
            val identityMatched = parsed?.takeIf { it.screenId == pairedScreenId }
            val selectionNow = Instant.now()
            val primary = identityMatched?.let { it.copy(items = it.primaryPlaybackItems(selectionNow)) }
            val scheduledCandidates = primary?.let { scheduler.eligible(it, selectionNow) }.orEmpty()
            Log.i("OoroScreen", "cached creative selection completed durationMs=${SystemClock.elapsedRealtime() - parseStarted} eligible=${scheduledCandidates.size} activityResumeDeltaMs=${RuntimeDiagnostics.activityResumeDeltaMs()}")
            val assetCheckStarted = SystemClock.elapsedRealtime()
            val selectedCachedItem = scheduledCandidates.firstNotNullOfOrNull { item ->
                assets.cachedVerifiedFile(item)?.let { item }
            }
            var startupVerifiedIds = selectedCachedItem?.let { setOf(it.id) } ?: emptySet()
            if (selectedCachedItem == null && identityMatched != null) {
                // Slow or missing top-priority cache entries must not prevent selecting
                // another eligible, checksum-verified cached item.
                startupVerifiedIds = runCatching {
                    assets.verifiedItemIds(identityMatched.items + listOfNotNull(identityMatched.sponsoredItem))
                }.getOrDefault(emptySet())
            }
            Log.i("OoroScreen", "cached selected asset verification finished durationMs=${SystemClock.elapsedRealtime() - assetCheckStarted} selected=${selectedCachedItem != null} activityResumeDeltaMs=${RuntimeDiagnostics.activityResumeDeltaMs()}")
            _verifiedAssetIds.value = startupVerifiedIds
            val startup = resolveCachedStartup(parsed, pairedScreenId, startupVerifiedIds, scheduler, Instant.now())
            active = startup.manifest
            if (startup.block == CachedStartupBlock.SCREEN_ID_MISMATCH) {
                Log.w("OoroScreen", "cached manifest identity does not match paired screen; cached playlist withheld")
                _diagnostic.value = "Cached manifest belongs to a different screen · refusing playback"
            } else if (startup.block == CachedStartupBlock.MISSING_AUTHORIZATION) {
                _diagnostic.value = "Cached manifest has no server-issued authorization window · refusing offline playback"
            } else if (startup.block == CachedStartupBlock.NO_MANIFEST && pairedScreenId != null) {
                _diagnostic.value = "No cached manifest is available · connect to sync approved content"
            }
            active?.let { cached ->
                if (pairedScreenId != null) {
                    // Render the accepted cached playlist before doing any network
                    // work. A slow health/manifest request must not blank offline ads.
                    _state.value = ScreenState.Player(cached)
                    Log.i("OoroScreen", "cached manifest selected version=${cached.version} layoutVersion=${cached.layoutVersion} activityResumeDeltaMs=${RuntimeDiagnostics.activityResumeDeltaMs()}")
                    if (startup.block == CachedStartupBlock.NONE) {
                        _diagnostic.value = if (manifestIsAuthorizedAt(cached, Instant.now())) {
                            "Verified cached playlist ready · refreshing authorization"
                        } else {
                            "Verified cached playlist ready · refresh lease expired; waiting for network"
                        }
                        scheduleManifestRefresh(cached)
                    } else if (startup.block == CachedStartupBlock.EMPTY_MANIFEST) _diagnostic.value = "No approved ads in cached manifest · reconnect after approved content and verified assets are assigned"
                    else if (startup.block == CachedStartupBlock.NO_ACTIVE_SCHEDULE) _diagnostic.value = "No campaign schedule is active at the device time · cached playback remains subject to schedule boundaries"
                    else if (startup.block == CachedStartupBlock.NO_ELIGIBLE_VERIFIED_ASSET) _diagnostic.value = "No eligible verified cached ad · reconnect to refresh approved content"
                }
            }
            Log.i("OoroScreen", "cached manifest restore completed durationMs=${SystemClock.elapsedRealtime() - restoreStarted} block=${startup.block} activityResumeDeltaMs=${RuntimeDiagnostics.activityResumeDeltaMs()}")
            if (store.credentials() != null) {
                // Verify the rest of the manifest after the selected cached creative
                // can already render. This preserves per-asset checksums while keeping
                // boot independent of a full-playlist hash pass or network refresh.
                viewModelScope.launch {
                    val remainingStarted = SystemClock.elapsedRealtime()
                    val allVerified = identityMatched?.let { manifest ->
                        runCatching { assets.verifiedItemIds(manifest.items + listOfNotNull(manifest.sponsoredItem)) }.getOrDefault(emptySet())
                    }.orEmpty()
                    _verifiedAssetIds.value = allVerified
                    Log.i("OoroScreen", "cached manifest remaining asset verification completed durationMs=${SystemClock.elapsedRealtime() - remainingStarted} verified=${allVerified.size} activityResumeDeltaMs=${RuntimeDiagnostics.activityResumeDeltaMs()}")
                }
            }
            } catch (error: Exception) {
                if (error is kotlinx.coroutines.CancellationException) throw error
                _diagnostic.value = "Cached startup restore failed · reconnect to verify approved content"
                Log.w("OoroScreen", "cached manifest restore failed; network work will continue after restore", error)
            } finally {
                scheduleEligibilityInvalidator.onCachedStateRestored()
                networkRecoveryReady = true
                cachedStateReadiness.markRestored()
            }
            if (store.credentials() != null) sync()
            startPeriodicManifestChecks()
            ManifestRefreshBus.events.collect { sync() }
        }
    }

    private fun hasValidatedInternet(): Boolean {
        val manager = connectivityManager ?: return false
        val network = manager.activeNetwork ?: return false
        val capabilities = manager.getNetworkCapabilities(network) ?: return false
        return capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
            capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
    }

    private fun updateValidatedNetwork(available: Boolean) {
        val becameValidated = available && !validatedInternetAvailable
        validatedInternetAvailable = available
        if (!becameValidated || !networkRecoveryReady ||
            !shouldRefreshAfterNetworkRecovery(SystemClock.elapsedRealtime(), lastNetworkRecoveryAt) ||
            store.credentials() == null
        ) return
        lastNetworkRecoveryAt = SystemClock.elapsedRealtime()
        reconnectJob?.cancel()
        reconnectJob = null
        Log.i("OoroScreen", "validated internet restored; refreshing manifest through normal sync path")
        sync()
    }

    private fun startPeriodicManifestChecks() {
        periodicManifestCheckJob?.cancel()
        periodicManifestCheckJob = viewModelScope.launch {
            while (true) {
                delay(PERIODIC_MANIFEST_CHECK_INTERVAL_MILLIS)
                val paired = store.credentials() != null
                val validated = hasValidatedInternet()
                validatedInternetAvailable = validated
                if (!shouldRunPeriodicManifestCheck(paired, validated)) {
                    Log.i("OoroScreen", "periodic manifest check skipped paired=$paired validatedInternet=$validated")
                    continue
                }
                Log.i("OoroScreen", "periodic manifest check started intervalSeconds=180 validatedInternet=true")
                sync()
            }
        }
    }
    fun pair(rawCode: String) { if (_pairing.value) return; val code = rawCode.trim().uppercase(); if (code.isBlank()) { _state.value = ScreenState.Setup("Enter a pairing code", true); return }; _pairing.value = true; viewModelScope.launch { try { runCatching { api.health(); val result = api.pair(PairRequest(code,deviceId,android.os.Build.MANUFACTURER,android.os.Build.MODEL,android.os.Build.VERSION.RELEASE,BuildConfig.VERSION_NAME)); store.save(result.credentials); _pairedScreenId.value = result.credentials.screenId; repairMode = false; Log.i("OoroScreen", "pairing succeeded displayId=${result.credentials.screenId} tokenPresent=${result.credentials.token.isNotBlank()} paired=true"); sync() }.onFailure { error -> Log.e("OoroScreen", "pairing failed displayId=$deviceId", error); val message = if (error is DeviceApiException) recoveryMessage(error.kind) else "Pairing failed. Check the code and network connection."; _state.value = ScreenState.Setup(message, true) } } finally { _pairing.value = false } } }
    fun reconnect() { if (_reconnecting.value) return; _reconnecting.value = true; val current = (_state.value as? ScreenState.AuthRecovery); if (current != null) _state.value = current.copy(reconnecting = true); viewModelScope.launch { try { sync() } finally { _reconnecting.value = false } } }
    fun beginRepair() { repairMode = true; _state.value = ScreenState.Setup("Enter a new pairing code. This keeps the existing screen identity and history.", true) }
    fun sync() { viewModelScope.launch { syncMutex.withLock { syncInternal() } } }
    fun playerActivityResumed(commandId: String?) {
        viewModelScope.launch { CommandProcessor(context, api, store).confirmPlayerResumed(commandId) }
    }
    fun onSystemClockChanged(action: String? = null) {
        scheduleEligibilityInvalidator.onSystemClockChanged()
        val event = when (action) {
            android.content.Intent.ACTION_TIME_CHANGED -> "time"
            android.content.Intent.ACTION_DATE_CHANGED -> "date"
            android.content.Intent.ACTION_TIMEZONE_CHANGED -> "timezone"
            else -> "resume"
        }
        Log.i("OoroScreen", "schedule eligibility invalidated reason=$event")
    }
    private suspend fun syncInternal() {
        manifestRefreshJob?.cancel()
        manifestRefreshJob = null
        val c = store.credentials() ?: run { Log.w("OoroScreen", "sync skipped tokenPresent=false paired=false"); return }
        Log.w("OoroScreen", "sync started displayId=${c.screenId} tokenPresent=true paired=true")
        if (active == null) _state.value = ScreenState.Preparing

        val health = runCatching { api.health() }
        if (health.isFailure) {
            val error = health.exceptionOrNull()
            online = false
            if (error is DeviceApiException && error.kind.requiresRepair()) showRecovery(error)
            else { keepCachedPlayback(c); scheduleReconnect() }
            scheduleEligibilityInvalidator.onManifestRefreshCompleted()
            return
        }
        // Report liveness before any manifest or asset network work. A slow or
        // unavailable creative must not make a paired display look offline.
        runCatching {
            Log.w("OoroScreen", "heartbeat sending displayId=${c.screenId} tokenPresent=true paired=true")
            api.heartbeat(c, PlayerStatus.DEGRADED, active?.version ?: db.manifestDao().active()?.version ?: 0)
            Log.w("OoroScreen", "heartbeat accepted displayId=${c.screenId} tokenPresent=true paired=true")
            if (shouldEnqueueProofSync(db.proofDao().pendingCount())) ProofSyncScheduler.enqueue(context, "sync-heartbeat-success")
            _diagnostic.value = "Heartbeat accepted · display ${c.screenId}"
        }.onFailure { error ->
            if (error is DeviceApiException && error.kind.requiresRepair()) { showRecovery(error); return@onFailure }
            _diagnostic.value = "Heartbeat failed · connection unavailable"
            Log.w("OoroScreen", "heartbeat failed displayId=${c.screenId} tokenPresent=true paired=true", error)
        }

        val manifestResult = runCatching {
            val incoming = api.manifest(c)
            val receivedAt = Instant.now()
            check(manifestIsAuthorizedAt(incoming, receivedAt)) { "manifest authorization is missing or expired" }
            val currentlyPlayingItems = active?.items.orEmpty().filter { it.id == session?.itemId }
            val required = incoming.items.filter { it.url.isNotBlank() }
            val cachedMainIds = required.mapNotNull { item -> assets.ensure(item)?.let { item.id } }.toSet()
            val sponsorCached = incoming.sponsoredItem?.let { item -> runCatching { assets.ensure(item) }.getOrNull() != null } == true
            val cachedIds = cachedMainIds + if (sponsorCached) setOfNotNull(incoming.sponsoredItem?.id) else emptySet()
            if (!canCommitManifestResponse(incoming, required.size, cachedMainIds.size, Instant.now())) error("manifest is expired or required assets are unavailable")
            db.manifestDao().put(ManifestEntity(version=incoming.version,timezone=incoming.timezone,validUntil=incoming.validUntil?.toString(),json=ManifestCodec.encode(incoming)))
            active=incoming
            _verifiedAssetIds.value = cachedIds
            val retainedItems = incoming.items + listOfNotNull(incoming.sponsoredItem) + currentlyPlayingItems
            assets.cleanup(retainedItems)
            online=true
            reconnectAttempt = 0
            reconnectJob?.cancel(); reconnectJob = null
            scheduleManifestRefresh(incoming)
            Log.w("OoroScreen", "manifest accepted displayId=${c.screenId} version=${incoming.version} items=${incoming.items.size}")
        }.onFailure { error ->
            online=false
            if (error is DeviceApiException && error.kind.requiresRepair()) showRecovery(error) else { keepCachedPlayback(c); scheduleReconnect() }
            Log.w("OoroScreen", "manifest unavailable; using LKG/fallback displayId=${c.screenId}", error)
        }
        scheduleEligibilityInvalidator.onManifestRefreshCompleted()
        if (_state.value !is ScreenState.AuthRecovery) _state.value = ScreenState.Player(active ?: fallback(c))
        runCatching {
            Log.w("OoroScreen", "heartbeat sending displayId=${c.screenId} tokenPresent=true paired=true")
            val current = session
            api.heartbeat(c, if (current != null) PlayerStatus.PLAYING else if (manifestResult.isSuccess) PlayerStatus.READY else PlayerStatus.DEGRADED, active?.version ?: 0, HeartbeatTelemetry(location.current(), current?.campaignId, current?.creativeId, current?.assetId, current?.let { "PLAYING" } ?: "IDLE", current?.startedAt, playbackPositionMs, current?.expectedDurationMs))
            Log.w("OoroScreen", "heartbeat accepted displayId=${c.screenId} tokenPresent=true paired=true")
            _diagnostic.value = if (manifestResult.isSuccess) "Manifest accepted · heartbeat accepted" else "LKG/fallback active · heartbeat accepted"
        }.onFailure { error ->
            if (error is DeviceApiException && error.kind.requiresRepair()) showRecovery(error) else _diagnostic.value = "Heartbeat failed · cached content remains active"
            Log.w("OoroScreen", "heartbeat failed displayId=${c.screenId} tokenPresent=true paired=true", error)
        }
        runCatching { CommandProcessor(context, api, store).poll() }
            .onFailure { error -> Log.w("OoroScreen", "command poll failed displayId=${c.screenId}", error) }
    }
    private fun keepCachedPlayback(credentials: DeviceCredentials? = store.credentials()) {
        _diagnostic.value = cachedPlaybackNetworkFailureMessage(active, credentials?.screenId, _verifiedAssetIds.value, Instant.now(), scheduler)
        if (_state.value !is ScreenState.AuthRecovery && credentials != null) _state.value = ScreenState.Player(active ?: fallback(credentials))
    }
    private fun scheduleManifestRefresh(manifest: DeviceManifest) {
        manifestRefreshJob?.cancel()
        val delayMillis = manifestRefreshDelayMillis(manifest.validUntil, Instant.now()) ?: run {
            Log.w("OoroScreen", "cached manifest has no future refresh window; startup/reconnect sync remains responsible")
            return
        }
        manifestRefreshJob = viewModelScope.launch {
            Log.i("OoroScreen", "manifest refresh scheduled before lease expiry delayMs=$delayMillis")
            if (delayMillis > 0) delay(delayMillis)
            if (store.credentials() != null) {
                Log.i("OoroScreen", "manifest refresh lease deadline reached")
                sync()
            }
        }
    }
    private fun scheduleReconnect() {
        if (reconnectJob?.isActive == true || store.credentials() == null) return
        reconnectJob = viewModelScope.launch {
            reconnectAttempt = (reconnectAttempt + 1).coerceAtMost(8)
            delay(syncRetryDelayMillis(reconnectAttempt, Random.nextLong(0, 1_000)))
            if (store.credentials() != null) sync()
        }
    }
    private fun showRecovery(error: DeviceApiException) { _diagnostic.value = recoveryMessage(error.kind); _state.value = ScreenState.AuthRecovery(error.kind, recoveryMessage(error.kind), cachedManifest = active) }
    private fun recoveryMessage(kind: DeviceFailureKind): String = when (kind) {
        DeviceFailureKind.DNS_ERROR, DeviceFailureKind.CONNECTION_REFUSED, DeviceFailureKind.TIMEOUT, DeviceFailureKind.TLS_ERROR, DeviceFailureKind.NETWORK_UNAVAILABLE -> "Unable to reach OORO. Check the network connection and try again."
        DeviceFailureKind.AUTH_EXPIRED -> "Device session expired. Reconnect to request a fresh session."
        DeviceFailureKind.AUTH_INVALID, DeviceFailureKind.AUTH_REVOKED -> "Device authentication needs to be repaired."
        DeviceFailureKind.DEVICE_NOT_FOUND -> "This device is no longer registered with OORO."
        DeviceFailureKind.PAIRING_REQUIRED -> "This device needs to be paired again."
        DeviceFailureKind.SERVER_UNAVAILABLE -> "OORO is temporarily unavailable. Please try again."
        DeviceFailureKind.REQUEST_FAILED -> "We couldn't connect this screen to OORO. Please try again."
    }

    fun currentItem(manifest: DeviceManifest, offset: Int = _playbackOffset.value, verifiedIds: Set<String> = _verifiedAssetIds.value): ManifestItem? {
        val now = Instant.now()
        if (store.credentials()?.screenId != manifest.screenId || !cachedManifestHasServerLease(manifest)) return null
        val primary = manifest.copy(items = manifest.primaryPlaybackItems(now))
        val current = primary.items.find { it.id == session?.itemId && it.id in verifiedIds && it.isActive(now, java.time.ZoneId.of(manifest.timezone)) }
        val emergency = primary.items.any { it.priority >= 1000 && it.isActive(now, java.time.ZoneId.of(manifest.timezone)) }
        return current?.takeIf { !emergency || it.priority >= 1000 }
            ?: nextVerifiedManifestItem(primary, scheduler, now, offset, verifiedIds)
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
    fun creativeStarted(item: ManifestItem, playbackLane: String = "PRIMARY") { if (!playback.start(PlaybackSession(java.util.UUID.randomUUID().toString(), item.id, item.campaignId, item.creativeId, item.assetId, Instant.now(), item.durationSeconds * 1000L, playbackLane))) return; if (playbackLane == "PRIMARY") { scheduler.recordStarted(item); _currentCreative.value = item; playbackPositionMs = 0; reportPlayback(item, "PLAYING") } }
    fun creativePosition(item: ManifestItem, positionMs: Long, playbackLane: String = "PRIMARY") { if (playback.current?.let { it.itemId == item.id && it.slotId == playbackLane } == true) playbackPositionMs = positionMs.coerceAtLeast(0) }
    fun creativeFinished(item: ManifestItem, actualMs: Long, success: Boolean, reason: String? = null, playbackLane: String = "PRIMARY") { val s = playback.finish(item.id, playbackLane) ?: return; val accepted = success && (item.type != CreativeType.VIDEO || ProofPolicy().videoSuccess(s.expectedDurationMs, actualMs)); if (playbackLane == "PRIMARY") { reportPlayback(item, if (accepted) "IDLE" else "FAILED", actualMs); playbackPositionMs = null; if (_currentCreative.value?.id == item.id) _currentCreative.value = null; _playbackOffset.value = _playbackOffset.value + 1 }; viewModelScope.launch { recordProofThenSchedule({ proof.record(proofForPlayback(s, store.credentials()?.screenId ?: "", deviceId, Instant.now(), actualMs, accepted, reason ?: if (!accepted) "PLAYBACK_BELOW_COMPLETION_POLICY" else null, BuildConfig.VERSION_NAME)) }) { ProofSyncScheduler.enqueue(context, "playback-proof-recorded") } } }
    fun sponsoredDisplayCompleted(item: ManifestItem, displayedMs: Long) {
        val credentials = store.credentials() ?: return
        if (displayedMs < 1_000L || item.type != CreativeType.IMAGE) return
        viewModelScope.launch {
            val endedAt = Instant.now()
            recordProofThenSchedule({ proof.record(ProofOfPlay(screenId = credentials.screenId, deviceId = deviceId, campaignId = item.campaignId, creativeId = item.creativeId, scheduleItemId = item.id, startedAt = endedAt.minusMillis(displayedMs), endedAt = endedAt, expectedDurationMs = item.durationSeconds * 1_000L, actualPlayedMs = displayedMs, success = true, appVersion = BuildConfig.VERSION_NAME, assetId = item.assetId, slot = "SPONSORED")) }) { ProofSyncScheduler.enqueue(context, "sponsored-proof-recorded") }
        }
    }
    fun setNavigationState(state: NavigationState) { _navigation.value = state.copy(currentLatitude = _location.value?.latitude, currentLongitude = _location.value?.longitude) }
    fun reportMapHealth(rendered: Boolean, error: String? = null) { _mapTilesRendered.value = rendered; _mapTileError.value = error }
    private fun reportPlayback(item: ManifestItem, state: String, positionMs: Long? = null) { viewModelScope.launch { store.credentials()?.let { credentials -> runCatching { api.heartbeat(credentials, if (state == "PLAYING") PlayerStatus.PLAYING else if (state == "FAILED") PlayerStatus.ERROR else PlayerStatus.READY, db.manifestDao().active()?.version ?: 0, HeartbeatTelemetry(location.current(), item.campaignId, item.creativeId, item.assetId, state, session?.startedAt, positionMs, item.durationSeconds * 1000L)) } } } }
    suspend fun localFile(item: ManifestItem): String? =
        (assets.cachedVerifiedFile(item) ?: assets.ensure(item))?.absolutePath
    fun showAdmin() {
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
            _diagnostics.value = _diagnostics.value.copy(
                verifiedAssets = counts.first,
                missingAssets = counts.second,
                proofQueued = queued,
            )
        }
    }
    fun closeAdmin() {
        val credentials = store.credentials()
        _state.value = when {
            active != null -> ScreenState.Player(active!!)
            credentials != null -> ScreenState.Player(fallback(credentials))
            else -> ScreenState.Setup()
        }
    }
    fun unpair() { repairMode = false; viewModelScope.launch { store.credentials()?.let { runCatching { api.unpair(it) } }; store.clear(); _pairedScreenId.value = null; active=null; _state.value=ScreenState.Setup("Screen unpaired") } }
    fun runDiagnostics() { viewModelScope.launch {
        _diagnostics.value = _diagnostics.value.copy(running = true, message = "Running network and device checks…")
        val probe = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { probeApi(BuildConfig.API_BASE_URL) }
        val probedAt = System.currentTimeMillis()
        val serverDate = probe.serverDateEpochMillis?.let(Instant::ofEpochMilli)
        var result = _diagnostics.value.copy(
            running = false,
            probe = probe,
            message = null,
            serverDateAtLastProbe = probe.serverDateEpochMillis,
            deviceClockSkewMillis = probe.serverDateEpochMillis?.minus(probedAt),
        )
        result = if (probe.connected) result.copy(apiLastSuccessAt = System.currentTimeMillis(), apiLastError = null) else result.copy(apiLastError = probe.error ?: "Could not connect to host")
        val credentials = store.credentials()
        result = result.copy(heartbeatLastAttemptAt = System.currentTimeMillis())
        if (credentials != null && probe.connected) {
            runCatching { api.heartbeat(credentials, PlayerStatus.DEGRADED, active?.version ?: db.manifestDao().active()?.version ?: 0, HeartbeatTelemetry(location.current())) }
                .onSuccess { result = result.copy(heartbeatLastSuccessAt = System.currentTimeMillis(), heartbeatStatus = probe.httpStatus, heartbeatError = null) }
                .onFailure { error -> result = result.copy(heartbeatStatus = Regex("HTTP\\s+(\\d{3})").find(error.message.orEmpty())?.groupValues?.getOrNull(1)?.toIntOrNull(), heartbeatError = sanitizeDiagnosticError(error.message)) }
        } else if (credentials == null) result = result.copy(heartbeatError = "Device is not paired")
        val stored = db.manifestDao().active()
        val manifest = active ?: stored?.let { runCatching { ManifestCodec.parse(it.json) }.getOrNull() }
        val counts = manifest?.let { assets.verify(it.items) } ?: (0 to 0)
        val queued = db.proofDao().pendingCount()
        val cachedDiagnosis = diagnoseCachedPlayback(
            manifest = manifest,
            pairedScreenId = credentials?.screenId,
            verifiedItemIds = _verifiedAssetIds.value,
            now = Instant.ofEpochMilli(probedAt),
            serverDate = serverDate,
            acceptedAtMillis = stored?.acceptedAt?.takeIf { it > 0L },
        )
        _diagnostics.value = result.copy(
            manifestLastSyncAt = stored?.acceptedAt?.takeIf { it > 0L },
            manifestLastAttemptAt = result.manifestLastAttemptAt,
            manifestError = if (manifest == null) "No cached manifest" else null,
            manifestValidUntil = manifest?.validUntil?.toString(),
            cachedPlaybackDiagnosis = cachedDiagnosis,
            verifiedAssets = counts.first,
            missingAssets = counts.second,
            proofQueued = queued,
            lastDiagnosis = diagnose(probe, credentials != null, result.heartbeatStatus, result.heartbeatError, manifest, counts.second, queued)
                .takeUnless { it == "No blocking issue detected" }
                ?: cachedPlaybackDiagnosisMessage(cachedDiagnosis),
        )
    } }
    private fun diagnose(probe: ApiProbe, paired: Boolean, heartbeatStatus: Int?, heartbeatError: String?, manifest: DeviceManifest?, missingAssets: Int, queued: Int): String = when {
        !probe.connected && probe.failureKind == "DNS_ERROR" -> "DNS_ERROR · API host could not be resolved"
        !probe.connected && probe.failureKind == "CONNECTION_REFUSED" -> "CONNECTION_REFUSED · API is not reachable on port 8080"
        !probe.connected && probe.failureKind == "TIMEOUT" -> "TIMEOUT · API did not respond"
        !probe.connected && probe.failureKind == "TLS_ERROR" -> "TLS_ERROR · secure connection failed"
        !probe.connected && BuildConfig.API_BASE_URL.startsWith("http://") -> "Development server IP may have changed or port 8080 is unreachable"
        !probe.connected -> "OORO server cannot be reached"
        paired && heartbeatStatus == 401 -> "Device authentication expired or invalid"
        paired && heartbeatStatus != null && heartbeatStatus >= 500 -> "OORO server error"
        location.current() == null -> "Waiting for GPS signal"
        manifest != null && missingAssets > 0 -> "Creative download failed"
        queued > 0 && !probe.connected -> "Proofs waiting for connection"
        else -> "No blocking issue detected"
    }
    fun diagnosticReport(): String { val d = _diagnostics.value; val n = networkInfo(context); val l = locationDiagnostics(context); val c = store.credentials(); return buildString {
        appendLine("OORO DIAGNOSTIC"); appendLine("Screen identity ${if (c != null) "PAIRED · redacted" else "UNPAIRED"}"); appendLine("Device identity redacted"); appendLine("App version     ${BuildConfig.VERSION_NAME}"); appendLine("Android         ${android.os.Build.VERSION.RELEASE}"); appendLine("Device model    ${android.os.Build.MANUFACTURER} ${android.os.Build.MODEL}"); appendLine("API host        ${BuildConfig.API_BASE_URL}"); appendLine("Environment     ${backendEnvironment()}"); appendLine("Mock backend    ${if (BuildConfig.USE_MOCK_BACKEND) "ON" else "OFF"}"); appendLine("Network         ${n.type}"); appendLine("Device IP       ${if (n.ip != null) "redacted" else "unavailable"}"); appendLine("API             ${if (d.probe?.connected == true) "CONNECTED" else "UNREACHABLE"}"); appendLine("Pairing         ${if (c != null) "PAIRED" else "UNPAIRED"}"); appendLine("GPS             ${if (l.permission && (l.gps || l.network)) "AVAILABLE" else "UNAVAILABLE"}"); appendLine("Manifest        ${if (d.manifestLastSyncAt != null) "CACHED" else "UNKNOWN"}"); appendLine("Last accepted   ${d.manifestLastSyncAt?.let(Instant::ofEpochMilli) ?: "UNKNOWN"} (device clock)"); appendLine("Lease until     ${d.manifestValidUntil ?: "UNKNOWN"}"); appendLine("API date        ${d.serverDateAtLastProbe?.let(Instant::ofEpochMilli) ?: "UNKNOWN"}"); appendLine("Clock skew ms   ${d.deviceClockSkewMillis ?: "UNKNOWN"}"); d.cachedPlaybackDiagnosis?.let { appendLine("Manifest state ${it.manifest}"); appendLine("Refresh lease   ${it.refreshLease}"); appendLine("Schedule state  ${it.schedule}"); appendLine("Schedule active at device ${it.deviceScheduleActiveCount}"); appendLine("Schedule active at API ${it.trustedScheduleActiveCount ?: "UNKNOWN"}"); appendLine("Asset state     ${it.assets}"); appendLine("Refresh state   ${it.refresh}"); appendLine("Clock state     ${it.clock}") }; appendLine("Assets          ${d.verifiedAssets} verified, ${d.missingAssets} missing"); appendLine("Proof queue     ${d.proofQueued} waiting"); appendLine("Primary issue   ${d.lastDiagnosis ?: "Not run"}")
    } }
    fun retryQueue() { ProofSyncScheduler.enqueue(context, "diagnostic-retry") }
    private fun fallback(c: DeviceCredentials) = DeviceManifest(0,c.screenId,BuildConfig.DEFAULT_TIMEZONE,emptyList(),null)
    override fun onCleared() { runCatching { connectivityManager?.unregisterNetworkCallback(networkCallback) }; manifestRefreshJob?.cancel(); periodicManifestCheckJob?.cancel(); reconnectJob?.cancel(); location.stop(); super.onCleared() }
    companion object { fun factory(context: Context) = object: ViewModelProvider.Factory { override fun <T:ViewModel> create(type:Class<T>):T = ScreenViewModel(context,DeviceStore(context),ApiProvider(DeviceStore(context)).api,OoroDatabase.get(context),AssetManager(context)) as T } }
}

private fun DeviceFailureKind.requiresRepair() = this in setOf(DeviceFailureKind.AUTH_EXPIRED, DeviceFailureKind.AUTH_INVALID, DeviceFailureKind.AUTH_REVOKED, DeviceFailureKind.DEVICE_NOT_FOUND, DeviceFailureKind.PAIRING_REQUIRED)
