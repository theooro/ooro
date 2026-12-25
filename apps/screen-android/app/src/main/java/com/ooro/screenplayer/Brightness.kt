package com.ooro.screenplayer

import android.os.SystemClock
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import com.ooro.screenplayer.api.DeviceCommand
import java.time.Instant
import java.time.ZoneId
import kotlin.math.roundToInt
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject

internal data class WindowPolicy(val floor: Int, val ceiling: Int, val day: Int, val night: Int, val start: Int, val end: Int) {
    init {
        require(floor in 1..99 && ceiling in floor..100)
        require(day in floor..ceiling && night in floor..ceiling)
        require(start in 0..1439 && end in 0..1439 && start != end)
    }
    fun at(now: Instant): Int {
        val minute = now.atZone(ZoneId.of("Asia/Kolkata")).toLocalTime().toSecondOfDay() / 60
        val daytime = if (start < end) minute in start until end else minute >= start || minute < end
        return if (daytime) day else night
    }
}

internal fun dimLevel(base: Int, floor: Int): Int? =
    if (floor in 1..99 && base in (floor + 1)..100) maxOf(floor, base - 10) else null

internal fun dimExpired(now: Instant?, expiry: Instant, elapsed: Long, deadline: Long): Boolean =
    now == null || now >= expiry || elapsed >= deadline

private fun JSONObject.policy() = WindowPolicy(getInt("minimumPercent"), getInt("maximumPercent"),
    getInt("day"), getInt("night"), getInt("start"), getInt("end"))

// Only the resumed player window is eligible. Never write global system settings.
internal object PlayerBrightness {
    private var active: WindowBrightness? = null
    fun attach(controller: WindowBrightness) { active = controller; controller.start() }
    fun detach(controller: WindowBrightness) {
        controller.stop()
        if (active === controller) active = null
    }
    suspend fun apply(screenId: String, command: DeviceCommand) = withContext(Dispatchers.Main.immediate) {
        val controller = active ?: throw UnsupportedOperationException("No foreground window")
        controller.apply(screenId, command)
    }
}

internal class WindowBrightness(private val activity: MainActivity, private val vm: ScreenViewModel) {
    private val handler = Handler(Looper.getMainLooper())
    private val preferences = activity.getSharedPreferences("screen_window_v1", 0)
    private val original = activity.window.attributes.screenBrightness
    private var screen: String? = null
    private var schedule: WindowPolicy? = null
    private var dim: Int? = null
    private var until = Instant.EPOCH
    private var elapsedDeadline = 0L
    private val timer = object : Runnable {
        override fun run() {
            runCatching { refresh() }.onFailure { runCatching { set(original) } }
            handler.postDelayed(this, 1000)
        }
    }
    fun start() { timer.run() }
    fun stop() { handler.removeCallbacks(timer); set(original) }
    private fun set(level: Float) {
        val window = activity.window
        val attrs = window.attributes
        if (attrs.screenBrightness != level) {
            attrs.screenBrightness = level
            window.attributes = attrs
        }
        check(window.attributes.screenBrightness == level)
    }
    private fun refresh() {
        val id = vm.pairedScreenId.value
        if (screen != id) {
            dim = null
            schedule = null
            screen = id
            if (id != null) schedule = preferences.getString(id, null)?.let { JSONObject(it).policy() }
        }
        val now = vm.brightnessTime()
        if (dimExpired(now, until, SystemClock.elapsedRealtime(), elapsedDeadline)) dim = null
        val base = now?.let { schedule?.at(it) }
        val value = dim?.let { minOf(it, base ?: 100) } ?: base
        set(value?.div(100f) ?: original)
    }
    fun apply(id: String, command: DeviceCommand) {
        refresh()
        val now = checkNotNull(vm.brightnessTime())
        val expiry = requireNotNull(command.expiresAt)
        require(screen == id && now < expiry)
        val payload = requireNotNull(command.payload)
        if (command.type == "WINDOW_SCHEDULE") {
            val next = payload.policy()
            val version = payload.getLong("version")
            require(version > preferences.getLong("version:$id", 0))
            val before = activity.window.attributes.screenBrightness
            set(next.at(now) / 100f)
            if (!preferences.edit().putString(id, payload.toString()).putLong("version:$id", version).commit()) {
                set(before)
                error("Schedule storage failed")
            }
            schedule = next
            dim = null
        } else {
            require(command.type == "TEMPORARY_DIM" && expiry <= now.plusSeconds(120))
            require(payload.getString("preset") == "SAFE_REDUCTION" && payload.getInt("reductionPercent") == 10 &&
                payload.getBoolean("restoreSchedule") && payload.getBoolean("requireCalibration") &&
                payload.getString("priority") == "BELOW_SAFETY_POLICY")
            val floor = payload.getInt("minimumPercent")
            require(floor in 1..99 && dim == null)
            val base = schedule?.at(now) ?: run {
                val resolver = activity.contentResolver
                if (original >= 0) (original * 100).roundToInt()
                else if (Settings.System.getInt(resolver, Settings.System.SCREEN_BRIGHTNESS_MODE, -1) == Settings.System.SCREEN_BRIGHTNESS_MODE_MANUAL)
                    (Settings.System.getInt(resolver, Settings.System.SCREEN_BRIGHTNESS) * 100 / 255)
                else throw UnsupportedOperationException("Automatic brightness baseline unavailable")
            }
            val level = dimLevel(base, maxOf(floor, schedule?.floor ?: floor))
                ?: throw UnsupportedOperationException("No calibrated reduction available")
            set(level / 100f)
            dim = level
            until = expiry
            elapsedDeadline = SystemClock.elapsedRealtime() + minOf(120000L, java.time.Duration.between(now, expiry).toMillis())
        }
    }
}
