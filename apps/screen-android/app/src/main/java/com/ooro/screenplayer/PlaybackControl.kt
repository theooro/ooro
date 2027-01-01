package com.ooro.screenplayer

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject

internal const val PLAYBACK_PAUSED_REASON = "PLAYBACK_PAUSED"
private const val STOP_CONFIRM_MILLIS = 5_000L

/** What OORO has asked of this screen's playback. It survives restarts and ends with the pairing. */
internal object PlaybackControl {
    private val paused = MutableStateFlow<String?>(null)
    /** The paired screen that is paused, or null. */
    val pausedScreen: StateFlow<String?> = paused
    /** True while a main advertisement is on screen. */
    val showing = MutableStateFlow(false)

    private fun prefs(context: Context) = context.applicationContext.getSharedPreferences("ooro_playback_control_v1", Context.MODE_PRIVATE)
    fun load(context: Context) { paused.value = prefs(context).getString("paused_screen", null) }
    fun isPaused(context: Context, screenId: String?): Boolean = screenId != null && prefs(context).getString("paused_screen", null) == screenId

    private fun store(context: Context, screenId: String?) {
        check(prefs(context).edit().putString("paused_screen", screenId).commit()) { "The playback setting could not be saved" }
        paused.value = screenId
    }

    /** Returns only once nothing is playing. Otherwise the screen is left as it was and the pause has failed. */
    suspend fun pause(context: Context, screenId: String) {
        val before = prefs(context).getString("paused_screen", null)
        // On the thread that starts plays: one either began before this, and is seen below, or sees the pause.
        withContext(Dispatchers.Main.immediate) { store(context, screenId) }
        if (withTimeoutOrNull(STOP_CONFIRM_MILLIS) { showing.first { !it } } == null) {
            store(context, before)
            error("The current item did not stop")
        }
    }
    fun resume(context: Context) = store(context, null)

    /**
     * The ride this screen is serving. It is recorded here and reported in diagnostics only: plays are not
     * linked to it, because that link is what pays a driver's advertising incentive.
     */
    fun session(context: Context, screenId: String): JSONObject? = prefs(context).getString("session", null)
        ?.let { runCatching { JSONObject(it) }.getOrNull() }?.takeIf { it.optString("screenId") == screenId }
    fun startSession(context: Context, screenId: String, payload: JSONObject?) {
        val ride = requireNotNull(payload?.optString("rideId")?.takeIf { it.isNotBlank() }) { "The session names no ride" }
        saveSession(context, JSONObject().put("screenId", screenId).put("rideId", ride).put("campaignSessionId", payload?.optString("campaignSessionId")))
    }
    /** Ending a ride that is no longer the open one must not close its successor. */
    fun stopSession(context: Context, screenId: String, payload: JSONObject?) {
        val ride = requireNotNull(payload?.optString("rideId")?.takeIf { it.isNotBlank() }) { "The session names no ride" }
        if (session(context, screenId)?.optString("rideId") == ride) saveSession(context, null)
    }
    private fun saveSession(context: Context, value: JSONObject?) =
        check(prefs(context).edit().putString("session", value?.toString()).commit()) { "The session could not be saved" }

    fun clear(context: Context) {
        prefs(context).edit().clear().commit()
        paused.value = null
    }
}
