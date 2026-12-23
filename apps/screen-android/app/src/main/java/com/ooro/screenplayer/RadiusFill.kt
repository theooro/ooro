package com.ooro.screenplayer

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.location.LocationManager
import android.os.SystemClock
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalView
import androidx.core.content.ContextCompat
import com.ooro.screenplayer.api.HttpDeviceApi
import com.ooro.screenplayer.model.DeviceCredentials
import com.ooro.screenplayer.model.DeviceManifest
import com.ooro.screenplayer.player.downloadVerifiedAsset
import com.ooro.screenplayer.player.isVerifiedCachedAsset
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONObject
import java.io.File
import java.time.Instant
import java.util.UUID
import kotlin.math.*

internal data class RadiusFix(val lat: Double, val lon: Double, val accuracy: Double, val elapsed: Long) {
    fun json(now: Instant, tick: Long) = JSONObject().put("latitude", lat).put("longitude", lon)
        .put("source", "GNSS").put("accuracyMeters", accuracy).put("occurredAt", now.minusMillis(tick - elapsed).toString())
}

internal data class RadiusFence(val lat: Double, val lon: Double, val radius: Double,
    val maxAgeMs: Long, val maxAccuracy: Double, val entryMargin: Double) {
    fun allows(fix: RadiusFix?, tick: Long, entering: Boolean): Boolean {
        if (fix == null || fix.elapsed <= 0 || tick - fix.elapsed !in 0..maxAgeMs ||
            fix.accuracy <= 0 || fix.accuracy > maxAccuracy || entryMargin < 0) return false
        val h = sin(Math.toRadians(lat - fix.lat) / 2).pow(2) +
            cos(Math.toRadians(lat)) * cos(Math.toRadians(fix.lat)) * sin(Math.toRadians(lon - fix.lon) / 2).pow(2)
        val distance = 12742000 * asin(sqrt(h.coerceIn(0.0, 1.0)))
        return distance + fix.accuracy + (if (entering) entryMargin else 0.0) < radius
    }
}

@Suppress("DEPRECATION")
private fun screenGnss(context: Context): RadiusFix? {
    if (ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) return null
    val manager = context.getSystemService(LocationManager::class.java) ?: return null
    if (!manager.isProviderEnabled(LocationManager.GPS_PROVIDER)) return null
    val value = manager.getLastKnownLocation(LocationManager.GPS_PROVIDER) ?: return null
    if (value.provider != LocationManager.GPS_PROVIDER || value.isFromMockProvider || !value.hasAccuracy()) return null
    return RadiusFix(value.latitude, value.longitude, value.accuracy.toDouble(), value.elapsedRealtimeNanos / 1_000_000)
}

internal class RadiusClient(private val context: Context, private val api: HttpDeviceApi?,
    private val credentials: () -> DeviceCredentials?, private val fix: () -> RadiusFix? = { screenGnss(context) },
    val clock: (DeviceManifest) -> Instant?) {
    private val pending = context.getSharedPreferences("radius_proofs_v1", Context.MODE_PRIVATE)
    private val lock = Mutex()

    // Keep one outstanding completion per display. A lost acknowledgement cannot
    // cause another debit or allow a second play before reconciliation.
    suspend fun retry(): Boolean = lock.withLock {
        val device = credentials() ?: return false
        val raw = pending.getString(device.screenId, null) ?: return true
        try {
            val proof = JSONObject(raw)
            val ack = api?.radius(device.token, "proof", proof) ?: return false
            if (ack.optString("eventId") != proof.getString("eventId") ||
                ack.optString("permitId") != proof.getString("permitId")) return false
            if (ack.optString("rejected") == "PERMIT_EXPIRED") {
                // Retain the refused completion for review, without keeping precise location.
                proof.remove("gps")
                proof.put("rejected", "PERMIT_EXPIRED")
                return withContext(Dispatchers.IO) {
                    pending.edit().putString("rejected-" + proof.getString("eventId"), proof.toString())
                        .remove(device.screenId).commit()
                }
            }
            if (!ack.optBoolean("duplicate") && ack.optLong("chargedPaise") <= 0) return false
            withContext(Dispatchers.IO) { pending.edit().remove(device.screenId).commit() }
        } catch (e: CancellationException) { throw e } catch (_: Exception) { false }
    }

    suspend fun play(m: DeviceManifest, visible: () -> Boolean, show: (Bitmap) -> Unit, drawn: () -> Boolean) {
        val device = credentials()?.takeIf { it.screenId == m.screenId } ?: return
        val now = clock(m) ?: return
        val first = fix() ?: return
        val tick = SystemClock.elapsedRealtime()
        if (tick - first.elapsed !in 0..120000 || first.accuracy <= 0) return
        val p = api?.radius(device.token, "permit", JSONObject().put("requestId", UUID.randomUUID().toString())
            .put("manifestVersion", m.version).put("policyVersion", m.radiusPolicy).put("gps", first.json(now, tick))) ?: return
        if (p.optBoolean("fallback")) return
        require(p.getInt("version") == 1 && p.getLong("manifestVersion") == m.version && p.getInt("policyVersion") == m.radiusPolicy &&
            p.getString("displayId") == m.screenId && p.getString("zone") == "RADIUS_FILL" &&
            p.getString("allocation") == "EMPTY_PRIMARY_ONLY" && p.getString("type") == "IMAGE")
        val fence = RadiusFence(p.getDouble("latitude"), p.getDouble("longitude"), p.getDouble("radiusMeters"),
            p.getLong("maxAgeSeconds") * 1000, p.getDouble("maxAccuracyMeters"), p.getDouble("entryMarginMeters"))
        val issued = Instant.parse(p.getString("issuedAt"))
        val expires = minOf(Instant.parse(p.getString("expiresAt")), Instant.parse(p.getString("endsAt")), m.validUntil ?: return)
        val duration = p.getInt("durationSeconds").also { require(it in 1..120) } * 1000L
        val checksum = p.getString("checksum")
        val url = p.getString("url")
        require(checksum.matches(Regex("[a-fA-F0-9]{64}")) && url.startsWith("https://"))
        val image = withContext(Dispatchers.IO) {
            val target = File(context.cacheDir, "radius-image")
            if (!isVerifiedCachedAsset(target, checksum)) {
                downloadVerifiedAsset(url, File(context.cacheDir, "radius-part"), target, checksum, 16L * 1024 * 1024)
            }
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(target.path, bounds)
            require(bounds.outWidth > 0 && bounds.outHeight > 0 && bounds.outWidth.toLong() * bounds.outHeight <= 8_388_608)
            requireNotNull(BitmapFactory.decodeFile(target.path))
        }
        val start = clock(m) ?: return
        if (!visible() || start < issued || start < Instant.parse(p.getString("startsAt")) ||
            start.plusMillis(duration) >= expires || !fence.allows(fix(), SystemClock.elapsedRealtime(), true)) return
        show(image)
        var began: Long? = null
        while (currentCoroutineContext().isActive && visible()) {
            val current = clock(m) ?: return
            val location = fix() ?: return
            val elapsed = SystemClock.elapsedRealtime()
            if (current >= expires || !fence.allows(location, elapsed, false)) return
            if (drawn() && began == null) began = elapsed
            if (began != null && elapsed - began >= duration) {
                if (current.minusMillis(elapsed - location.elapsed) < issued) return
                val proof = JSONObject().put("permitId", p.getString("permitId")).put("eventId", UUID.randomUUID().toString())
                    .put("creativeId", p.getString("creativeId")).put("checksum", checksum).put("zone", "RADIUS_FILL")
                    .put("manifestVersion", m.version).put("bookingId", p.getString("bookingId"))
                    .put("completedAt", current.toString()).put("durationMs", duration).put("gps", location.json(current, elapsed))
                withContext(Dispatchers.IO + NonCancellable) {
                    check(pending.edit().putString(device.screenId, proof.toString()).commit())
                }
                return
            }
            delay(200)
        }
    }
}

@Composable
internal fun RadiusFill(client: RadiusClient, manifest: DeviceManifest) {
    val view = LocalView.current
    // Request fresh fixes only while a compatible empty slot is on screen.
    // Never substitute network positions or the driver's phone for screen GNSS.
    DisposableEffect(view) {
        val manager = view.context.getSystemService(LocationManager::class.java)
        val listener = com.ooro.screenplayer.location.createLocationListener { }
        if (ContextCompat.checkSelfPermission(view.context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
            runCatching { manager?.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000L, 0f, listener, android.os.Looper.getMainLooper()) }
        }
        onDispose { runCatching { manager?.removeUpdates(listener) } }
    }
    val drawnFrame = remember(manifest) { java.util.concurrent.atomic.AtomicBoolean() }
    var frame by remember(manifest) { mutableStateOf<Bitmap?>(null) }
    LaunchedEffect(client, manifest) {
        var backoff = 2000L
        while (isActive) {
            drawnFrame.set(false)
            val visible = { view.isShown && view.hasWindowFocus() && view.display?.state == android.view.Display.STATE_ON }
            try {
                if (visible() && client.retry()) {
                    client.play(manifest, visible, { frame = it }, { drawnFrame.get() })
                    backoff = if (drawnFrame.get()) 2000L else 15000L
                } else backoff = (backoff * 2).coerceAtMost(60000L)
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) { backoff = (backoff * 2).coerceAtMost(60000L) }
            finally { frame = null }
            if (drawnFrame.get()) client.retry()
            delay(backoff)
        }
    }
    frame?.let { Image(it.asImageBitmap(), "OORO local creative", Modifier.fillMaxSize().background(Color.Black).drawWithContent {
        drawContent()
        drawnFrame.set(true)
    }) }
}
