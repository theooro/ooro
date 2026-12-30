package com.ooro.driver.pulse

import android.content.Context
import android.location.Location
import android.provider.Settings
import androidx.room.withTransaction
import com.ooro.driver.BuildConfig
import com.ooro.driver.data.DriverDatabase
import com.ooro.driver.data.PulseQueueEntity
import com.ooro.driver.network.DriverApi
import com.ooro.driver.network.ApiException
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.util.UUID

/** The same producer identifier is used to register this installation and to start duty. */
object DriverInstallation {
    fun id(context: Context): String = Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID)
        ?.takeIf { it.length >= 8 } ?: synchronized(this) {
        val prefs = context.getSharedPreferences("driver_installation", Context.MODE_PRIVATE)
        prefs.getString("id", null) ?: UUID.randomUUID().toString().also { prefs.edit().putString("id", it).commit() }
    }
}

data class PulseConsent(val state: String, val version: Int, val contentHash: String, val collectable: Boolean, val title: String, val body: String, val draft: Boolean)
data class PulseTrip(val id: String, val startedAt: String, val coverage: Double?, val distanceMeters: Double?, val confidence: String?)
data class PulseReceipt(val batchId: String, val receiptId: String, val results: Map<String, Pair<String, String?>>)
data class PulseUiState(val enabled: Boolean = BuildConfig.PULSE_ENABLED, val consent: PulseConsent? = null, val queued: Int = 0, val expired: Int = 0, val message: String? = null, val trips: List<PulseTrip> = emptyList(), val busy: Boolean = false, val captureAllowed: Boolean = false)

/** Short local consent freshness prevents disconnected phones collecting indefinitely after remote changes. */
class PulseSettings(context: Context, private val now: () -> Long = System::currentTimeMillis) {
    private val prefs = context.getSharedPreferences("driver_pulse", Context.MODE_PRIVATE)
    fun remember(driver: String, consent: PulseConsent) {
        prefs.edit().putString("$driver.state", consent.state).putInt("$driver.version", consent.version)
            .putLong("$driver.checked", now()).commit()
    }
    fun collectable(driver: String): Boolean = !pendingWithdrawal(driver) && prefs.getString("$driver.state", null) == "GRANTED"
        && now() - prefs.getLong("$driver.checked", 0) in 0..CONSENT_FRESH_MS
    fun needsRefresh(driver: String) = now() - prefs.getLong("$driver.checked", 0) !in 0..60_000L
    fun consentVersion(driver: String) = prefs.getInt("$driver.version", 0)
    fun stop(driver: String, withdraw: Boolean = false) { prefs.edit().putString("$driver.state", "STOPPED").putBoolean("$driver.withdraw", withdraw || pendingWithdrawal(driver)).commit() }
    fun pendingWithdrawal(driver: String) = prefs.getBoolean("$driver.withdraw", false)
    fun withdrawn(driver: String) { prefs.edit().putBoolean("$driver.withdraw", false).putString("$driver.state", "WITHDRAWN").commit() }
    fun expire(driver: String, count: Int) { if (count > 0) prefs.edit().putInt("$driver.expired", expired(driver) + count).commit() }
    fun expired(driver: String) = prefs.getInt("$driver.expired", 0)
    fun nextSequence(driver: String, duty: String): Int = synchronized(this) {
        val key = "$driver.$duty.sequence"
        val next = prefs.getInt(key, 0)
        check(next < Int.MAX_VALUE) { "Pulse sequence exhausted" }
        prefs.edit().putInt(key, next + 1).commit()
        next
    }
    companion object { const val CONSENT_FRESH_MS = 5 * 60_000L }
}

/** Native GPS only, using existing duty cadence; no fabricated speed accuracy or motion sensors. */
fun pulseLocation(fix: Location, observedAt: Instant, sequence: Int, eventId: String): JSONObject? {
    if (fix.isFromMockProvider || !fix.latitude.isFinite() || !fix.longitude.isFinite()
        || fix.latitude !in -90.0..90.0 || fix.longitude !in -180.0..180.0
        || !fix.hasAccuracy() || !fix.accuracy.isFinite() || fix.accuracy < 0) return null
    val flags = JSONArray()
    if (fix.accuracy > 30) flags.put("LOW_ACCURACY")
    val sample = JSONObject().put("eventId", eventId).put("sequence", sequence).put("signal", "LOCATION")
        .put("observedAt", observedAt.toString()).put("latitude", fix.latitude).put("longitude", fix.longitude)
        .put("accuracyM", fix.accuracy.toDouble()).put("qualityFlags", flags)
    if (fix.hasSpeed() && fix.speed.isFinite() && fix.speed >= 0) sample.put("speedMps", fix.speed.toDouble())
    if (fix.hasSpeedAccuracy() && fix.speedAccuracyMetersPerSecond.isFinite() && fix.speedAccuracyMetersPerSecond >= 0) sample.put("speedAccuracyMps", fix.speedAccuracyMetersPerSecond.toDouble())
    if (fix.hasBearing() && fix.bearing.isFinite() && fix.bearing in 0f..360f) sample.put("bearingDeg", fix.bearing.toDouble())
    return sample
}

class PulseNative(private val database: DriverDatabase, private val settings: PulseSettings,
    private val enabled: Boolean = BuildConfig.PULSE_ENABLED, private val now: () -> Long = System::currentTimeMillis) {
    /** Capture identity is passed before any suspension; a new account can never inherit this point. */
    suspend fun capture(driverId: String, currentDriver: () -> String?, dutyId: String, producerId: String, fix: Location, observedAt: Instant): Boolean {
        if (!enabled || !settings.collectable(driverId)) return false
        val eventId = UUID.randomUUID().toString()
        val sample = pulseLocation(fix, observedAt, settings.nextSequence(driverId, dutyId), eventId) ?: return false
        val batchId = UUID.randomUUID().toString()
        val payload = JSONObject().put("schemaVersion", 1).put("batchId", batchId)
            .put("producer", JSONObject().put("id", producerId).put("type", "DRIVER_PHONE"))
            .put("consentVersion", settings.consentVersion(driverId)).put("dutySessionId", dutyId)
            .put("shiftId", JSONObject.NULL).put("samples", JSONArray().put(sample)).toString()
        return database.withTransaction {
            expire(driverId)
            if (currentDriver() != driverId || !settings.collectable(driverId) || database.pulse().count() >= MAX_QUEUE) return@withTransaction false
            database.pulse().add(PulseQueueEntity(batchId, eventId, driverId, payload, now()))
            true
        }
    }
    suspend fun expireAll() { database.pulse().expiredOwners(now() - RETENTION_MS).forEach { expire(it) } }
    suspend fun expire(driverId: String) {
        settings.expire(driverId, database.pulse().expire(driverId, now() - RETENTION_MS))
    }
    /** Local withdrawal stops synchronously; queued optional raw telemetry is purged under the same Room serialization. */
    suspend fun withdraw(driverId: String, api: DriverApi) {
        settings.stop(driverId, withdraw = true)
        database.withTransaction { database.pulse().deleteFor(driverId) }
        api.withdrawPulseConsent()
        settings.withdrawn(driverId)
    }
    suspend fun upload(driverId: String, currentDriver: () -> String?, api: DriverApi): Boolean {
        expireAll()
        if (!enabled) return false
        if (settings.pendingWithdrawal(driverId)) {
            api.withdrawPulseConsent(); settings.withdrawn(driverId)
            database.pulse().deleteFor(driverId)
            return false
        }
        val consent = api.pulseConsent()
        if (currentDriver() != driverId) return false
        settings.remember(driverId, consent)
        if (!settings.collectable(driverId)) return false
        var retry = false
        for (batch in database.pulse().pending(driverId, 30)) {
            if (currentDriver() != driverId || !settings.collectable(driverId)) break
            try {
                val receipt = api.sendPulseBatch(batch.payload)
                if (receipt.batchId != batch.batchId || receipt.receiptId.isBlank()) { retry = true; continue }
                when (val result = receipt.results[batch.eventId]) {
                    null -> retry = true
                    else -> when (result.first) {
                        "STORED", "DUPLICATE" -> database.pulse().acknowledge(batch.batchId, driverId)
                        "REJECTED" -> database.pulse().quarantine(batch.batchId, driverId, result.second ?: "REJECTED")
                        else -> retry = true
                    }
                }
            } catch (failure: ApiException) {
                if (failure.status == 403 || failure.status == 404) settings.stop(driverId)
                throw failure
            }
        }
        return retry
    }
    companion object { const val MAX_QUEUE = 2_000; const val RETENTION_MS = 24 * 60 * 60_000L }
}
