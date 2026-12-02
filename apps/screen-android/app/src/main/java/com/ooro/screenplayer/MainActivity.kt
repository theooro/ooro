Warning: truncated output (original token count: 26689)
Total output lines: 1429

@file:androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
@file:Suppress("StateFlowValueCalledInComposition")

package com.ooro.screenplayer

import android.Manifest
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.util.LruCache
import android.os.SystemClock
import android.content.Intent
import android.content.BroadcastReceiver
import android.content.IntentFilter
import android.net.Uri
import android.provider.Settings
import android.view.WindowManager
import android.view.LayoutInflater
import android.view.TextureView
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.viewModels
import androidx.compose.foundation.Image
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withContext
import kotlinx.coroutines.launch
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.ui.graphics.graphicsLayer
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.activity.result.contract.ActivityResultContracts
import androidx.media3.ui.PlayerView
import android.util.Log
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.MultiFormatWriter
import com.ooro.screenplayer.kiosk.OoroDeviceAdminReceiver
import com.ooro.screenplayer.model.*
import com.ooro.screenplayer.player.Media3CreativePlayer
import com.ooro.screenplayer.player.BrandedQrOfferCard
import com.ooro.screenplayer.player.CreativeScaleBehavior
import com.ooro.screenplayer.player.creativeScaleBehavior
import com.ooro.screenplayer.player.decodeCreativeImage
import com.ooro.screenplayer.player.fittedContentBounds
import com.ooro.screenplayer.player.usesSidebar80
import com.ooro.screenplayer.player.usesSponsoredLayout
import com.ooro.screenplayer.player.shouldRenderNewsTicker
import com.ooro.screenplayer.player.threeZoneQrSupported
import com.ooro.screenplayer.player.ThreeZoneResolutionNotice
import com.ooro.screenplayer.player.PresentationPreference
import com.ooro.screenplayer.player.PresentationPreferenceStore
import com.ooro.screenplayer.player.geometryContractVersion
import com.ooro.screenplayer.layoutstudio.CustomWidgetContent
import com.ooro.screenplayer.layoutstudio.LayoutParseResult
import com.ooro.screenplayer.layoutstudio.LayoutStudioContract
import com.ooro.screenplayer.layoutstudio.LayoutStudioInterpreter
import com.ooro.screenplayer.layoutstudio.LayoutStudioRenderer
import com.ooro.screenplayer.layoutstudio.LayoutStudioZone
import com.ooro.screenplayer.layoutstudio.resolveCustomWidgetContent
import com.ooro.screenplayer.map.ConfiguredMapStyleProvider
import org.maplibre.android.annotations.Marker
import org.maplibre.android.annotations.MarkerOptions
import org.maplibre.android.camera.CameraUpdateFactory
import org.maplibre.android.geometry.LatLng
import org.maplibre.android.tile.TileOperation
import org.maplibre.android.maps.MapView
import org.maplibre.android.maps.MapLibreMap
import org.maplibre.android.maps.Style
import kotlinx.coroutines.flow.flowOf
import java.time.Instant
import java.io.File

class MainActivity : ComponentActivity() {
    private val vm: ScreenViewModel by viewModels { ScreenViewModel.factory(applicationContext) }
    private var locationPermissionGranted by mutableStateOf(false)
    private var locationPermissionMessage by mutableStateOf<String?>(null)
    private var locationPermissionState by mutableStateOf(OptionalLocationState.DENIED)
    private val locationPermissionRequestGate = LocationPermissionRequestGate()
    private lateinit var permissionHistory: LocationPermissionHistory
    private lateinit var presentationPreferenceStore: PresentationPreferenceStore
    private var clockChangeReceiver: BroadcastReceiver? = null
    private var presentationPreference by mutableStateOf(PresentationPreference.AUTO_FROM_MANIFEST)
    private val locationPermission = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { result ->
        locationPermissionRequestGate.complete()
        if (result.values.any { it }) permissionHistory.recordGranted() else permissionHistory.recordDenied()
        refreshLocationState()
        locationPermissionMessage = if (locationPermissionGranted) "Location access enabled for location-based features."
        else "Location was not allowed. Pairing and playback still work; live location features are unavailable."
        if (locationPermissionGranted) vm.refreshLocationPermission()
        Log.i("OoroPermission", "optional_location_result state=${locationPermissionState.name}")
    }
    override fun onCreate(state: android.os.Bundle?) {
        super.onCreate(state)
        val clockFilter = IntentFilter().apply {
            addAction(Intent.ACTION_TIME_CHANGED)
            addAction(Intent.ACTION_TIMEZONE_CHANGED)
            addAction(Intent.ACTION_DATE_CHANGED)
        }
        clockChangeReceiver = object : BroadcastReceiver() {
            override fun onReceive(context: android.content.Context?, intent: Intent?) {
                vm.onDeviceClockChanged(intent?.action)
            }
        }.also { androidx.core.content.ContextCompat.registerReceiver(this, it, clockFilter, androidx.core.content.ContextCompat.RECEIVER_NOT_EXPORTED) }
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        enterFullscreen()
        OoroDeviceAdminReceiver.initialize(this, this)
        permissionHistory = LocationPermissionHistory(this)
        refreshLocationState()
        presentationPreferenceStore = PresentationPreferenceStore(this)
        presentationPreference = presentationPreferenceStore.read()
        setContent {
            OoroTheme {
                Root(vm, locationPermissionGranted, locationPermissionMessage, locationPermissionState, ::requestLocationPermission, ::openAppSettings, presentationPreference) { selected ->
                    presentationPreferenceStore.write(selected)
                    presentationPreference = selected
                }
            }
        }
    }
    override fun onResume() {
        super.onResume()
        vm.onActivityResumed(intent?.getStringExtra(com.ooro.screenplayer.sync.RESTART_RESUME_EXTRA))
        intent?.removeExtra(com.ooro.screenplayer.sync.RESTART_RESUME_EXTRA)
        if (::permissionHistory.isInitialized) {
            val previous = locationPermissionGranted
            refreshLocationState()
            if (previous != locationPermissionGranted) {
                locationPermissionMessage = "Location access updated from Android settings."
                vm.refreshLocationPermission()
            }
        }
    }
    override fun onDestroy() {
        clockChangeReceiver?.let { receiver -> runCatching { unregisterReceiver(receiver) } }
        clockChangeReceiver = null
        super.onDestroy()
    }
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
    }
    private fun hasLocationPermission() = checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED || checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
    private fun refreshLocationState() {
        locationPermissionGranted = hasLocationPermission()
        if (locationPermissionGranted && ::permissionHistory.isInitialized) permissionHistory.recordGranted()
        val available = packageManager.hasSystemFeature(PackageManager.FEATURE_LOCATION_GPS) || packageManager.hasSystemFeature(PackageManager.FEATURE_LOCATION_NETWORK)
        locationPermissionState = optionalLocationState(
            granted = locationPermissionGranted,
            locationFeatureAvailable = available,
            requestAttempts = if (::permissionHistory.isInitialized) permissionHistory.attempts else 0,
            userDeniedBefore = ::permissionHistory.isInitialized && permissionHistory.wasDenied,
            shouldShowRationale = shouldShowRequestPermissionRationale(Manifest.permission.ACCESS_FINE_LOCATION) || shouldShowRequestPermissionRationale(Manifest.permission.ACCESS_COARSE_LOCATION),
            wasGrantedBefore = ::permissionHistory.isInitialized && permissionHistory.wasGranted
        )
    }
    private fun requestLocationPermission() {
        refreshLocationState()
        when (locationPermissionState) {
            OptionalLocationState.GRANTED -> locationPermissionMessage = "Location access is already enabled."
            OptionalLocationState.UNAVAILABLE -> locationPermissionMessage = "This device does not provide a supported location provider."
            OptionalLocationState.PERMANENTLY_DENIED -> locationPermissionMessage = "Android will not show another permission prompt. Open app settings to change location access."
            OptionalLocationState.NOT_REQUESTED, OptionalLocationState.DENIED -> {
                if (!locationPermissionRequestGate.tryBegin()) return
                permissionHistory.recordRequest()
                Log.i("OoroPermission", "optional_location_request source=technician_settings")
                runCatching { locationPermission.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)) }
                    .onFailure { locationPermissionRequestGate.complete(); Log.w("OoroPermission", "optional_location_request_launch_failed", it) }
            }
        }
    }
    private fun openAppSettings() {
        startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))
    }
    override fun onWindowFocusChanged(focus: Boolean) { super.onWindowFocusChanged(focus); if (focus) enterFullscreen() }
    private fun enterFullscreen() { WindowCompat.setDecorFitsSystemWindows(window,false); WindowInsetsControllerCompat(window, window.decorView).apply { hide(WindowInsetsCompat.Type.systemBars()); systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE } }
}

private val Yellow = Color(0xFFF5C400)
private val Panel = Color(0xFF141A20)
private val PanelRaised = Color(0xFF1A222A)
private val Muted = Color(0xFFAAB4BE)
internal data class PlayerPreviewConfig(
    val itemId: String,
    val assetPaths: Map<String, String>,
    val sponsoredItemId: String? = null,
    val sponsoredAssetPath: String? = null,
    val navigation: NavigationState = NavigationState(),
    val onMapHealth: (Boolean, String?) -> Unit = { _, _ -> }
)
internal fun backendEnvironment(): String = when {
    BuildConfig.USE_MOCK_BACKEND -> "LOCAL MOCK"
    BuildConfig.API_BASE_URL.startsWith("http://127.0.0.1") || BuildConfig.API_BASE_URL.startsWith("http://localhost") -> "LOCAL TEST BACKEND"
    BuildConfig.API_BASE_URL.contains("staging", ignoreCase = true) -> "STAGING"
    BuildConfig.API_BASE_URL.startsWith("https://") -> "PRODUCTION"
    else -> "UNKNOWN"
}
internal fun isRepairAccessCode(value: String, configuredCode: String = BuildConfig.REPAIR_ACCESS_CODE): Boolean = value.filter(Char::isDigit) == configuredCode && configuredCode.isNotBlank()
internal fun locationPermissionStatus(granted: Boolean, fixAvailable: Boolean): String = when {
    !granted -> "Not granted · live location features unavailable"
    fixAvailable -> "Available"
    else -> "Granted · waiting for location fix"
}
@Composable private fun OoroTheme(content: @Composable () -> Unit) = MaterialTheme(
    colorScheme = darkColorScheme(primary = Yellow, onPrimary = Color(0xFF111316), background = Color(0xFF080A0D), onBackground = Color.White, surface = Panel, onSurface = Color.White, surfaceVariant = PanelRaised, onSurfaceVariant = Muted),
    content = content
)
@Composable private fun Root(vm: ScreenViewModel, locationGranted: Boolean, locationMessage: String?, locationState: OptionalLocationState, onRequestLocation: () -> Unit, onOpenAppSettings: () -> Unit, presentationPreference: PresentationPreference, onPresentationPreferenceChanged: (PresentationPreference) -> Unit) { SideEffect { RuntimeDiagnostics.increment(RuntimeDiagnostics.Counter.ROOT_COMPOSITION) }; val state by vm.state.collectAsState(); var taps by remember { mutableIntStateOf(0) }; var lastTap by remember { mutableLongStateOf(0L) }; Box(Modifier.fillMaxSize()) { when (state) { ScreenState.Preparing -> Message("Preparing screen…"); is ScreenState.Setup -> { val setup = state as ScreenState.Setup; Setup(vm, setup.message, setup.repair, locationGranted, locationMessage) }; is ScreenState.AuthRecovery -> AuthRecovery(vm, state as ScreenState.AuthRecovery, presentationPreference); is ScreenState.Player -> Player(vm, (state as ScreenState.Player).manifest, presentationPreference = presentationPreference); is ScreenState.Admin -> Admin(vm, (state as ScreenState.Admin).manifest, locationGranted, locationState, locationMessage, onRequestLocation, onOpenAppSettings, presentationPreference, onPresentationPreferenceChanged) }; Box(Modifier.size(96.dp).align(Alignment.TopStart).pointerInput(Unit) { detectTapGestures { val now = System.currentTimeMillis(); taps = if (now - lastTap < 2_500) taps + 1 else 1; lastTap = now; if (taps >= 7) { taps = 0; vm.showAdmin() } } }) } }
@Composable private fun Message(text: String) { Box(Modifier.fillMaxSize().background(Color.Black), contentAlignment = Alignment.Center) { Text("OORO\n$text", color = Color.White, fontSize = 28.sp) } }
@Composable private fun Setup(vm: ScreenViewModel, message: String?, repair: Boolean = false, locationGranted: Boolean, locationMessage: String?) {
    var code by remember { mutableStateOf("") }
    val pairing by vm.pairing.collectAsState()
    BoxWithConstraints(Modifier.fillMaxSize().background(Color(0xFF080A0D)).padding(24.dp)) {
        val wide = maxWidth >= 760.dp
        if (wide) Row(Modifier.fillMaxSize(), horizontalArrangement = Arrangement.spacedBy(32.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f).padding(start = 24.dp, end = 8.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Box(Modifier.width(5.dp).height(42.dp).clip(RoundedCornerShape(3.dp)).background(Yellow))
                    Column {
                        Text("OORO", color = Yellow, fontSize = 31.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 1.sp)
                        Text("DISPLAYOS  /  SCREEN PLAYER", color = Muted, fontSize = 10.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.4.sp)
                    }
                }
                Spacer(Modifier.height(34.dp))
                StatusChip(if (repair) "AUTHORIZED REPAIR" else "FIRST-TIME SETUP", if (repair) Color(0xFFFFC46B) else Yellow)
                Spacer(Modifier.height(14.dp))
                Text(if (repair) "Restore this display" else "Bring this screen online", color = Color.White, fontSize = 30.sp, fontWeight = FontWeight.Bold, lineHeight = 36.sp)
                Text("Connect this player to the screen already registered in your OORO workspace.", color = Muted, fontSize = 16.sp, lineHeight = 23.sp, modifier = Modifier.padding(top = 9.dp))
                Spacer(Modifier.height(25.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    SetupStep("01", "Screen recovery code")
                    SetupStep("02", "Secure pairing")
                    SetupStep("03", "Content sync")
                }
                Spacer(Modifier.height(24.dp))
                Text("Location is optional and only used for live location reporting. Pairing and advertising playback work without it; no permission prompt appears during setup.", color = Muted, fontSize = 12.sp, lineHeight = 18.sp)
                if (locationGranted) Text(locationMessage ?: "Optional location access is enabled.", color = Color(0xFF7CE0A2), fontSize = 12.sp, modifier = Modifier.padding(top = 8.dp))
            }
            TechnicianCard(Modifier.weight(1f).padding(end = 24.dp), containerColor = Panel) {
                Text("PAIR A DISPLAY", color = Yellow, fontSize = 11.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.2.sp)
                Text("Use the screen's recovery code", color = Color.White, fontSize = 20.sp, fontWeight = FontWeight.Bold, modifier = Modifier.padding(top = 5.dp))
                Text("Use this screen's code from Admin > Screens. The same code reconnects this display after reinstall.", color = Muted, fontSize = 13.sp, lineHeight = 19.sp, modifier = Modifier.padding(top = 4.dp, bottom = 16.dp))
                OutlinedTextField(code, { code = it.uppercase().filter { ch -> ch.isLetterOrDigit() || ch == '-' }.take(32) }, label = { Text("Screen recovery code") }, singleLine = true, modifier = Modifier.fillMaxWidth().heightIn(min = 58.dp).semantics { contentDescription = "Screen recovery code" }, enabled = !pairing)
                message?.let { SetupMessage(it) }
                Button({ vm.pair(code) }, enabled = !pairing && code.isNotBlank(), modifier = Modifier.fillMaxWidth().heightIn(min = 54.dp).padding(top = 12.dp)) { Text(if (pairing) "CONNECTING…" else if (repair) "CONTINUE REPAIR" else "CONNECT DISPLAY") }
                Text("Pairing does not grant optional location access.", color = Muted, fontSize = 11.sp, modifier = Modifier.padding(top = 12.dp))
            }
        } else Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.Center) {
            Text("OORO", color = Yellow, fontSize = 42.sp, fontWeight = FontWeight.Bold)
            Text(if (repair) "Repair this screen" else "Connect your display", color = Color.White, fontSize = 25.sp, fontWeight = FontWeight.Bold)
            Text("Use this screen's persistent recovery code from Admin > Screens. If offline, keep the same code and retry when internet is restored. Location is optional.", color = Color(0xFFB6C0CA), fontSize = 13.sp, modifier = Modifier.padding(vertical = 12.dp))
            TechnicianCard {
                OutlinedTextField(code, { code = it.uppercase().take(32) }, label = { Text("Screen recovery code") }, singleLine = true, modifier = Modifier.fillMaxWidth(), enabled = !pairing)
                message?.let { Text(it, color = Color(0xFFFFC46B), fontSize = 13.sp, modifier = Modifier.padding(top = 8.dp)) }
                Button({ vm.pair(code) }, enabled = !pairing && code.isNotBlank(), modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp)) { Text(if (pairing) "CONNECTING…" else "CONNECT") }
            }
        }
    }
}

@Composable private fun AuthRecovery(vm: ScreenViewModel, recovery: ScreenState.AuthRecovery, presentationPreference: PresentationPreference) {
    var confirmRepair by remember { mutableStateOf(false) }
    val reconnecting by vm.reconnecting.collectAsState()
    val authFailure = recovery.kind !in setOf(com.ooro.screenplayer.api.DeviceFailureKind.DNS_ERROR, com.ooro.screenplayer.api.DeviceFailureKind.CONNECTION_REFUSED, com.ooro.screenplayer.api.DeviceFailureKind.TIMEOUT, com.ooro.screenplayer.api.DeviceFailureKind.TLS_ERROR, com.ooro.screenplayer.api.DeviceFailureKind.NETWORK_UNAVAILABLE, com.ooro.screenplayer.api.DeviceFailureKind.SERVER_UNAVAILABLE)
    val preservePlayback = !authFailure && recovery.cachedManifest != null
    BoxWithConstraints(Modifier.fillMaxSize().background(Color(0xFF080A0D)).padding(24.dp), contentAlignment = Alignment.Center) {
        if (preservePlayback) Player(vm, recovery.cachedManifest!!, presentationPreference = presentationPreference)
        val intro: @Composable ColumnScope.() -> Unit = {
                Text("OORO  /  DISPLAYOS", color = Yellow, fontSize = 19.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.sp)
                Spacer(Modifier.height(20.dp))
                StatusChip(if (authFailure) "ACTION REQUIRED" else "CONNECTION INTERRUPTED", if (authFailure) Color(0xFFFF7373) else Color(0xFFFFC46B))
                Text(if (authFailure) "Reconnect this display" else "Your screen is offline", color = Color.White, fontSize = 31.sp, fontWeight = FontWeight.Bold, lineHeight = 38.sp, modifier = Modifier.padding(top = 14.dp))
                Text(recovery.message, color = Muted, fontSize = 15.sp, lineHeight = 22.sp, modifier = Modifier.padding(top = 8.dp))
                if (recovery.cachedManifest != null) Text("Cached playback remains available while its authorization is valid.", color = Color(0xFF7CE0A2), fontSize = 13.sp, modifier = Modifier.padding(top = 16.dp))
        }
        val actions: @Composable ColumnScope.() -> Unit = {
                Text(if (authFailure) "DEVICE ACCESS" else "NETWORK RECOVERY", color = Yellow, fontSize = 11.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.sp)
                Text(if (authFailure) "Reconnect first" else "Retry when ready", color = Color.White, fontSize = 21.sp, fontWeight = FontWeight.Bold, modifier = Modifier.padding(top = 6.dp))
                Text("Reconnect preserves this display identity. Repair is a separate, authorized action.", color = Muted, fontSize = 13.sp, lineHeight = 19.sp, modifier = Modifier.padding(top = 5.dp, bottom = 14.dp))
                Button(onClick = { vm.reconnect() }, enabled = !reconnecting, modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp)) { Text(if (reconnecting) "RECONNECTING…" else "RETRY CONNECTION") }
                OutlinedButton(onClick = { confirmRepair = true }, enabled = !reconnecting, modifier = Modifier.fillMaxWidth().heightIn(min = 50.dp).padding(top = 7.dp)) { Text("AUTHORIZED REPAIR…") }
        }
        if (maxWidth >= 760.dp) {
            Row(Modifier.fillMaxWidth().widthIn(max = 1040.dp), horizontalArrangement = Arrangement.spacedBy(26.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(0.85f), content = intro)
                TechnicianCard(Modifier.weight(1f), containerColor = Panel, content = actions)
            }
        } else {
            Column(Modifier.fillMaxWidth().widthIn(max = 560.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(22.dp)) {
                Column(content = intro)
                TechnicianCard(containerColor = Panel, content = actions)
            }
        }
    }
    if (confirmRepair) AlertDialog(onDismissRequest = { confirmRepair = false }, title = { Text("Repair this device?") }, text = { Text("Use this if Reconnect does not work. This keeps the existing screen identity and history, and may require a new pairing code.") }, confirmButton = { TextButton(onClick = { confirmRepair = false; vm.beginRepair() }) { Text("Continue Repair") } }, dismissButton = { TextButton(onClick = { confirmRepair = false }) { Text("Cancel") } })
}

@Composable internal fun Player(vm: ScreenViewModel?, manifest: DeviceManifest, preview: PlayerPreviewConfig? = null, presentationPreference: PresentationPreference = PresentationPreference.AUTO_FROM_MANIFEST) {
    var taps by remember { mutableIntStateOf(0) }
    val playbackOffset by (vm?.playbackOffset ?: flowOf(0)).collectAsState(initial = 0)
    val presentationItem by (vm?.currentCreative ?: flowOf<ManifestItem?>(null)).collectAsState(initial = null)
    val previewVerifiedIds = remember(preview?.itemId, preview?.sponsoredItemId) { setOfNotNull(preview?.itemId, preview?.sponsoredItemId) }
    val verifiedAssetFlow = vm?.verifiedAssetIds ?: remember(previewVerifiedIds) { flowOf(previewVerifiedIds) }
    val verifiedAssetIds by verifiedAssetFlow.collectAsState(initial = previewVerifiedIds)
    val cachedPlaybackFlow = vm?.cachedPlaybackAllowed ?: remember { flowOf(false) }
    val cachedPlaybackAllowed by cachedPlaybackFlow.collectAsState(initial = false)
    val authorizationFlow = vm?.authorizationValid ?: remember { flowOf(preview != null) }
    val authorizationValid by authorizationFlow.collectAsState(initial = preview != null)
    val diagnosticFlow = vm?.diagnostic ?: remember { flowOf("") }
    val playerDiagnostic by diagnosticFlow.collectAsState(initial = "")
    val pairedScreenIdFlow = vm?.pairedScreenId ?: remember(preview, manifest.screenId) { flowOf(manifest.screenId.takeIf { preview != null }) }
    val pairedScreenId by pairedScreenIdFlow.collectAsState(initial = manifest.screenId.takeIf { preview != null })
    // Local editor/render previews have no authenticated server clock. Use current local
    // time for synthetic preview fixtures; production playback still uses the trusted VM clock.
    val scheduleClockFlow = vm?.scheduleClock ?: remember(preview) { flowOf(if (preview != null) Instant.now() else Instant.EPOCH) }
    val scheduleClock by scheduleClockFlow.collectAsState(initial = if (preview != null) Instant.now() else Instant.EPOCH)
    val syncFailureFlow = vm?.manifestSyncFailure ?: remember { flowOf<String?>(null) }
    val syncFailure by syncFailureFlow.collectAsState(initial = null)
    val validatedInternetFlow = vm?.validatedInternet ?: remember { flowOf(false) }
    val validatedInternet by validatedInternetFlow.collectAsState(initial = false)
    val manifestExpired = preview == null && !authorizationValid
    val scheduledItem = remember(manifest, playbackOffset, verifiedAssetIds, cachedPlaybackAllowed, scheduleClock, vm) {
        vm?.currentItem(manifest, playbackOffset, verifiedAssetIds, allowCachedOffline = cachedPlaybackAllowed, now = scheduleClock)
    }
    val sponsorCandidate = manifest.sponsoredItem?.takeIf { it.id in verifiedAssetIds && it.type == CreativeType.IMAGE }
    val sponsoredItem = remember(sponsorCandidate, verifiedAssetIds, manifest.layoutContractVersion, authorizationValid) { if (preview != null || authorizationValid) eligibleSponsoredItem(manifest, scheduleClock, verifiedAssetIds) else null }
    // The local setting affects presentation geometry only. Accepted manifest state and
    // explicit per-display quota authorize cached delivery; timestamps are audit metadata.
    val geometryVersion = geometryContractVersion(manifest.layoutContractVersion, manifest.layout, presentationPreference)
    val item = preview?.let { state ->
        manifest.items.firstOrNull { it.id == state.itemId }
    } ?: scheduledItem
    val fallbackPlaybackMessage = offlineEmptyMessage(
        manifest = manifest,
        now = scheduleClock,
        verifiedItemIds = verifiedAssetIds,
        allowExpiredCachedManifest = cachedPlaybackAllowed,
        networkValidated = validatedInternet,
        syncFailure = syncFailure,
        paired = pairedScreenId != null,
        trustedTimeAvailable = authorizationValid || preview != null,
    )
    val emptyPlaybackMessage = if (manifestExpired) {
        playerDiagnostic.takeIf { it.startsWith("Trusted time unavailable:") }
            ?: fallbackPlaybackMessage
    } else fallbackPlaybackMessage
    val displayedOffer = if (preview != null) {
        item?.takeIf { candidate ->
            (candidate.startAt == null || !scheduleClock.isBefore(candidate.startAt)) &&
                (candidate.endAt == null || scheduleClock.isBefore(candidate.endAt))
        }
    } else if (manifestExpired) null else presentationItem ?: item
    val customLayoutParseResult = remember(manifest.layoutStudioContract) {
        manifest.layoutStudioContract?.let { LayoutStudioInterpreter.parse(it) }
    }
    LaunchedEffect(customLayoutParseResult) {
        (customLayoutParseResult as? LayoutParseResult.Invalid)?.let { Log.w("OoroLayoutStudio", "custom contract withheld code=${it.code}") }
    }
    val parsedCustomLayout = (customLayoutParseResult as? LayoutParseResult.Valid)?.contract
    // Production rendering requires the contract to arrive inside a device-authenticated,
    // screen-bound manifest. Preview-only callers are isolated and proof-suppressed.
    val runtimeMetrics = LocalContext.current.resources.displayMetrics
    val threeZoneFitsResolution = threeZoneQrSupported(runtimeMetrics.widthPixels, runtimeMetrics.heightPixels, manifest.layoutConfig.minWidthPx.takeIf { it > 0 } ?: 1280, manifest.layoutConfig.minHeightPx.takeIf { it > 0 } ?: 720)
    val runtimeFirmwareHash = remember { com.ooro.screenplayer.layoutstudio.MboxLayoutProfile.fingerprintHash(android.os.Build.FINGERPRINT) }
    val customLayout = parsedCustomLayout?.takeIf { contract ->
        com.ooro.screenplayer.layoutstudio.MboxLayoutProfile.matchesRuntime(contract, android.os.Build.MODEL, android.os.Build.VERSION.SDK_INT, android.os.Build.SUPPORTED_ABIS.toList(), runtimeMetrics.widthPixels, runtimeMetrics.heightPixels, android.os.Build.HARDWARE, runtimeFirmwareHash) &&
        pairedScreenId == manifest.screenId && contract.zones.flatMap { it.rotationItems }.all { rotation ->
            manifest.items.any { item -> item.creativeId == rotation.referenceId && item.id in verifiedAssetIds && item.hasAuthorizedDeliveryQuota && item.isCampaignDateEligibleAt(scheduleClock) }
        }
    }
    val rootModifier = if (preview == null) Modifier.fillMaxSize().background(Color.Black).clickable {
        taps++
        if (taps >= 7) { taps = 0; vm?.showAdmin() }
    } else Modifier.fillMaxSize().background(Color.Black).clipToBounds()
    Box(rootModifier) {
        if (customLayout != null) {
            CustomLayoutPlayer(vm, manifest, customLayout, item, playbackOffset, verifiedAssetIds, pairedScreenId, preview, manifestExpired, cachedPlaybackAllowed, scheduleClock, emptyPlaybackMessage)
        } else if (manifest.layout == DisplayLayout.THREE_ZONE_AD_SPONSOR_QR_V1) {
            if (!threeZoneFitsResolution) {
                ThreeZoneResolutionNotice(
                    runtimeMetrics.widthPixels,
                    runtimeMetrics.heightPixels,
                    manifest.layoutConfig.minWidthPx.takeIf { it > 0 } ?: 1280,
                    manifest.layoutConfig.minHeightPx.takeIf { it > 0 } ?: 720,
                )
            } else Row(Modifier.fillMaxSize().clipToBounds()) {
                Box(Modifier.weight(65f).fillMaxHeight().clipToBounds().testTag("three-zone-main")) { PrimaryAdRegion(vm, Modifier.fillMaxSize(), item, playbackOffset, preview, emptyPlaybackMessage) }
                Column(Modifier.weight(35f).fillMax…10689 tokens truncated…ion = destination })
                        }
                        Spacer(Modifier.weight(1f))
                        TechnicianCard(containerColor = PanelRaised) {
                            Text("SCREEN STATUS", color = Muted, fontSize = 10.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.8.sp)
                            Spacer(Modifier.height(7.dp))
                            Text(if (vm.isPaired) "Ready" else "Setup needed", color = if (vm.isPaired) Color(0xFF71D6A0) else Color(0xFFFFC46B), fontSize = 17.sp, fontWeight = FontWeight.Bold)
                            Text(
                                when {
                                    apiOk -> "OORO service reachable"
                                    !subscriptions.diagnostics -> "Live status available in Overview"
                                    apiChecked -> "Service unavailable"
                                    else -> "Live status not checked"
                                },
                                color = Muted,
                                fontSize = 11.sp
                            )
                        }
                    }
                    Column(Modifier.weight(1f).fillMaxHeight()) {
                        TechnicianSectionBody(section, vm, manifest, d, currentCreative, apiOk, network, location, locationState, locationMessage, onRequestLocation, onOpenAppSettings, presentationPreference, onPresentationPreferenceChanged, mapTilesRendered, mapTileError, storage, agentInstalled) { repairCode = ""; repairCodeError = null; repairCodeDialog = true }
                    }
                }
            } else {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    TechnicianSection.values().forEach { destination ->
                        TechnicianNavItem(destination, selected = section == destination, onClick = { section = destination }, compact = true, modifier = Modifier.weight(1f))
                    }
                }
                Spacer(Modifier.height(10.dp))
                Box(Modifier.weight(1f).fillMaxWidth()) { TechnicianSectionBody(section, vm, manifest, d, currentCreative, apiOk, network, location, locationState, locationMessage, onRequestLocation, onOpenAppSettings, presentationPreference, onPresentationPreferenceChanged, mapTilesRendered, mapTileError, storage, agentInstalled) { repairCode = ""; repairCodeError = null; repairCodeDialog = true } }
            }
        }
    }
    if (repairCodeDialog) AlertDialog(
        onDismissRequest = { repairCodeDialog = false },
        title = { Text("Repair screen") },
        text = { Column { Text("Enter the OORO technician code to continue repair."); Spacer(Modifier.height(12.dp)); OutlinedTextField(repairCode, { repairCode = it.take(32); repairCodeError = null }, label = { Text("OORO code") }, singleLine = true, isError = repairCodeError != null); repairCodeError?.let { Text(it, color = Color(0xFFFF6B6B), fontSize = 12.sp) } } },
        confirmButton = { TextButton(onClick = { if (isRepairAccessCode(repairCode)) { repairCodeDialog = false; vm.beginRepair() } else repairCodeError = "Incorrect OORO technician code." }) { Text("Continue") } },
        dismissButton = { TextButton(onClick = { repairCodeDialog = false }) { Text("Cancel") } }
    )
}

@Composable private fun TechnicianNavItem(section: TechnicianSection, selected: Boolean, onClick: () -> Unit, compact: Boolean = false, modifier: Modifier = Modifier) {
    val code = when (section) {
        TechnicianSection.OVERVIEW -> "01"
        TechnicianSection.PLAYBACK -> "02"
        TechnicianSection.PRESENTATION -> "03"
        TechnicianSection.SETTINGS -> "04"
    }
    Surface(onClick = onClick, color = if (selected) Color(0xFF211F14) else Color(0xFF11161C), shape = RoundedCornerShape(13.dp), border = BorderStroke(1.dp, if (selected) Color(0xFF5A4C0A) else Color(0xFF1D252D)), modifier = modifier.heightIn(min = if (compact) 50.dp else 62.dp).semantics { contentDescription = "${section.title} section" }) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Box(Modifier.size(if (compact) 26.dp else 32.dp).clip(RoundedCornerShape(9.dp)).background(if (selected) Yellow else Color(0xFF222A32)), contentAlignment = Alignment.Center) {
                Text(code, color = if (selected) Color(0xFF17191B) else Muted, fontSize = if (compact) 8.sp else 9.sp, fontWeight = FontWeight.Bold)
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.Center) {
                Text(section.title, color = if (selected) Yellow else Color.White, fontSize = if (compact) 10.sp else 13.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
                if (!compact) Text(section.subtitle, color = Muted, fontSize = 9.sp, maxLines = 1)
            }
        }
    }
}

@Composable private fun TechnicianSectionBody(
    section: TechnicianSection,
    vm: ScreenViewModel,
    manifest: DeviceManifest?,
    diagnostics: DiagnosticsState,
    currentCreative: ManifestItem?,
    apiOk: Boolean,
    network: DeviceNetworkInfo,
    location: LocationDiagnostics,
    permissionState: OptionalLocationState,
    permissionMessage: String?,
    onRequestLocation: () -> Unit,
    onOpenAppSettings: () -> Unit,
    presentationPreference: PresentationPreference,
    onPresentationPreferenceChanged: (PresentationPreference) -> Unit,
    mapTilesRendered: Boolean,
    mapTileError: String?,
    storage: Triple<Long, Long, Long>,
    agentInstalled: Boolean,
    onRepair: () -> Unit
) {
    val context = LocalContext.current
    val sectionScrollState = rememberScrollState()
    var thermalSensors by remember { mutableStateOf<List<String>>(emptyList()) }
    LaunchedEffect(Unit) { thermalSensors = withContext(Dispatchers.IO) { readThermalSensors() } }
    LaunchedEffect(section) { sectionScrollState.scrollTo(0) }
    Column(Modifier.fillMaxSize().verticalScroll(sectionScrollState), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom) {
            Column(Modifier.weight(1f)) {
                Text(section.title.uppercase(), color = Color.White, fontSize = 24.sp, fontWeight = FontWeight.Bold)
                Text(section.subtitle, color = Color(0xFF9AA4AE), fontSize = 13.sp)
            }
        }
        when (section) {
            TechnicianSection.OVERVIEW -> {
                val offlineAuthorized = vm.isOfflineAuthorizationValid()
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    TechnicianMetric("PAIRING", if (vm.isPaired) "Connected" else "Setup needed", vm.screenId, vm.isPaired, Modifier.weight(1f))
                    TechnicianMetric("NETWORK", if (network.internet) network.type else "Offline", network.ip ?: "No local address", network.internet, Modifier.weight(1f))
                    TechnicianMetric("OORO API", when { apiOk -> "Reachable"; diagnostics.probe != null -> "Unavailable"; else -> "Not checked" }, diagnostics.probe?.httpStatus?.let { "HTTP $it" } ?: "Run a check", apiOk, Modifier.weight(1f))
                    TechnicianMetric("PROOF QUEUE", diagnostics.proofQueued.toString(), if (diagnostics.proofQueued == 0) "All caught up" else "Waiting to sync", diagnostics.proofQueued == 0, Modifier.weight(1f))
                }
                TechnicianCard(containerColor = PanelRaised) {
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                        Box(Modifier.size(52.dp).clip(RoundedCornerShape(13.dp)).background(Color(0xFF302B16)), contentAlignment = Alignment.Center) {
                            Text(if (currentCreative != null) "PLAY" else "AD", color = Yellow, fontSize = 10.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 0.5.sp)
                        }
                        Column(Modifier.weight(1f)) {
                            Text("CURRENTLY ON SCREEN", color = Yellow, fontSize = 10.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.9.sp)
                            Text(currentCreative?.creativeId ?: "No active creative", color = Color.White, fontSize = 19.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
                            Text(if (currentCreative != null) "Main advertising slot" else if (diagnostics.verifiedAssets > 0) "Verified local media is available" else "Waiting for eligible content", color = Muted, fontSize = 12.sp)
                        }
                        StatusChip(if (currentCreative != null) "PLAYING" else "STANDBY", if (currentCreative != null) Color(0xFF71D6A0) else Color(0xFFFFC46B))
                    }
                }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    TechnicianMetric("OFFLINE MEDIA", if (offlineAuthorized && diagnostics.verifiedAssets > 0) "Authorized" else "Unavailable", "${diagnostics.verifiedAssets} verified · ${diagnostics.missingAssets} missing", offlineAuthorized && diagnostics.verifiedAssets > 0, Modifier.weight(1f))
                    TechnicianMetric("LAST SYNC", relativeTime(diagnostics.manifestLastSyncAt), "Heartbeat ${relativeTime(diagnostics.heartbeatLastSuccessAt)}", diagnostics.heartbeatLastSuccessAt != null, Modifier.weight(1f))
                }
                diagnostics.lastManifestAttempt?.let { attempt ->
                    TechnicianCard {
                        Text("LAST MANIFEST ATTEMPT", color = Yellow, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                        TechnicianLine("Attempt", "${relativeTime(attempt.attemptedAtMillis)} · ${attempt.failureClass}")
                        TechnicianLine("Failure stage", attempt.failureStage)
                        TechnicianLine("Android validated", attempt.androidNetworkValidated?.toString() ?: "Unknown")
                        if (attempt.exceptionClass != null) TechnicianLine("Exception class", attempt.exceptionClass)
                        if (attempt.failureDetail != null) TechnicianLine("Failure detail", attempt.failureDetail)
                        TechnicianLine("HTTP response", attempt.httpStatus?.toString() ?: "No response")
                        TechnicianLine("Content type", attempt.contentType ?: "Unavailable")
                        TechnicianLine("Client request ID", attempt.clientRequestId)
                        TechnicianLine("Server request ID", attempt.requestId ?: "Unavailable")
                        TechnicianLine("Server instance", attempt.serverInstanceId ?: "Unavailable")
                        TechnicianLine("Trusted time", attempt.trustedTimeResult)
                        if (attempt.authenticatedServerTimeUtc != null) TechnicianLine("Server UTC", attempt.authenticatedServerTimeUtc)
                        if (attempt.expectedServerTimeUtc != null) TechnicianLine("Expected UTC", attempt.expectedServerTimeUtc)
                        if (attempt.rollbackDeltaMillis != null) TechnicianLine("Time delta (ms)", attempt.rollbackDeltaMillis.toString())
                        TechnicianLine("Manifest", attempt.manifestVersion?.toString() ?: "Not parsed")
                        TechnicianLine("Items", attempt.manifestItemCount?.toString() ?: "Not parsed")
                    }
                }
                if (diagnostics.probe != null && !apiOk) TechnicianNotice("Offline mode", "The player keeps using locally verified content while its authorization remains valid. Network recovery does not erase pairing or cached media.", Color(0xFFFFC46B))
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    TextButton(onClick = { vm.runDiagnostics() }, enabled = !diagnostics.running, modifier = Modifier.heightIn(min = 48.dp)) { Text("Refresh device status", color = Yellow) }
                    if (diagnostics.running) Text("Checking connection…", color = Muted, fontSize = 12.sp)
                }
            }
            TechnicianSection.PLAYBACK -> {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    TechnicianCard(Modifier.weight(1.1f)) {
                        Text("PLAYBACK STATUS", color = Yellow, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                        Spacer(Modifier.height(10.dp))
                        Text(if (currentCreative != null) "Playing" else "Standby", color = Color.White, fontSize = 22.sp, fontWeight = FontWeight.SemiBold)
                        TechnicianLine("Current creative", currentCreative?.creativeId ?: "—")
                        TechnicianLine("Manifest", manifest?.version?.toString() ?: vm.manifestVersion)
                        TechnicianLine("Authorization", manifest?.validUntil?.toString() ?: "Unavailable")
                        TechnicianLine("Verified assets", diagnostics.verifiedAssets.toString())
                        TechnicianLine("Missing assets", diagnostics.missingAssets.toString())
                    }
                    TechnicianCard(Modifier.weight(1f)) {
                        Text("SLOT STATUS", color = Yellow, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                        Spacer(Modifier.height(10.dp))
                        TechnicianLine("Main ad", if (currentCreative != null) "Active" else if (diagnostics.verifiedAssets > 0) "Cached" else "Waiting")
                        TechnicianLine("Sponsored slot", when { manifest?.sponsoredItem == null -> "Neutral fallback"; else -> "Manifest assigned" })
                        TechnicianLine("Cached playlist", "${diagnostics.verifiedAssets} verified assets")
                        TechnicianLine("Last manifest sync", relativeTime(diagnostics.manifestLastSyncAt))
                        TechnicianLine("Authorization rule", "Playback stops at expiry")
                    }
                }
                if (diagnostics.missingAssets > 0) TechnicianNotice("Some media is unavailable", "${diagnostics.missingAssets} manifest asset(s) failed local verification. The player will skip assets that are not verified.", Color(0xFFFFC46B))
                if (diagnostics.proofQueued > 0) TechnicianNotice("Proofs waiting to sync", "${diagnostics.proofQueued} genuine playback event(s) are queued. They remain local until the service acknowledges them.", Color(0xFFFFC46B))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = { vm.runDiagnostics() }, enabled = !diagnostics.running, modifier = Modifier.heightIn(min = 48.dp)) { Text("VERIFY CACHE") }
                    OutlinedButton(onClick = { vm.retryQueue() }, enabled = diagnostics.proofQueued > 0, modifier = Modifier.heightIn(min = 48.dp)) { Text("RETRY PROOF SYNC") }
                }
                Text("Technician preview is informational only. It does not generate playback or proof events.", color = Color(0xFF9AA4AE), fontSize = 12.sp)
            }
            TechnicianSection.PRESENTATION -> {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
                    TechnicianLayoutPreview(Modifier.weight(1f))
                    TechnicianCard(Modifier.weight(1f)) {
                        Text("PRESENTATION MODE", color = Yellow, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                        Spacer(Modifier.height(8.dp))
                        Text("${presentationPreference.name}", color = Color.White, fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
                        Spacer(Modifier.height(10.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            if (presentationPreference == PresentationPreference.AUTO_FROM_MANIFEST) Button(onClick = { onPresentationPreferenceChanged(PresentationPreference.AUTO_FROM_MANIFEST) }, modifier = Modifier.heightIn(min = 48.dp)) { Text("AUTO · ACTIVE") }
                            else OutlinedButton(onClick = { onPresentationPreferenceChanged(PresentationPreference.AUTO_FROM_MANIFEST) }, modifier = Modifier.heightIn(min = 48.dp)) { Text("AUTO") }
                            if (presentationPreference == PresentationPreference.OORO_V3_PRESENTATION) Button(onClick = { onPresentationPreferenceChanged(PresentationPreference.OORO_V3_PRESENTATION) }, modifier = Modifier.heightIn(min = 48.dp)) { Text("OORO V3 · ACTIVE") }
                            else OutlinedButton(onClick = { onPresentationPreferenceChanged(PresentationPreference.OORO_V3_PRESENTATION) }, modifier = Modifier.heightIn(min = 48.dp)) { Text("OORO V3") }
                        }
                        Spacer(Modifier.height(8.dp))
                        Text("This device-local choice changes presentation geometry only. The server controls creative authorization, campaign state, quota and proof attribution.", color = Color(0xFFB6C0CA), fontSize = 13.sp)
                    }
                }
                TechnicianCard {
                    Text("CURRENT CONTRACT", color = Yellow, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                    TechnicianLine("Manifest layout", manifest?.layout?.name ?: "Not available")
                    TechnicianLine("Manifest contract", manifest?.layoutContractVersion?.toString() ?: "Not available")
                    TechnicianLine("Main / sponsored", "85% / 15% of advertising column in V3")
                    TechnicianLine("QR / navigation", "Each occupies half of the 20% sidebar")
                    Text("An approved sponsored item is shown only when authorized by the manifest. Otherwise, the player uses a neutral placeholder. Split layout keeps its existing geometry.", color = Color(0xFF9AA4AE), fontSize = 12.sp, modifier = Modifier.padding(top = 8.dp))
                }
            }
            TechnicianSection.SETTINGS -> {
                TechnicianCard {
                    Text("OPTIONAL LOCATION ACCESS", color = Yellow, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                    Spacer(Modifier.height(6.dp))
                    Text(permissionState.label(), color = Color.White, fontSize = 18.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.semantics { contentDescription = "Location permission status: ${permissionState.label()}" })
                    Text("Location is used for live screen location reporting. Pairing, advertising playback, cached content and proofs work without it.", color = Color(0xFFB6C0CA), fontSize = 13.sp, modifier = Modifier.padding(top = 5.dp))
                    permissionMessage?.let { Text(it, color = Color(0xFFFFC46B), fontSize = 12.sp, modifier = Modifier.padding(top = 5.dp)) }
                    Spacer(Modifier.height(8.dp))
                    when (permissionState) {
                        OptionalLocationState.GRANTED -> Text("Location permission is currently allowed by Android.", color = Color(0xFF7CE0A2), fontSize = 12.sp)
                        OptionalLocationState.UNAVAILABLE -> Text("This board reports no supported location feature.", color = Color(0xFF9AA4AE), fontSize = 12.sp)
                        OptionalLocationState.NOT_REQUESTED -> OutlinedButton(onClick = onRequestLocation, modifier = Modifier.heightIn(min = 48.dp).semantics { contentDescription = "Request optional location permission" }) { Text("ALLOW LOCATION", color = Yellow) }
                        OptionalLocationState.DENIED -> OutlinedButton(onClick = onRequestLocation, modifier = Modifier.heightIn(min = 48.dp).semantics { contentDescription = "Request optional location permission again" }) { Text("TRY LOCATION AGAIN", color = Yellow) }
                        OptionalLocationState.PERMANENTLY_DENIED -> OutlinedButton(onClick = onOpenAppSettings, modifier = Modifier.heightIn(min = 48.dp).semantics { contentDescription = "Open Android app settings to allow location" }) { Text("OPEN ANDROID APP SETTINGS", color = Yellow) }
                    }
                    TechnicianLine("GPS provider", if (location.gps) "Enabled" else "Disabled")
                    TechnicianLine("Network provider", if (location.network) "Enabled" else "Disabled")
                }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    TechnicianCard(Modifier.weight(1f)) {
                        Text("NETWORK & API", color = Yellow, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                        TechnicianLine("Transport", network.type)
                        TechnicianLine("Internet", if (network.internet) "Available" else "Unavailable")
                        TechnicianLine("API", if (apiOk) "Connected" else diagnostics.lastDiagnosis ?: "Not checked")
                        TechnicianLine("Last heartbeat", relativeTime(diagnostics.heartbeatLastSuccessAt))
                        TechnicianLine("Map tiles", if (mapTilesRendered) "Rendered" else mapTileError ?: "No active map render")
                    }
                    TechnicianCard(Modifier.weight(1f)) {
                        Text("STORAGE & DEVICE", color = Yellow, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                        TechnicianLine("Cache size", "${storage.third / (1024 * 1024)} MB")
                        TechnicianLine("Free app storage", "${storage.second / (1024 * 1024)} MB")
                        TechnicianLine("Screen Player", "${BuildConfig.VERSION_NAME} · ${BuildConfig.VERSION_CODE}")
                        TechnicianLine("Backend", backendEnvironment())
                        TechnicianLine("Mock backend", if (BuildConfig.USE_MOCK_BACKEND) "Enabled" else "Disabled")
                        TechnicianLine("DeviceOS Agent", if (agentInstalled) "Installed" else "Not detected")
                        Text("THERMAL SENSORS", color = Color(0xFF9AA4AE), fontSize = 10.sp, fontWeight = FontWeight.Bold, modifier = Modifier.padding(top = 7.dp))
                        if (thermalSensors.isEmpty()) Text("No readable system sensors", color = Color(0xFFB6C0CA), fontSize = 11.sp)
                        else thermalSensors.forEach { Text(it, color = Color(0xFFB6C0CA), fontSize = 11.sp, maxLines = 1) }
                        Text("Sensor values are informational. Manufacturer safe limits are unknown here; this is not a safety certification.", color = Color(0xFFFFC46B), fontSize = 11.sp, modifier = Modifier.padding(top = 3.dp))
                    }
                }
                TechnicianCard {
                    Text("PAIRING & RECOVERY", color = Yellow, fontSize = 12.sp, fontWeight = FontWeight.Bold, modifier = Modifier.semantics { contentDescription = "Pairing and recovery controls" })
                    TechnicianLine("Device", vm.deviceId)
                    TechnicianLine("Screen", if (vm.isPaired) vm.screenId else "Not paired")
                    Text("Reconnect and repair are separate actions. Repair keeps its existing technician-code gate; this dashboard will not replace the screen identity automatically.", color = Color(0xFFB6C0CA), fontSize = 12.sp, modifier = Modifier.padding(top = 6.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(top = 8.dp)) {
                        OutlinedButton(onClick = { vm.runDiagnostics() }, enabled = !diagnostics.running, modifier = Modifier.heightIn(min = 48.dp)) { Text("RUN DIAGNOSTICS") }
                        OutlinedButton(onClick = { val clip = android.content.ClipData.newPlainText("OORO diagnostic", vm.diagnosticReport()); context.getSystemService(android.content.ClipboardManager::class.java)?.setPrimaryClip(clip) }, modifier = Modifier.heightIn(min = 48.dp)) { Text("COPY REPORT") }
                        Button(onClick = onRepair, modifier = Modifier.heightIn(min = 48.dp)) { Text("REPAIR…") }
                    }
                }
            }
        }
    }
}

@Composable private fun TechnicianCard(modifier: Modifier = Modifier, containerColor: Color = Panel, content: @Composable ColumnScope.() -> Unit) {
    Card(colors = CardDefaults.cardColors(containerColor = containerColor), shape = RoundedCornerShape(17.dp), border = BorderStroke(1.dp, Color(0xFF222A32)), modifier = modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp), content = content)
    }
}

@Composable private fun StatusChip(label: String, accent: Color) {
    Surface(color = accent.copy(alpha = 0.12f), shape = RoundedCornerShape(50), border = BorderStroke(1.dp, accent.copy(alpha = 0.36f))) {
        Row(Modifier.padding(horizontal = 10.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Box(Modifier.size(6.dp).clip(RoundedCornerShape(50)).background(accent))
            Text(label, color = accent, fontSize = 9.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.6.sp, maxLines = 1)
        }
    }
}

@Composable private fun SetupStep(number: String, label: String) {
    Surface(color = Color(0xFF11161C), shape = RoundedCornerShape(10.dp), border = BorderStroke(1.dp, Color(0xFF242C34))) {
        Row(Modifier.padding(horizontal = 9.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(7.dp)) {
            Text(number, color = Yellow, fontSize = 9.sp, fontWeight = FontWeight.Bold)
            Text(label, color = Muted, fontSize = 10.sp, maxLines = 1)
        }
    }
}

@Composable private fun SetupMessage(message: String) {
    val error = message.contains("failed", true) || message.contains("invalid", true) || message.contains("unable", true)
    Surface(color = (if (error) Color(0xFFFFC46B) else Color(0xFF71D6A0)).copy(alpha = 0.10f), shape = RoundedCornerShape(10.dp), modifier = Modifier.fillMaxWidth().padding(top = 10.dp)) {
        Text(message, color = if (error) Color(0xFFFFC46B) else Color(0xFF71D6A0), fontSize = 12.sp, lineHeight = 17.sp, modifier = Modifier.padding(11.dp))
    }
}

@Composable private fun TechnicianMetric(title: String, value: String, detail: String, healthy: Boolean, modifier: Modifier = Modifier) {
    TechnicianCard(modifier) {
        Text(title, color = Color(0xFF9AA4AE), fontSize = 10.sp, fontWeight = FontWeight.Bold, maxLines = 1)
        Text(value, color = if (healthy) Color.White else Color(0xFFFFC46B), fontSize = 17.sp, fontWeight = FontWeight.Bold, maxLines = 1)
        Text(detail, color = Color(0xFF9AA4AE), fontSize = 11.sp, maxLines = 1)
    }
}

@Composable private fun TechnicianLine(label: String, value: String) {
    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
        Text(label, color = Color(0xFF9AA4AE), fontSize = 12.sp, modifier = Modifier.weight(1f))
        Text(value, color = Color.White, fontSize = 12.sp, modifier = Modifier.weight(1f), maxLines = 2)
    }
}

@Composable private fun TechnicianNotice(title: String, message: String, accent: Color) {
    TechnicianCard {
        Text(title, color = accent, fontSize = 14.sp, fontWeight = FontWeight.Bold)
        Text(message, color = Color(0xFFB6C0CA), fontSize = 12.sp)
    }
}

@Composable private fun TechnicianLayoutPreview(modifier: Modifier = Modifier) {
    TechnicianCard(modifier) {
        Text("V3 PRESENTATION PREVIEW", color = Yellow, fontSize = 12.sp, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(8.dp))
        Row(Modifier.fillMaxWidth().height(230.dp).clip(RoundedCornerShape(10.dp)).background(Color(0xFF050607)).padding(8.dp)) {
            Column(Modifier.weight(0.8f).fillMaxHeight().padding(end = 5.dp)) {
                Box(Modifier.weight(0.85f).fillMaxWidth().clip(RoundedCornerShape(6.dp)).background(Color(0xFF252B32)), contentAlignment = Alignment.Center) {
                    Text("MAIN AD\nFIT / CONTAIN", color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.Bold, textAlign = androidx.compose.ui.text.style.TextAlign.Center)
                }
                Spacer(Modifier.height(5.dp))
                Box(Modifier.weight(0.15f).fillMaxWidth().clip(RoundedCornerShape(5.dp)).background(Color(0xFF3D3514)), contentAlignment = Alignment.Center) {
                    Text("SPONSORED · AUTHORIZED OR NEUTRAL", color = Yellow, fontSize = 9.sp, maxLines = 1)
                }
            }
            Column(Modifier.weight(0.2f).fillMaxHeight(), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                Box(Modifier.weight(0.5f).fillMaxWidth().clip(RoundedCornerShape(6.dp)).background(Color(0xFF222830)), contentAlignment = Alignment.Center) { Text("QR / OFFER", color = Color.White, fontSize = 10.sp) }
                Box(Modifier.weight(0.5f).fillMaxWidth().clip(RoundedCornerShape(6.dp)).background(Color(0xFF1B252B)), contentAlignment = Alignment.Center) { Text("MAP / NAV", color = Color.White, fontSize = 10.sp) }
            }
        }
        Text("80% advertising column · 20% combined sidebar · no news ticker", color = Color(0xFFB6C0CA), fontSize = 11.sp)
    }
}

private fun OptionalLocationState.label(): String = when (this) {
    OptionalLocationState.GRANTED -> "Allowed"
    OptionalLocationState.NOT_REQUESTED -> "Not requested"
    OptionalLocationState.DENIED -> "Not granted"
    OptionalLocationState.PERMANENTLY_DENIED -> "Blocked by Android settings"
    OptionalLocationState.UNAVAILABLE -> "Unavailable on this device"
}

private fun readThermalSensors(): List<String> = runCatching {
    File("/sys/class/thermal").listFiles().orEmpty()
        .filter { it.name.startsWith("thermal_zone") }
        .take(16)
        .mapNotNull { zone ->
            val type = runCatching { File(zone, "type").readText().trim() }.getOrNull()?.takeIf(String::isNotBlank) ?: zone.name
            val raw = runCatching { File(zone, "temp").readText().trim().toLong() }.getOrNull() ?: return@mapNotNull null
            val celsius = if (kotlin.math.abs(raw) >= 1_000L) raw / 1_000.0 else raw.toDouble()
            "$type · ${"%.1f".format(java.util.Locale.ROOT, celsius)} °C"
        }
}.getOrDefault(emptyList())

@Composable private fun Section(title: String, content: @Composable ColumnScope.() -> Unit) { Card(colors = CardDefaults.cardColors(containerColor = Panel), shape = RoundedCornerShape(10.dp), modifier = Modifier.fillMaxWidth()) { Column(Modifier.padding(14.dp), content = { Text(title, color = Yellow, fontSize = 13.sp, fontWeight = FontWeight.Bold); Spacer(Modifier.height(6.dp)); content() }) } }
@Composable private fun StatusCard(title: String, value: String, color: Color) { Card(colors = CardDefaults.cardColors(containerColor = Panel), modifier = Modifier.fillMaxWidth()) { Column(Modifier.padding(14.dp)) { Text(title, color = Yellow, fontSize = 12.sp); Text(value, color = color, fontSize = 20.sp, fontWeight = FontWeight.Bold) } } }
@Composable private fun Line(label: String, value: String) { Row(Modifier.fillMaxWidth().padding(vertical = 2.dp), horizontalArrangement = Arrangement.SpaceBetween) { Text(label, color = Color.LightGray, fontSize = 13.sp); Text(value, color = Color.White, fontSize = 13.sp) } }
@Composable private fun StatusText(label: String, value: String, ok: Boolean) { Column { Text(label, color = Color.Gray, fontSize = 10.sp); Text(value, color = if (ok) Color(0xFF63D68A) else Color(0xFFFFB74D), fontSize = 12.sp) } }
private fun passFail(value: Boolean?) = when (value) { true -> "PASS"; false -> "FAIL"; null -> "N/A" }
