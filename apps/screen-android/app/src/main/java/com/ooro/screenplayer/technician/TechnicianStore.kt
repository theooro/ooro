package com.ooro.screenplayer.technician

import android.content.Context
import android.util.Base64
import com.ooro.screenplayer.data.CredentialCipher
import org.json.JSONArray
import org.json.JSONObject

/** The device's technician grant (encrypted), its lockout state and a bounded audit trail. */
internal class TechnicianStore(context: Context) {
    private val prefs = context.getSharedPreferences("technician_access_v1", Context.MODE_PRIVATE)
    private val cipher = CredentialCipher()

    fun grant(): TechnicianGrant? = runCatching {
        val json = JSONObject(cipher.decrypt(prefs.getString("grant", null) ?: return null))
        val recovery = json.optJSONArray("recovery") ?: JSONArray()
        TechnicianGrant(Base64.decode(json.getString("secret"), Base64.DEFAULT), List(recovery.length()) { recovery.getString(it) })
    }.getOrNull()

    /** Accepts the server's `technicianAccess` object. An empty secret withdraws access. */
    fun provision(raw: String) {
        val json = runCatching { JSONObject(raw) }.getOrNull() ?: return
        val secret = json.optString("secret")
        if (secret.isBlank()) { prefs.edit().remove("grant").commit(); return }
        if (runCatching { Base64.decode(secret, Base64.DEFAULT).size }.getOrDefault(0) < 16) return
        prefs.edit().putString("grant", cipher.encrypt(json.toString())).commit()
    }

    fun state(): TechnicianState = TechnicianState(
        prefs.getInt("failures", 0), prefs.getInt("lockouts", 0), prefs.getLong("locked_until", 0),
        prefs.getLong("lock_millis", 0), prefs.getInt("boot_count", 0), prefs.getStringSet("used_recovery", emptySet()).orEmpty().toSet())

    fun save(state: TechnicianState) {
        prefs.edit().putInt("failures", state.failures).putInt("lockouts", state.lockouts).putLong("locked_until", state.lockedUntilTick)
            .putLong("lock_millis", state.lockMillis).putInt("boot_count", state.bootCount).putStringSet("used_recovery", state.usedRecovery).commit()
    }

    fun audit(event: String, atMillis: Long = System.currentTimeMillis()) {
        val old = runCatching { JSONArray(prefs.getString("audit", "[]")) }.getOrDefault(JSONArray())
        val next = JSONArray()
        for (i in maxOf(0, old.length() - 99) until old.length()) next.put(old.getJSONObject(i))
        next.put(JSONObject().put("at", atMillis).put("event", event))
        prefs.edit().putString("audit", next.toString()).apply()
    }

    fun recentAudit(count: Int = 5): List<String> = runCatching {
        val all = JSONArray(prefs.getString("audit", "[]"))
        (all.length() - 1 downTo maxOf(0, all.length() - count)).map { all.getJSONObject(it).let { e -> "${java.time.Instant.ofEpochMilli(e.getLong("at"))} ${e.getString("event")}" } }
    }.getOrDefault(emptyList())

    fun clear() { prefs.edit().remove("grant").apply() }
}
