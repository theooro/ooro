package com.ooro.screenplayer.pulse

import android.content.Context
import android.location.Location
import android.location.LocationManager
import android.os.SystemClock
import android.provider.Settings
import androidx.room.withTransaction
import com.ooro.screenplayer.BuildConfig
import com.ooro.screenplayer.api.DeviceApi
import com.ooro.screenplayer.data.OoroDatabase
import com.ooro.screenplayer.data.ScreenPulseEntity
import com.ooro.screenplayer.model.DeviceCredentials
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.util.UUID

internal data class ScreenPulseBinding(val screenId: String, val producerId: String, val dutyId: String, val shiftId: String, val consentVersion: Int, val expiresElapsed: Long)

/** Permission disappears on process death/reboot. Server time is used only for a bounded monotonic TTL. */
internal object ScreenPulseAuthorization {
    private var binding: ScreenPulseBinding? = null
    private var localConsentGeneration = 0L
    private var localWithdrawalActive = false
    @Synchronized fun current(elapsed: Long): ScreenPulseBinding? = binding?.takeIf { elapsed in 0 until it.expiresElapsed }
    @Synchronized fun install(screen: String, value: JSONObject, elapsed: Long): ScreenPulseBinding {
        require(value.getJSONObject("producer").getString("type") == "SCREEN_NATIVE")
        val ttl = Instant.parse(value.getString("expiresAt")).toEpochMilli() - Instant.parse(value.getString("serverTime")).toEpochMilli()
        require(ttl in 1..20_000) { "Unsupported Pulse context lifetime" }
        return ScreenPulseBinding(screen, value.getJSONObject("producer").getString("id"), value.getString("dutySessionId"), value.getString("shiftId"), value.getInt("consentVersion"), elapsed + ttl).also { binding = it }
    }
    @Synchronized fun clear() { binding = null }
    @Synchronized fun withdrawalGeneration(): Long = localConsentGeneration
    @Synchronized fun withdrawLocally(persist: () -> Unit) {
        localConsentGeneration++
        localWithdrawalActive = true
        binding = null
        persist()
    }
    @Synchronized fun allowLocally(persist: () -> Unit) {
        persist()
        localConsentGeneration++
        localWithdrawalActive = false
        binding = null
    }
    @Synchronized fun installIfCurrent(screen: String, value: JSONObject, elapsed: Long, generation: Long, locallyAllowed: Boolean): ScreenPulseBinding? {
        if (generation != localConsentGeneration || localWithdrawalActive || !locallyAllowed) return null
        return install(screen, value, elapsed)
    }
}
object ScreenPulseStatus {
    val message = MutableStateFlow(if (BuildConfig.PULSE_ENABLED) "Stopped: optional Pulse permission not confirmed" else "Disabled: Pulse pilot")
}

/** Server-authenticated time advanced only by this boot's monotonic clock. */
internal data class ScreenPulseTimeAnchor(val serverTimeMillis: Long, val elapsedMillis: Long, val bootCount: Int) {
    fun now(elapsedNow: Long, bootNow: Int): Long? = if (bootCount >= 0 && elapsedNow >= elapsedMillis && bootNow == bootCount)
        serverTimeMillis + (elapsedNow - elapsedMillis) else null
}

/** Independent native GNSS stream. Network/phone fixes and unreported speed accuracy never stand in for GNSS. */
class ScreenPulse(private val context: Context, private val db: OoroDatabase,
    private val enabled: Boolean = BuildConfig.PULSE_ENABLED,
    private val elapsed: () -> Long = SystemClock::elapsedRealtime) {
    private val prefs = context.getSharedPreferences("screen_pulse", Context.MODE_PRIVATE)
    fun localCollectionAllowed(): Boolean = !prefs.getBoolean(LOCAL_WITHDRAWN, false)
    suspend fun expire() {
        val anchor = timeAnchor()
        val count = anchor?.let { db.screenPulseDao().expire(it - RETENTION_MS) } ?: db.screenPulseDao().deleteAll()
        if (count > 0) prefs.edit().putInt("expired", prefs.getInt("expired", 0) + count).commit()
    }
    suspend fun capture(fix: Location): Boolean {
        if (!enabled) return false
        val binding = ScreenPulseAuthorization.current(elapsed()) ?: return false
        val trustedNow = trustedNow() ?: return false
        if (fix.provider != LocationManager.GPS_PROVIDER || fix.isFromMockProvider || !fix.hasAccuracy()
            || !fix.latitude.isFinite() || !fix.longitude.isFinite() || fix.latitude !in -90.0..90.0 || fix.longitude !in -180.0..180.0
            || !fix.accuracy.isFinite() || fix.accuracy !in 0f..10_000f) {
            ScreenPulseStatus.message.value = "Paused: native GNSS fix unavailable or invalid"
            return false
        }
        val age = elapsed() - fix.elapsedRealtimeNanos / 1_000_000
        if (age !in 0..60_000) return false
        val batchId = UUID.randomUUID().toString(); val eventId = UUID.randomUUID().toString()
        return db.withTransaction {
            if (ScreenPulseAuthorization.current(elapsed()) != binding) return@withTransaction false
            expire()
            if (db.screenPulseDao().count() >= MAX_QUEUE) { ScreenPulseStatus.message.value = "Paused: optional telemetry storage is full"; return@withTransaction false }
            val key = "${binding.shiftId}.sequence"
            val sequence = prefs.getInt(key, 0)
            if (sequence == Int.MAX_VALUE) return@withTransaction false
            prefs.edit().putInt(key, sequence + 1).commit()
            val sample = JSONObject().put("eventId", eventId).put("sequence", sequence).put("signal", "LOCATION")
                .put("observedAt", Instant.ofEpochMilli(trustedNow - age).toString()).put("latitude", fix.latitude).put("longitude", fix.longitude)
                .put("accuracyM", fix.accuracy.toDouble()).put("qualityFlags", JSONArray().apply { if (fix.accuracy > 30) put("LOW_ACCURACY") })
            if (fix.hasSpeed() && fix.speed.isFinite() && fix.speed >= 0) sample.put("speedMps", fix.speed.toDouble())
            if (fix.hasSpeedAccuracy() && fix.speedAccuracyMetersPerSecond.isFinite() && fix.speedAccuracyMetersPerSecond >= 0) sample.put("speedAccuracyMps", fix.speedAccuracyMetersPerSecond.toDouble())
            if (fix.hasBearing() && fix.bearing.isFinite() && fix.bearing in 0f..360f) sample.put("bearingDeg", fix.bearing.toDouble())
            val body = JSONObject().put("schemaVersion", 1).put("batchId", batchId).put("producer", JSONObject().put("id", binding.producerId).put("type", "SCREEN_NATIVE"))
                .put("consentVersion", binding.consentVersion).put("dutySessionId", binding.dutyId).put("shiftId", binding.shiftId).put("samples", JSONArray().put(sample)).toString()
            db.screenPulseDao().add(ScreenPulseEntity(batchId, eventId, binding.screenId, binding.shiftId, body, trustedNow))
            ScreenPulseStatus.message.value = "Native GNSS optional telemetry queued; coverage is not yet confirmed"
            true
        }
    }
    suspend fun sync(credentials: DeviceCredentials, api: DeviceApi) {
        expire() // Retention still runs when collection is disabled.
        if (!enabled) return
        try {
            val binding = refreshAuthorization(credentials, api)
            for (batch in db.screenPulseDao().pending(credentials.screenId, binding.shiftId, 20)) {
                if (ScreenPulseAuthorization.current(elapsed()) != binding) break
                val receipt = api.uploadPulse(credentials, batch.payload)
                if (receipt.optString("batchId") != batch.batchId || receipt.optString("receiptId").isBlank()) continue
                val answers = receipt.optJSONArray("results") ?: continue
                val result = (0 until answers.length()).map { answers.getJSONObject(it) }.singleOrNull { it.optString("eventId") == batch.eventId } ?: continue
                when (result.optString("status")) {
                    "STORED", "DUPLICATE" -> db.screenPulseDao().acknowledge(batch.batchId, credentials.screenId)
                    "REJECTED" -> db.screenPulseDao().quarantine(batch.batchId, credentials.screenId, result.optString("reason", "REJECTED"))
                }
            }
            ScreenPulseStatus.message.value = "Native GNSS Pulse permission confirmed; ${db.screenPulseDao().count()} optional points retained; ${prefs.getInt("expired", 0)} expired locally"
        } catch (failure: Exception) {
            ScreenPulseAuthorization.clear()
            if (failure is com.ooro.screenplayer.api.DeviceApiException && failure.status == 403 && failure.code in setOf("CONSENT_REQUIRED", "PULSE_CONSENT_REQUIRED")) {
                db.screenPulseDao().quarantineAll(credentials.screenId, "CONSENT_WITHDRAWN")
            }
            ScreenPulseStatus.message.value = "Stopped: Pulse permission or backend unavailable; playback is unaffected"
            throw failure
        }
    }
    internal suspend fun refreshAuthorization(credentials: DeviceCredentials, api: DeviceApi): ScreenPulseBinding {
        return authorizationMutex.withLock { refreshAuthorizationLocked(credentials, api) }
    }
    private suspend fun refreshAuthorizationLocked(credentials: DeviceCredentials, api: DeviceApi): ScreenPulseBinding {
        require(enabled) { "Pulse disabled" }
        if (!localCollectionAllowed()) {
            ScreenPulseAuthorization.clear()
            ScreenPulseStatus.message.value = "Stopped: Pulse locally disabled on this screen"
            error("Screen-local Pulse withdrawal is active")
        }
        // Anchor server-issued expiry to request start, so a delayed response cannot
        // extend an authorization that was issued just before remote withdrawal.
        val generation = ScreenPulseAuthorization.withdrawalGeneration()
        val requestStartedElapsed = elapsed()
        try {
            val pulseContext = api.pulseContext(credentials)
            val responseElapsed = elapsed()
            val binding = ScreenPulseAuthorization.installIfCurrent(credentials.screenId, pulseContext, requestStartedElapsed, generation, localCollectionAllowed())
                ?: error("Screen-local Pulse withdrawal changed during authorization")
            if (binding.producerId != credentials.deviceId) error("Pulse producer mismatch")
            val serverTime = Instant.parse(pulseContext.getString("serverTime")).toEpochMilli()
            val boot = bootCount()
            check(prefs.edit().putLong(TIME_SERVER, serverTime).putLong(TIME_ELAPSED, responseElapsed).putInt(TIME_BOOT, boot).commit()) { "Could not persist Pulse time anchor" }
            db.screenPulseDao().quarantineOtherShifts(credentials.screenId, binding.shiftId)
            return binding
        } catch (failure: Exception) {
            ScreenPulseAuthorization.clear()
            if (failure is com.ooro.screenplayer.api.DeviceApiException && failure.status == 403 && failure.code in setOf("CONSENT_REQUIRED", "PULSE_CONSENT_REQUIRED")) {
                db.screenPulseDao().quarantineAll(credentials.screenId, "CONSENT_WITHDRAWN")
            }
            ScreenPulseStatus.message.value = "Stopped: Pulse authorization unavailable; playback is unaffected"
            throw failure
        }
    }
    private fun timeAnchor(): Long? {
        if (!prefs.contains(TIME_SERVER) || !prefs.contains(TIME_ELAPSED) || !prefs.contains(TIME_BOOT)) return null
        return ScreenPulseTimeAnchor(prefs.getLong(TIME_SERVER, 0), prefs.getLong(TIME_ELAPSED, 0), prefs.getInt(TIME_BOOT, -1))
            .now(elapsed(), bootCount())
    }
    private fun trustedNow(): Long? = timeAnchor()
    private fun bootCount(): Int = runCatching { Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT) }.getOrDefault(-1)
    /** Local withdrawal is synchronous: revoke authority before touching storage. */
    suspend fun withdrawLocally(screenId: String) {
        // Revoke before any suspension or database work. An in-flight response
        // cannot reinstall the prior generation after this point.
        ScreenPulseAuthorization.withdrawLocally {
            check(prefs.edit().putBoolean(LOCAL_WITHDRAWN, true).commit()) { "Could not persist local Pulse withdrawal" }
        }
        authorizationMutex.withLock {
            db.screenPulseDao().quarantineAll(screenId, "LOCAL_CONSENT_WITHDRAWN")
            ScreenPulseStatus.message.value = "Stopped: local Pulse consent withdrawn"
        }
    }
    suspend fun allowLocally(credentials: DeviceCredentials, api: DeviceApi) {
        authorizationMutex.withLock {
            ScreenPulseAuthorization.allowLocally {
                check(prefs.edit().remove(LOCAL_WITHDRAWN).commit()) { "Could not persist local Pulse permission" }
            }
            refreshAuthorizationLocked(credentials, api)
            ScreenPulseStatus.message.value = "Screen allows optional Pulse only with current driver consent"
        }
    }
    companion object { const val MAX_QUEUE = 1_000; const val RETENTION_MS = 24 * 60 * 60_000L; const val CONSENT_LEASE_MS = 20_000L; private const val LOCAL_WITHDRAWN = "local_withdrawn"; private const val TIME_SERVER = "time_server"; private const val TIME_ELAPSED = "time_elapsed"; private const val TIME_BOOT = "time_boot"; private val authorizationMutex = Mutex() }
}
