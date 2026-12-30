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
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlin.random.Random
import com.ooro.screenplayer.repository.ProofOfPlayRepository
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
import com.ooro.screenplayer.location.LocationReporter
import com.ooro.screenplayer.location.LocationSnapshot
import com.ooro.screenplayer.trustedtime.AndroidTrustedTimeEnvironment
import com.ooro.screenplayer.trustedtime.TrustedTimeAnchor
import com.ooro.screenplayer.trustedtime.TrustedTimeEnvironment
import com.ooro.screenplayer.trustedtime.TrustedTimePolicy
import com.ooro.screenplayer.trustedtime.TrustedTimeResult
import com.ooro.screenplayer.trustedtime.TrustedTimeUnknownReason
import com.ooro.screenplayer.trustedtime.MAX_TRUSTED_TIME_ANCHOR_AGE_MILLIS
import com.ooro.screenplayer.trustedtime.toAnchor
import com.ooro.screenplayer.trustedtime.toEntity
import java.time.Instant

sealed interface ScreenState { data object Preparing : ScreenState; data class Setup(val message: String? = null, val repair: Boolean = false) : ScreenState; data class AuthRecovery(val kind: DeviceFailureKind, val message: String, val reconnecting: Boolean = false, val cachedManifest: DeviceManifest? = null) : ScreenState; data class Player(val manifest: DeviceManifest) : ScreenState; data class Admin(val manifest: DeviceManifest?) : ScreenState }
internal fun shouldEnqueueProofSync(pendingProofCount: Int): Boolean = pendingProofCount > 0

class ScreenViewModel(
    private val context: Context,
    private val store: DeviceStore,
    private val api: DeviceApi,
    private val db: OoroDatabase,
    private val assets: AssetManager,
    private val timeEnvironment: TrustedTimeEnvironment = AndroidTrustedTimeEnvironment(context),
) : ViewModel() {
    private val _pairedScreenId = MutableStateFlow(store.credentials()?.screenId)
    val pairedScreenId: StateFlow<String?> = _pairedScreenId
    private val _state = MutableStateFlow<ScreenState>(if (store.credentials() == null) ScreenState.Setup() else ScreenState.Preparing)
    val state: StateFlow<ScreenState> = _state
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
    private val _cachedPlaybackAllowed = MutableStateFlow(false)
    /** True while the last committed manifest is being used as the offline fallback. */
    val cachedPlaybackAllowed: StateFlow<Boolean> = _cachedPlaybackAllowed
    private val _playbackOffset = MutableStateFlow(0)
    val playbackOffset: StateFlow<Int> = _playbackOffset
    private val _trustedTime = MutableStateFlow<TrustedTimeResult>(TrustedTimeResult.Unknown(TrustedTimeUnknownReason.NO_ANCHOR))
    val trustedTime: StateFlow<TrustedTimeResult> = _trustedTime.asStateFlow()
    private val _scheduleClock = MutableStateFlow(Instant.EPOCH)
    val scheduleClock: StateFlow<Instant> = _scheduleClock.asStateFlow()
    private var lastTrustedClockElapsedMillis: Long = 0L
    private val _verifiedAssetIds = MutableStateFlow<Set<String>>(emptySet())
    val verifiedAssetIds: StateFlow<Set<String>> = _verifiedAssetIds
    private var reconnectJob: Job? = null
    private var manifestRefreshJob: Job? = null
    private var technicianSnapshotJob: Job? = null
    private var reconnectAttempt = 0
    private var lastNetworkRecoveryAt = 0L
    @Volatile private var networkRecoveryReady = false
    private val connectivityManager = context.getSystemService(ConnectivityManager::class.java)
    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onLost(network: Network) {
            if (store.credentials() != null && active != null) _cachedPlaybackAllowed.value = true
        }
        override fun onAvailable(network: Network) {
            val now = SystemClock.elapsedRealtime()
            if (!networkRecoveryReady || !shouldRefreshAfterNetworkRecovery(now, lastNetworkRecoveryAt) || store.credentials() == null) return
            lastNetworkRecoveryAt = now
            reconnectJob?.cancel()
            reconnectJob = null
            sync()
        }
    }
    @Volatile private var repairMode = false
    private val syncMutex = Mutex()
    // The first network heartbeat can fail immediately after a reboot. Do not
    // let that failure publish an empty fallback playlist before Room and the
    // verified asset cache have been restored.
    private val cachedStartupReady = CompletableDeferred<Unit>()
    init {
        runCatching { connectivityManager?.registerDefaultNetworkCallback(networkCallback) }
        location.start()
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
                    val current = session
                    runCatching {
                        api.heartbeat(credentials, if (current != null) PlayerStatus.PLAYING else PlayerStatus.READY,
                            db.manifestDao().active()?.version ?: 0,
                            withDeviceHealth(HeartbeatTelemetry(fix, current?.campaignId, current?.creativeId, current?.assetId,
                                current?.let { "PLAYING" } ?: "IDLE", current?.startedAt,
                                if (current != null) playbackPositionMs else null, current?.expectedDurationMs)))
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
                        persistDiagnosticError(error)
                        if (error is DeviceApiException && error.kind.requiresRepair()) showRecovery(error)
                        else { keepCachedPlayback(); scheduleReconnect() }
                    }
                    runCatching { CommandProcessor(context, api, store).poll() }
                    delay(BuildConfig.SYNC_INTERVAL_SECONDS * 1_000L)
                } else delay(90_000)
            }
        }
        // Keep playback local and uninterrupted. Check the server for a newer
        // approved manifest every three minutes only while Android reports
        // validated internet; connectivity recovery still triggers an immediate sync.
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
        // Network time can correct the device clock after a cold start. Re-evaluate
        // even when startup found no eligible campaign, then keep checking at bounded
        // intervals so schedule eligibility cannot remain stale.
        viewModelScope.launch {
            cachedStartupReady.await()
            while (true) {
                val timeResult = refreshTrustedTime("timer")
                val now = (timeResult as? TrustedTimeResult.Known)?.instant
                val manifest = active
                val delayMillis = scheduleReevaluationDelayMillis(
                    manifest?.copy(items = manifest.items + listOfNotNull(manifest.sponsoredItem)),
                    now ?: Instant.EPOCH,
                )
                val ageLeft = (timeResult as? TrustedTimeResult.Known)?.let { (MAX_TRUSTED_TIME_ANCHOR_AGE_MILLIS - it.ageMillis).coerceAtLeast(1L) }
                delay(if (ageLeft == null) 60_000L else minOf(delayMillis, ageLeft))
            }
        }
        viewModelScope.launch {
            try {
                val stored = db.manifestDao().active()
                val pairedScreenId = store.credentials()?.screenId
                val parsed = stored?.let { entity -> runCatching { ManifestCodec.parse(entity.json) }.onFailure { error ->
                    Log.e("OoroScreen", "cached manifest rejected; no cached playlist will be selected", error)
                }.getOrNull() }
                val identityMatched = parsed?.takeIf { it.screenId == pairedScreenId }
                val trustedNow = (refreshTrustedTime("cached_restore") as? TrustedTimeResult.Known)?.instant
                _verifiedAssetIds.value = identityMatched?.let { manifest ->
                    runCatching { assets.verifiedItemIds(manifest.items + listOfNotNull(manifest.sponsoredItem)) }.getOrDefault(emptySet())
                } ?: emptySet()
                val startup = resolveCachedStartup(parsed, pairedScreenId, _verifiedAssetIds.value, scheduler, trustedNow, allowExpiredForOfflinePlayback = true)
                active = startup.manifest
                _cachedPlaybackAllowed.value = startup.manifest != null && startup.manifest.screenId == pairedScreenId
                _diagnostics.value = _diagnostics.value.copy(manifestLastSyncAt = lastManifestSyncAt(context))
                Log.i("OoroScreen", "offline startup resolved paired=${pairedScreenId != null} manifestPresent=${parsed != null} manifestVersion=${parsed?.version ?: -1} itemCount=${parsed?.items?.size ?: 0} verifiedAssetCount=${_verifiedAssetIds.value.size} result=${startup.block}")
                if (startup.block == CachedStartupBlock.SCREEN_ID_MISMATCH) {
                    Log.w("OoroScreen", "cached manifest identity does not match paired screen; cached playlist withheld")
                }
                active?.let { cached ->
                    if (pairedScreenId != null) {
                        _state.value = ScreenState.Player(cached)
                        if (startup.block == CachedStartupBlock.NONE) {
                            _diagnostic.value = if (trustedNow != null && manifestIsAuthorizedAt(cached, trustedNow)) "Verified cached playlist ready · refreshing manifest"
                                else "Playing verified offline cache · refreshing manifest when connected"
                            scheduleManifestRefresh(cached)
                        } else if (startup.block == CachedStartupBlock.AUTHORIZATION_EXPIRED) _diagnostic.value = "Cached ad authorization expired · reconnect to refresh approved content"
                        else if (startup.block == CachedStartupBlock.NO_ELIGIBLE_VERIFIED_ASSET) _diagnostic.value = "No eligible verified cached ad · reconnect to refresh approved content"
                        else if (startup.block == CachedStartupBlock.TRUSTED_TIME_UNKNOWN) _diagnostic.value = trustedTimeDiagnostic(_trustedTime.value)
                    }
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
            if (store.credentials() != null) sync()
            ManifestRefreshBus.events.collect { sync() }
        }
    }
    fun pair(rawCode: String) { if (_pairing.value) return; val code = rawCode.trim().uppercase(); if (code.isBlank()) { _state.value = ScreenState.Setup("Enter a pairing code", true); return }; _pairing.value = true; viewModelScope.launch { try { runCatching { api.health(); val result = api.pair(PairRequest(code,deviceId,android.os.Build.MANUFACTURER,android.os.Build.MODEL,android.os.Build.VERSION.RELEASE,BuildConfig.VERSION_NAME)); store.save(result.credentials); _pairedScreenId.value = result.credentials.screenId; repairMode = false; Log.i("OoroScreen", "pairing succeeded displayId=${result.credentials.screenId} tokenPresent=${result.credentials.token.isNotBlank()} paired=true"); sync() }.onFailure { error -> Log.e("OoroScreen", "pairing failed displayId=$deviceId", error); val message = if (error is DeviceApiException) recoveryMessage(error.kind) else "Pairing failed. Check the code and network connection."; _state.value = ScreenState.Setup(message, true) } } finally { _pairing.value = false } } }
    fun reconnect() { if (_reconnecting.value) return; _reconnecting.value = true; val current = (_state.value as? ScreenState.AuthRecovery); if (current != null) _state.value = current.copy(reconnecting = true); viewModelScope.launch { try { sync() } finally { _reconnecting.value = false } } }
    fun beginRepair() { repairMode = true; _state.value = ScreenState.Setup("Enter a new pairing code. This keeps the existing screen identity and history.", true) }
    fun onActivityResumed(commandId: String?) {
        refreshScheduleEligibility("activity_resumed")
        if (commandId.isNullOrBlank()) return
        viewModelScope.launch { runCatching { CommandProcessor(context, api, store).confirmRestartResumed(commandId) } }
    }
    fun onDeviceClockChanged(action: String?) {
        val source = when (action) {
            android.content.Intent.ACTION_TIME_CHANGED -> "time_changed"
            android.content.Intent.ACTION_TIMEZONE_CHANGED -> "timezone_changed"
            android.content.Intent.ACTION_DATE_CHANGED -> "date_changed"
            else -> "system_clock_event"
        }
        refreshScheduleEligibility(source)
    }
    private fun refreshScheduleEligibility(source: String) {
        viewModelScope.launch {
            val result = refreshTrustedTime(source)
            when (result) {
                is TrustedTimeResult.Known -> Log.i("OoroScreen", "schedule eligibility reevaluated source=$source trustedEpochMs=${result.instant.toEpochMilli()} anchorAgeMs=${result.ageMillis}")
                is TrustedTimeResult.Unknown -> Log.w("OoroScreen", "schedule eligibility unavailable source=$source reason=${result.reason}")
            }
        }
    }

    private suspend fun refreshTrustedTime(source: String): TrustedTimeResult {
        val credentials = store.credentials()
        val persisted = runCatching { db.trustedTimeDao().active()?.toAnchor() }.getOrElse {
            Log.w("OoroScreen", "trusted time anchor read failed source=$source")
            null
        }
        val elapsedNow = timeEnvironment.elapsedRealtimeMillis()
        val result = if (credentials == null) TrustedTimeResult.Unknown(TrustedTimeUnknownReason.DEVICE_IDENTITY_MISMATCH)
        else TrustedTimePolicy.resolve(
            persisted,
            elapsedNow,
            timeEnvironment.bootIdentity(),
            credentials.deviceId,
            credentials.screenId,
        )
        _trustedTime.value = result
        if (result is TrustedTimeResult.Known) {
            _scheduleClock.value = result.instant
            lastTrustedClockElapsedMillis = elapsedNow
        } else {
            _scheduleClock.value = Instant.EPOCH
            _diagnostic.value = trustedTimeDiagnostic(result)
        }
        return result
    }

    private fun trustedTimeDiagnostic(result: TrustedTimeResult): String = when ((result as? TrustedTimeResult.Unknown)?.reason) {
        TrustedTimeUnknownReason.NO_ANCHOR -> "Trusted time unavailable · connect to OORO to establish a secure time anchor"
        TrustedTimeUnknownReason.BOOT_CHANGED, TrustedTimeUnknownReason.MONOTONIC_CLOCK_RESET -> "Trusted time anchor invalid after reboot · reconnect to establish secure time"
        TrustedTimeUnknownReason.ANCHOR_TOO_OLD -> "Trusted time anchor expired · reconnect to establish secure time"
        TrustedTimeUnknownReason.DEVICE_IDENTITY_MISMATCH -> "Trusted time anchor belongs to a different paired screen · reconnect to verify identity"
        TrustedTimeUnknownReason.SERVER_TIME_ROLLBACK -> "Server time moved backwards · schedule evaluation paused for technician review"
        TrustedTimeUnknownReason.SERVER_TIME_UNAVAILABLE -> "Trusted server time unavailable · schedule evaluation paused"
        TrustedTimeUnknownReason.INTEGRITY_CHECK_FAILED, TrustedTimeUnknownReason.MALFORMED_ANCHOR -> "Trusted time anchor failed integrity validation · reconnect to establish secure time"
        null -> "Trusted time unavailable · reconnect to OORO"
    }
    fun sync() { viewModelScope.launch { cachedStartupReady.await(); syncMutex.withLock { syncInternal() } } }
    private fun hasValidatedInternet(): Boolean = runCatching {
        val network = connectivityManager?.activeNetwork ?: return false
        connectivityManager.getNetworkCapabilities(network)
            ?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) == true
    }.getOrDefault(false)
    private suspend fun syncInternal() {
        manifestRefreshJob?.cancel()
        manifestRefreshJob = null
        val c = store.credentials() ?: run { Log.w("OoroScreen", "sync skipped tokenPresent=false paired=false"); return }
        Log.w("OoroScreen", "sync started displayId=${c.screenId} tokenPresent=true paired=true")
        if (active == null) _state.value = ScreenState.Preparing

        val health = runCatching { api.health() }
        if (health.isFailure) {
            val error = health.exceptionOrNull()
            if (error != null) persistDiagnosticError(error)
            online = false
            if (error is DeviceApiException && error.kind.requiresRepair()) showRecovery(error)
            else { keepCachedPlayback(c); scheduleReconnect() }
            return
        }
        // Report liveness before any manifest or asset network work. A slow or
        // unavailable creative must not make a paired display look offline.
        runCatching {
            Log.w("OoroScreen", "heartbeat sending displayId=${c.screenId} tokenPresent=true paired=true")
            api.heartbeat(c, PlayerStatus.DEGRADED, active?.version ?: db.manifestDao().active()?.version ?: 0, withDeviceHealth(HeartbeatTelemetry()))
            Log.w("OoroScreen", "heartbeat accepted displayId=${c.screenId} tokenPresent=true paired=true")
            if (shouldEnqueueProofSync(db.proofDao().pendingCount())) ProofSyncScheduler.enqueue(context, "sync-heartbeat-success")
            _diagnostic.value = "Heartbeat accepted · display ${c.screenId}"
        }.onFailure { error ->
            if (error is DeviceApiException && error.kind.requiresRepair()) { showRecovery(error); return@onFailure }
            _diagnostic.value = "Heartbeat failed · connection unavailable"
            Log.w("OoroScreen", "heartbeat failed displayId=${c.screenId} tokenPresent=true paired=true", error)
        }

        val manifestResult = runCatching {
            val syncResponse = api.manifestSync(c)
            val incoming = syncResponse.manifest
            val receivedAt = requireNotNull(syncResponse.serverUtc) { "authenticated manifest response did not include trusted server time" }
            val elapsedAtResponse = requireNotNull(syncResponse.receivedElapsedRealtimeMillis) { "manifest response did not include monotonic receipt time" }
            val bootIdentity = requireNotNull(timeEnvironment.bootIdentity()) { "platform boot identity unavailable; trusted time cannot be established" }
            check(incoming.screenId == c.screenId) { "manifest screen identity does not match the paired device" }
            check(manifestIsAuthorizedAt(incoming, receivedAt)) { "manifest authorization is missing or expired" }
            val currentlyPlayingItems = active?.items.orEmpty().filter { it.id == session?.itemId }
            val required = incoming.items.filter { it.url.isNotBlank() }
            val cachedMainIds = required.mapNotNull { item -> assets.ensure(item)?.let { item.id } }.toSet()
            val sponsorCached = incoming.sponsoredItem?.let { item -> runCatching { assets.ensure(item) }.getOrNull() != null } == true
            val cachedIds = cachedMainIds + if (sponsorCached) setOfNotNull(incoming.sponsoredItem?.id) else emptySet()
            val elapsedNow = timeEnvironment.elapsedRealtimeMillis()
            check(elapsedNow >= elapsedAtResponse) { "monotonic clock reset during manifest sync" }
            val trustedAtCommit = receivedAt.plusMillis(elapsedNow - elapsedAtResponse)
            if (!canCommitManifestResponse(incoming, required.size, cachedMainIds.size, trustedAtCommit)) error("manifest is expired or required assets are unavailable")
            val previousAnchor = runCatching { db.trustedTimeDao().active()?.toAnchor() }.getOrNull()
            val previousTrustedNow = (TrustedTimePolicy.resolve(
                previousAnchor,
                elapsedAtResponse,
                bootIdentity,
                c.deviceId,
                c.screenId,
            ) as? TrustedTimeResult.Known)?.instant
            val anchor = TrustedTimePolicy.createAnchor(
                receivedAt, elapsedAtResponse, bootIdentity, c.deviceId, c.screenId, previousAnchor, previousTrustedNow,
            ).getOrElse { throw it }
            db.commitAcceptedManifest(
                ManifestEntity(version=incoming.version,timezone=incoming.timezone,validUntil=incoming.validUntil?.toString(),json=ManifestCodec.encode(incoming)),
                anchor.toEntity(),
            )
            refreshTrustedTime("manifest_sync")
            recordManifestSync(context)
            active=incoming
            _cachedPlaybackAllowed.value = false
            _verifiedAssetIds.value = cachedIds
            val retainedItems = incoming.items + listOfNotNull(incoming.sponsoredItem) + currentlyPlayingItems
            assets.cleanup(
                retainedAssetIds(cachedIds, session?.itemId),
                retainedItems.mapNotNull { it.checksum?.takeIf { checksum -> checksum.matches(Regex("[0-9a-fA-F]{64}")) } }.toSet(),
            )
            online=true
            reconnectAttempt = 0
            reconnectJob?.cancel(); reconnectJob = null
            scheduleManifestRefresh(incoming)
            Log.w("OoroScreen", "manifest accepted displayId=${c.screenId} version=${incoming.version} items=${incoming.items.size}")
        }.onFailure { error ->
            persistDiagnosticError(error)
            online=false
            if (error is DeviceApiException && error.kind.requiresRepair()) showRecovery(error) else { keepCachedPlayback(c); scheduleReconnect() }
            Log.w("OoroScreen", "manifest unavailable; using LKG/fallback displayId=${c.screenId}", error)
        }
        if (_state.value !is ScreenState.AuthRecovery) _state.value = ScreenState.Player(active ?: fallback(c))
        runCatching {
            Log.w("OoroScreen", "heartbeat sending displayId=${c.screenId} tokenPresent=true paired=true")
            val current = session
            api.heartbeat(c, if (current != null) PlayerStatus.PLAYING else if (manifestResult.isSuccess) PlayerStatus.READY else PlayerStatus.DEGRADED, active?.version ?: 0, withDeviceHealth(HeartbeatTelemetry(location.current(), current?.campaignId, current?.creativeId, current?.assetId, current?.let { "PLAYING" } ?: "IDLE", current?.startedAt, playbackPositionMs, current?.expectedDurationMs)))
            Log.w("OoroScreen", "heartbeat accepted displayId=${c.screenId} tokenPresent=true paired=true")
            _diagnostic.value = if (_trustedTime.value is TrustedTimeResult.Unknown) trustedTimeDiagnostic(_trustedTime.value)
                else if (manifestResult.isSuccess) "Manifest accepted · heartbeat accepted" else "LKG/fallback active · heartbeat accepted"
        }.onFailure { error ->
            if (error is DeviceApiException && error.kind.requiresRepair()) showRecovery(error) else _diagnostic.value = "Heartbeat failed · cached content remains active"
            Log.w("OoroScreen", "heartbeat failed displayId=${c.screenId} tokenPresent=true paired=true", error)
        }
        runCatching { CommandProcessor(context, api, store).poll() }
            .onFailure { error -> Log.w("OoroScreen", "command poll failed displayId=${c.screenId}", error) }
    }
    private fun keepCachedPlayback(credentials: DeviceCredentials? = store.credentials()) {
        _diagnostic.value = "Cached playback active · reconnecting"
        if (active != null && credentials != null) _cachedPlaybackAllowed.value = true
        if (_state.value !is ScreenState.AuthRecovery && credentials != null) _state.value = ScreenState.Player(active ?: fallback(credentials))
    }
    private fun scheduleManifestRefresh(manifest: DeviceManifest) {
        manifestRefreshJob?.cancel()
        val now = (_trustedTime.value as? TrustedTimeResult.Known)?.instant ?: return
        val delayMillis = manifestRefreshDelayMillis(manifest.validUntil, now) ?: run {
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
    private fun showRecovery(error: DeviceApiException) { _cachedPlaybackAllowed.value = false; _diagnostic.value = recoveryMessage(error.kind); _state.value = ScreenState.AuthRecovery(error.kind, recoveryMessage(error.kind), cachedManifest = active) }
    private fun recoveryMessage(kind: DeviceFailureKind): String = when (kind) {
        DeviceFailureKind.DNS_ERROR, DeviceFailureKind.CONNECTION_REFUSED, DeviceFailureKind.TIMEOUT, DeviceFailureKind.TLS_ERROR, DeviceFailureKind.NETWORK_UNAVAILABLE -> "Unable to reach OORO. Check the network connection and try again."
        DeviceFailureKind.AUTH_EXPIRED -> "Device session expired. Reconnect to request a fresh session."
        DeviceFailureKind.AUTH_INVALID, DeviceFailureKind.AUTH_REVOKED -> "Device authentication needs to be repaired."
        DeviceFailureKind.DEVICE_NOT_FOUND -> "This device is no longer registered with OORO."
        DeviceFailureKind.PAIRING_REQUIRED -> "This device needs to be paired again."
        DeviceFailureKind.SERVER_UNAVAILABLE -> "OORO is temporarily unavailable. Please try again."
        DeviceFailureKind.REQUEST_FAILED -> "We couldn't connect this screen to OORO. Please try again."
    }

    fun currentItem(manifest: DeviceManifest, offset: Int = _playbackOffset.value, verifiedIds: Set<String> = _verifiedAssetIds.value, allowCachedOffline: Boolean = _cachedPlaybackAllowed.value, now: Instant = _scheduleClock.value): ManifestItem? {
        if (_trustedTime.value !is TrustedTimeResult.Known) return null
        if (!allowCachedOffline && !manifestIsAuthorizedAt(manifest, now)) return null
        val current = manifest.items.find { it.id == session?.itemId && it.id in verifiedIds && it.isActive(now, java.time.ZoneId.of(manifest.timezone)) }
        val emergency = manifest.items.any { it.priority >= 1000 && it.isActive(now, java.time.ZoneId.of(manifest.timezone)) }
        return current?.takeIf { !emergency || it.priority >= 1000 }
            ?: if (allowCachedOffline) nextVerifiedCachedItem(manifest, scheduler, now, offset, verifiedIds)
                else nextVerifiedManifestItem(manifest, scheduler, now, offset, verifiedIds)
    }

    private fun currentTrustedInstant(): Instant? {
        val known = _trustedTime.value as? TrustedTimeResult.Known ?: return null
        val elapsedNow = timeEnvironment.elapsedRealtimeMillis()
        if (elapsedNow < lastTrustedClockElapsedMillis) return null
        val sinceResolution = elapsedNow - lastTrustedClockElapsedMillis
        if (known.ageMillis + sinceResolution > MAX_TRUSTED_TIME_ANCHOR_AGE_MILLIS) return null
        return runCatching { known.instant.plusMillis(sinceResolution) }.getOrNull()
    }

    private fun itemIsCurrentlyAuthorized(item: ManifestItem, now: Instant): Boolean {
        val credentials = store.credentials() ?: return false
        val manifest = active ?: return false
        if (manifest.screenId != credentials.screenId || item !in manifest.items) return false
        if (!_cachedPlaybackAllowed.value && !manifestIsAuthorizedAt(manifest, now)) return false
        val zone = runCatching { java.time.ZoneId.of(manifest.timezone) }.getOrNull() ?: return false
        return item.id in _verifiedAssetIds.value && item.isActive(now, zone)
    }

    fun creativeStarted(item: ManifestItem) {
        val now = currentTrustedInstant() ?: return
        if (!itemIsCurrentlyAuthorized(item, now)) {
            Log.w("OoroScreen", "proof start withheld; trusted schedule or asset eligibility failed itemId=${item.id}")
            return
        }
        if (!playback.start(PlaybackSession(java.util.UUID.randomUUID().toString(), item.id, item.campaignId, item.creativeId, item.assetId, now, item.durationSeconds * 1000L))) return
        scheduler.recordStarted(item, now)
        _currentCreative.value = item
        playbackPositionMs = 0
        reportPlayback(item, "PLAYING")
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
    fun creativePosition(item: ManifestItem, positionMs: Long) { if (session?.itemId == item.id) playbackPositionMs = positionMs.coerceAtLeast(0) }
    fun creativeFinished(item: ManifestItem, actualMs: Long, success: Boolean, reason: String? = null) { val s = playback.finish(item.id) ?: return; val accepted = success && (item.type != CreativeType.VIDEO || ProofPolicy().videoSuccess(s.expectedDurationMs, actualMs)); reportPlayback(item, if (accepted) "IDLE" else "FAILED", actualMs); playbackPositionMs = null; if (_currentCreative.value?.id == item.id) _currentCreative.value = null; _playbackOffset.value = _playbackOffset.value + 1; val endedAt = currentTrustedInstant() ?: s.startedAt; viewModelScope.launch { proof.record(ProofOfPlay(eventId = s.eventId, screenId = store.credentials()?.screenId ?: "", deviceId = deviceId, campaignId = s.campaignId, creativeId = s.creativeId, scheduleItemId = s.itemId, startedAt = s.startedAt, endedAt = endedAt, expectedDurationMs = s.expectedDurationMs, actualPlayedMs = actualMs, success = accepted, failureReason = reason ?: if (!accepted) "PLAYBACK_BELOW_COMPLETION_POLICY" else null, appVersion = BuildConfig.VERSION_NAME, assetId = s.assetId)) } }
    fun sponsoredDisplayCompleted(item: ManifestItem, displayedMs: Long) {
        val credentials = store.credentials() ?: return
        if (displayedMs < 1_000L || item.type != CreativeType.IMAGE) return
        val endedAt = currentTrustedInstant() ?: return
        val manifest = active ?: return
        if (manifest.screenId != credentials.screenId || manifest.sponsoredItem?.id != item.id || item.id !in _verifiedAssetIds.value || !manifestIsAuthorizedAt(manifest, endedAt)) return
        val zone = runCatching { java.time.ZoneId.of(manifest.timezone) }.getOrNull() ?: return
        if (!item.isActive(endedAt, zone)) return
        viewModelScope.launch {
            proof.record(ProofOfPlay(screenId = credentials.screenId, deviceId = deviceId, campaignId = item.campaignId, creativeId = item.creativeId, scheduleItemId = item.id, startedAt = endedAt.minusMillis(displayedMs), endedAt = endedAt, expectedDurationMs = item.durationSeconds * 1_000L, actualPlayedMs = displayedMs, success = true, appVersion = BuildConfig.VERSION_NAME, assetId = item.assetId, slot = "SPONSORED"))
        }
    }
    fun setNavigationState(state: NavigationState) { _navigation.value = state.copy(currentLatitude = _location.value?.latitude, currentLongitude = _location.value?.longitude) }
    fun reportMapHealth(rendered: Boolean, error: String? = null) { _mapTilesRendered.value = rendered; _mapTileError.value = error }
    private fun reportPlayback(item: ManifestItem, state: String, positionMs: Long? = null) { viewModelScope.launch { store.credentials()?.let { credentials -> runCatching { api.heartbeat(credentials, if (state == "PLAYING") PlayerStatus.PLAYING else if (state == "FAILED") PlayerStatus.ERROR else PlayerStatus.READY, db.manifestDao().active()?.version ?: 0, withDeviceHealth(HeartbeatTelemetry(location.current(), item.campaignId, item.creativeId, item.assetId, state, session?.startedAt, positionMs, item.durationSeconds * 1000L))) } } } }
    suspend fun localFile(item: ManifestItem): String? = assets.ensure(item)?.absolutePath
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
            val recentErrors = db.errorDao().recent(5)
            _diagnostics.value = _diagnostics.value.copy(
                verifiedAssets = counts.first,
                missingAssets = counts.second,
                proofQueued = queued,
                recentErrors = recentErrors,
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
        var result = _diagnostics.value.copy(running = false, probe = probe, message = null)
        result = if (probe.connected) result.copy(apiLastSuccessAt = System.currentTimeMillis(), apiLastError = null) else result.copy(apiLastError = probe.error ?: "Could not connect to host")
        val credentials = store.credentials()
        result = result.copy(heartbeatLastAttemptAt = System.currentTimeMillis())
        if (credentials != null && probe.connected) {
            runCatching { api.heartbeat(credentials, PlayerStatus.DEGRADED, active?.version ?: db.manifestDao().active()?.version ?: 0, withDeviceHealth(HeartbeatTelemetry(location.current()))) }
                .onSuccess { result = result.copy(heartbeatLastSuccessAt = System.currentTimeMillis(), heartbeatStatus = probe.httpStatus, heartbeatError = null) }
                .onFailure { error -> result = result.copy(heartbeatStatus = Regex("HTTP\\s+(\\d{3})").find(error.message.orEmpty())?.groupValues?.getOrNull(1)?.toIntOrNull(), heartbeatError = sanitizeDiagnosticError(error.message)) }
        } else if (credentials == null) result = result.copy(heartbeatError = "Device is not paired")
        val stored = db.manifestDao().active()
        val manifest = active ?: stored?.let { runCatching { ManifestCodec.parse(it.json) }.getOrNull() }
        val counts = manifest?.let { assets.verify(it.items) } ?: (0 to 0)
        val queued = db.proofDao().pendingCount()
        val recentErrors = db.errorDao().recent(5)
        _diagnostics.value = result.copy(manifestLastSyncAt = stored?.let { lastManifestSyncAt(context) }, manifestLastAttemptAt = System.currentTimeMillis(), manifestError = if (manifest == null) "No cached manifest" else null, verifiedAssets = counts.first, missingAssets = counts.second, proofQueued = queued, recentErrors = recentErrors, lastDiagnosis = diagnose(probe, credentials != null, result.heartbeatStatus, result.heartbeatError, manifest, counts.second, queued))
    } }
    private fun withDeviceHealth(telemetry: HeartbeatTelemetry): HeartbeatTelemetry {
        val network = networkInfo(context)
        val storage = android.os.StatFs(context.filesDir.absolutePath)
        return telemetry.copy(networkType = network.type, networkConnected = network.internet,
            storageFree = storage.availableBytes, storageTotal = storage.blockCountLong * storage.blockSizeLong)
    }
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
    fun diagnosticReport(): String { val d = _diagnostics.value; val n = networkInfo(context); val l = locationDiagnostics(context); val c = store.credentials(); val stat = android.os.StatFs(context.filesDir.absolutePath); val policy = context.getSystemService(android.app.admin.DevicePolicyManager::class.java); val owner = policy.isDeviceOwnerApp(context.packageName); val activity = context.getSystemService(android.app.ActivityManager::class.java); val lockTask = activity.lockTaskModeState != android.app.ActivityManager.LOCK_TASK_MODE_NONE; val home = runCatching { android.content.Intent(android.content.Intent.ACTION_MAIN).addCategory(android.content.Intent.CATEGORY_HOME).let { intent -> context.packageManager.resolveActivity(intent, android.content.pm.PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo?.packageName } }.getOrNull(); return buildString {
        appendLine("OORO DIAGNOSTIC"); appendLine("Screen ID       ${c?.screenId ?: "UNPAIRED"}"); appendLine("Device ID       $deviceId"); appendLine("App version     ${BuildConfig.VERSION_NAME}"); appendLine("Android         ${android.os.Build.VERSION.RELEASE} (API ${android.os.Build.VERSION.SDK_INT})"); appendLine("Build identity  ${android.os.Build.FINGERPRINT}"); appendLine("Device model    ${android.os.Build.MANUFACTURER} ${android.os.Build.MODEL}"); appendLine("API host        ${BuildConfig.API_BASE_URL}"); appendLine("Environment     ${backendEnvironment()}"); appendLine("Mock backend    ${if (BuildConfig.USE_MOCK_BACKEND) "ON" else "OFF"}"); appendLine("Network         ${n.type} · validated internet=${n.internet}"); appendLine("Device IP       ${n.ip ?: "unavailable"}"); appendLine("API             ${if (d.probe?.connected == true) "CONNECTED" else "UNREACHABLE"}"); appendLine("Pairing         ${if (c != null) "PAIRED" else "UNPAIRED"}"); appendLine("Manifest        ${active?.let { "v${it.version} · ${it.layout.name} · contract ${it.layoutContractVersion}" } ?: "UNKNOWN"}"); appendLine("Last sync       ${relativeTime(lastManifestSyncAt(context))}"); appendLine("Assets          ${d.verifiedAssets} verified, ${d.missingAssets} missing"); appendLine("Storage         ${stat.availableBytes} free / ${stat.blockCountLong * stat.blockSizeLong} bytes"); appendLine("Playback        ${_currentCreative.value?.creativeId ?: "Unknown"}"); appendLine("Proof queue     ${d.proofQueued} waiting"); appendLine("Home app        ${home ?: "Unknown"} · OORO=${home == context.packageName}"); appendLine("Device Owner    ${if (owner) "PRESENT" else "ABSENT"}"); appendLine("Lock Task       ${if (lockTask) "ACTIVE" else "INACTIVE"}"); appendLine("GPS             ${if (l.permission && (l.gps || l.network)) "AVAILABLE" else "UNAVAILABLE"}"); appendLine("Primary issue   ${d.lastDiagnosis ?: "Not run"}"); d.recentErrors.take(5).forEachIndexed { index, error -> appendLine("Recent error ${index + 1}  $error") }
    } }
    private suspend fun persistDiagnosticError(error: Throwable) {
        val message = sanitizeDiagnosticError(error.message)
        runCatching { db.errorDao().add(ErrorEntity(message = message)); db.errorDao().prune() }
    }
    fun retryQueue() { ProofSyncScheduler.enqueue(context, "diagnostic-retry") }
    private fun fallback(c: DeviceCredentials) = DeviceManifest(0,c.screenId,BuildConfig.DEFAULT_TIMEZONE,emptyList(),null)
    override fun onCleared() { runCatching { connectivityManager?.unregisterNetworkCallback(networkCallback) }; manifestRefreshJob?.cancel(); reconnectJob?.cancel(); location.stop(); super.onCleared() }
    companion object { fun factory(context: Context) = object: ViewModelProvider.Factory { override fun <T:ViewModel> create(type:Class<T>):T = ScreenViewModel(context,DeviceStore(context),ApiProvider(DeviceStore(context)).api,OoroDatabase.get(context),AssetManager(context)) as T } }
}

private fun DeviceFailureKind.requiresRepair() = this in setOf(DeviceFailureKind.AUTH_EXPIRED, DeviceFailureKind.AUTH_INVALID, DeviceFailureKind.AUTH_REVOKED, DeviceFailureKind.DEVICE_NOT_FOUND, DeviceFailureKind.PAIRING_REQUIRED)
