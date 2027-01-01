package com.ooro.screenplayer

import android.content.Context
import android.provider.Settings
import android.os.SystemClock
import com.ooro.link.LinkPeerAuthorization
import org.json.JSONArray
import org.json.JSONObject

/** Persist only server-signed, assignment-scoped grants that name this screen's enrolled key. */
internal class LinkGrantStore(context: Context) {
    data class CachedGrant(val phoneKeyId: String, val assignmentEpoch: String, val grantToken: String)
    private val preferences = context.applicationContext.getSharedPreferences("ooro_link_grants_v1", Context.MODE_PRIVATE)

    @Synchronized
    fun accept(response: JSONObject, authorization: LinkPeerAuthorization, now: Long): Int {
        val serverNow = runCatching { java.time.Instant.parse(response.getString("serverTime")).toEpochMilli() }.getOrNull() ?: return 0
        if (kotlin.math.abs(now - serverNow) > MAX_CLOCK_SKEW_MILLIS) return 0
        val elapsed = SystemClock.elapsedRealtime()
        val boot = bootCount()
        val incoming = response.optJSONArray("grants") ?: return 0
        val valid = JSONArray()
        for (index in 0 until incoming.length()) {
            val row = incoming.optJSONObject(index) ?: continue
            val token = row.optString("grant").takeIf { it.isNotBlank() } ?: continue
            val epoch = row.optString("assignmentEpoch").takeIf { it.isNotBlank() } ?: continue
            val binding = authorization.bootstrapForOrigin(token, epoch, serverNow, clockTrusted = true) ?: continue
            if (binding.peerKeyId != row.optString("phoneKeyId") || binding.screenId == null || binding.expiresAt <= serverNow) continue
            valid.put(JSONObject().put("phoneKeyId", binding.peerKeyId).put("grantId", binding.grantId)
                .put("assignmentEpoch", binding.assignmentEpoch).put("expiresAt", binding.expiresAt)
                .put("serverReceivedAt", serverNow).put("elapsedReceivedAt", elapsed).put("bootCount", boot).put("grant", token))
        }
        check(preferences.edit().putString("grants", valid.toString()).commit()) { "Link grant cache could not be saved" }
        return valid.length()
    }

    @Synchronized
    fun trustedServerNow(): Long? {
        val cached = runCatching { JSONArray(preferences.getString("grants", "[]")) }.getOrNull() ?: return null
        val elapsed = SystemClock.elapsedRealtime()
        val boot = bootCount()
        for (index in 0 until cached.length()) {
            val row = cached.optJSONObject(index) ?: continue
            val elapsedSinceReceipt = elapsed - row.optLong("elapsedReceivedAt", elapsed)
            val leaseRemaining = row.optLong("expiresAt") - row.optLong("serverReceivedAt") - elapsedSinceReceipt
            if (row.optInt("bootCount", -1) == boot && elapsedSinceReceipt >= 0 && leaseRemaining > 0) {
                return row.optLong("serverReceivedAt") + elapsedSinceReceipt
            }
        }
        return null
    }

    @Synchronized
    fun currentPhoneKeyIds(): Set<String> {
        val cached = runCatching { JSONArray(preferences.getString("grants", "[]")) }.getOrNull() ?: return emptySet()
        if (trustedServerNow() == null) return emptySet()
        return (0 until cached.length()).mapNotNull { cached.optJSONObject(it)?.optString("phoneKeyId")?.takeIf(String::isNotBlank) }.toSet()
    }

    @Synchronized
    fun activeGrants(): List<CachedGrant> {
        val cached = runCatching { JSONArray(preferences.getString("grants", "[]")) }.getOrNull() ?: return emptyList()
        val elapsed = SystemClock.elapsedRealtime()
        val boot = bootCount()
        return (0 until cached.length()).mapNotNull { index ->
            val row = cached.optJSONObject(index) ?: return@mapNotNull null
            val elapsedSinceReceipt = elapsed - row.optLong("elapsedReceivedAt", elapsed)
            val leaseRemaining = row.optLong("expiresAt") - row.optLong("serverReceivedAt") - elapsedSinceReceipt
            if (row.optInt("bootCount", -1) != boot || elapsedSinceReceipt < 0 || leaseRemaining <= 0) return@mapNotNull null
            val phone = row.optString("phoneKeyId").takeIf(String::isNotBlank) ?: return@mapNotNull null
            val epoch = row.optString("assignmentEpoch").takeIf(String::isNotBlank) ?: return@mapNotNull null
            val token = row.optString("grant").takeIf(String::isNotBlank) ?: return@mapNotNull null
            CachedGrant(phone, epoch, token)
        }
    }

    @Synchronized
    fun rememberSigningKey(kid: String, spki: String) {
        require(kid.length in 1..128 && spki.length in 32..1024)
        check(preferences.edit().putString("signingKid", kid).putString("signingSpki", spki).commit()) {
            "Link verification key could not be saved"
        }
    }

    @Synchronized
    fun signingKey(): Pair<String, String>? {
        val kid = preferences.getString("signingKid", null) ?: return null
        val spki = preferences.getString("signingSpki", null) ?: return null
        return (kid to spki).takeIf { kid.length in 1..128 && spki.length in 32..1024 }
    }

    @Synchronized
    fun rememberSealingKey(kid: String, spki: String) {
        require(kid.length in 1..128 && spki.length in 32..1024)
        check(preferences.edit().putString("sealingKid", kid).putString("sealingSpki", spki).commit()) {
            "Link backend sealing key could not be saved"
        }
    }

    @Synchronized
    fun sealingKey(): Pair<String, String>? {
        val kid = preferences.getString("sealingKid", null) ?: return null
        val spki = preferences.getString("sealingSpki", null) ?: return null
        return (kid to spki).takeIf { kid.length in 1..128 && spki.length in 32..1024 }
    }

    @Synchronized
    fun matching(phoneKeyId: String, assignmentEpoch: String): String? {
        val cached = runCatching { JSONArray(preferences.getString("grants", "[]")) }.getOrNull() ?: return null
        var match: String? = null
        val retained = JSONArray()
        val elapsed = SystemClock.elapsedRealtime()
        val boot = bootCount()
        for (index in 0 until cached.length()) {
            val row = cached.optJSONObject(index) ?: continue
            val sameBoot = row.optInt("bootCount", -1) == boot
            val elapsedSinceReceipt = elapsed - row.optLong("elapsedReceivedAt", elapsed)
            val leaseRemaining = row.optLong("expiresAt") - row.optLong("serverReceivedAt") - elapsedSinceReceipt
            if (!sameBoot || elapsedSinceReceipt < 0 || leaseRemaining <= 0) continue
            retained.put(row)
            if (row.optString("phoneKeyId") == phoneKeyId && row.optString("assignmentEpoch") == assignmentEpoch) {
                match = row.optString("grant").takeIf { it.isNotBlank() }
            }
        }
        if (retained.length() != cached.length()) preferences.edit().putString("grants", retained.toString()).apply()
        return match
    }

    @Synchronized
    fun clear() { preferences.edit().remove("grants").commit() }

    private fun bootCount(): Int = runCatching {
        Settings.Global.getInt(preferencesContext.contentResolver, Settings.Global.BOOT_COUNT)
    }.getOrDefault(-1)

    private val preferencesContext = context.applicationContext

    companion object { private const val MAX_CLOCK_SKEW_MILLIS = 120_000L }
}
