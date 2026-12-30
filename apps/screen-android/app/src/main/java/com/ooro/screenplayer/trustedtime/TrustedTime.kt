package com.ooro.screenplayer.trustedtime

import android.content.Context
import android.provider.Settings
import android.os.SystemClock
import com.ooro.screenplayer.data.TrustedTimeAnchorEntity
import java.security.MessageDigest
import java.time.Instant

/** Clock inputs are injectable so schedule decisions never need the device wall clock. */
interface TrustedTimeEnvironment {
    fun wallClockInstant(): Instant
    fun elapsedRealtimeMillis(): Long
    fun bootIdentity(): String?
}

class AndroidTrustedTimeEnvironment(private val context: Context) : TrustedTimeEnvironment {
    override fun wallClockInstant(): Instant = Instant.ofEpochMilli(System.currentTimeMillis())
    override fun elapsedRealtimeMillis(): Long = SystemClock.elapsedRealtime()

    // BOOT_COUNT is persisted by Android across process restarts and changes on reboot.
    // If the platform does not expose it, an offline anchor cannot be verified.
    override fun bootIdentity(): String? = runCatching {
        Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT).toString()
    }.getOrNull()
}

enum class TrustedTimeUnknownReason {
    NO_ANCHOR,
    MALFORMED_ANCHOR,
    INTEGRITY_CHECK_FAILED,
    BOOT_CHANGED,
    MONOTONIC_CLOCK_RESET,
    ANCHOR_TOO_OLD,
    DEVICE_IDENTITY_MISMATCH,
    SERVER_TIME_ROLLBACK,
    SERVER_TIME_UNAVAILABLE,
}

sealed interface TrustedTimeResult {
    data class Known(val instant: Instant, val ageMillis: Long) : TrustedTimeResult
    data class Unknown(val reason: TrustedTimeUnknownReason) : TrustedTimeResult
}

fun trustedTimeDiagnosticMessage(result: TrustedTimeResult): String = when ((result as? TrustedTimeResult.Unknown)?.reason) {
    TrustedTimeUnknownReason.NO_ANCHOR -> "Trusted time unavailable\nConnect to OORO to establish secure schedule time."
    TrustedTimeUnknownReason.BOOT_CHANGED, TrustedTimeUnknownReason.MONOTONIC_CLOCK_RESET -> "Trusted time unavailable\nDevice reboot detected; reconnect to establish secure schedule time."
    TrustedTimeUnknownReason.ANCHOR_TOO_OLD -> "Trusted time unavailable\nSaved time anchor expired; reconnect to establish secure schedule time."
    TrustedTimeUnknownReason.DEVICE_IDENTITY_MISMATCH -> "Trusted time unavailable\nAnchor belongs to another paired screen; reconnect to verify identity."
    TrustedTimeUnknownReason.SERVER_TIME_ROLLBACK -> "Trusted time unavailable\nServer time moved backwards; schedule evaluation is paused."
    TrustedTimeUnknownReason.SERVER_TIME_UNAVAILABLE -> "Trusted time unavailable\nServer did not provide a trusted time response."
    TrustedTimeUnknownReason.INTEGRITY_CHECK_FAILED, TrustedTimeUnknownReason.MALFORMED_ANCHOR -> "Trusted time unavailable\nSaved time anchor failed integrity checks; reconnect to establish a new anchor."
    null -> "Trusted time unavailable\nReconnect to OORO to establish secure schedule time."
}

data class TrustedTimeAnchor(
    val serverUtcMillis: Long,
    val elapsedRealtimeMillis: Long,
    val bootIdentity: String,
    val deviceId: String,
    val screenId: String,
    val createdAtUtcMillis: Long,
    val formatVersion: Int,
    val integritySha256: String,
)

fun TrustedTimeAnchorEntity.toAnchor() = TrustedTimeAnchor(
    serverUtcMillis, elapsedRealtimeMillis, bootIdentity, deviceId, screenId,
    createdAtUtcMillis, formatVersion, integritySha256,
)

fun TrustedTimeAnchor.toEntity() = TrustedTimeAnchorEntity(
    serverUtcMillis = serverUtcMillis,
    elapsedRealtimeMillis = elapsedRealtimeMillis,
    bootIdentity = bootIdentity,
    deviceId = deviceId,
    screenId = screenId,
    createdAtUtcMillis = createdAtUtcMillis,
    formatVersion = formatVersion,
    integritySha256 = integritySha256,
)

const val TRUSTED_TIME_ANCHOR_VERSION = 1
/** Seven days bounds offline clock extrapolation; after that, schedule state is unknown until sync. */
const val MAX_TRUSTED_TIME_ANCHOR_AGE_MILLIS = 7L * 24 * 60 * 60 * 1_000

/** Pure policy for accepting and resolving an authenticated server-time anchor. */
object TrustedTimePolicy {
    fun createAnchor(
        serverUtc: Instant?,
        elapsedRealtimeMillis: Long?,
        bootIdentity: String?,
        deviceId: String,
        screenId: String,
        previous: TrustedTimeAnchor?,
        previousTrustedNow: Instant? = null,
    ): Result<TrustedTimeAnchor> = runCatching {
        requireNotNull(serverUtc) { TrustedTimeUnknownReason.SERVER_TIME_UNAVAILABLE.name }
        requireNotNull(elapsedRealtimeMillis).also { require(it >= 0) }
        require(!bootIdentity.isNullOrBlank())
        require(deviceId.isNotBlank() && screenId.isNotBlank())
        require(previous == null || !isIntegrityValid(previous) || previous.deviceId != deviceId || previous.screenId != screenId || serverUtc.toEpochMilli() >= previous.serverUtcMillis) {
            TrustedTimeUnknownReason.SERVER_TIME_ROLLBACK.name
        }
        require(previousTrustedNow == null || !serverUtc.isBefore(previousTrustedNow)) {
            TrustedTimeUnknownReason.SERVER_TIME_ROLLBACK.name
        }
        val unsigned = TrustedTimeAnchor(
            serverUtcMillis = serverUtc.toEpochMilli(),
            elapsedRealtimeMillis = elapsedRealtimeMillis,
            bootIdentity = bootIdentity,
            deviceId = deviceId,
            screenId = screenId,
            createdAtUtcMillis = serverUtc.toEpochMilli(),
            formatVersion = TRUSTED_TIME_ANCHOR_VERSION,
            integritySha256 = "",
        )
        unsigned.copy(integritySha256 = integrityDigest(unsigned))
    }

    fun resolve(
        anchor: TrustedTimeAnchor?,
        elapsedRealtimeMillis: Long,
        bootIdentity: String?,
        deviceId: String,
        screenId: String,
        maxAgeMillis: Long = MAX_TRUSTED_TIME_ANCHOR_AGE_MILLIS,
    ): TrustedTimeResult {
        if (anchor == null) return TrustedTimeResult.Unknown(TrustedTimeUnknownReason.NO_ANCHOR)
        if (anchor.formatVersion != TRUSTED_TIME_ANCHOR_VERSION || anchor.deviceId.isBlank() || anchor.screenId.isBlank() || anchor.bootIdentity.isBlank() || anchor.serverUtcMillis <= 0L || anchor.elapsedRealtimeMillis < 0L || anchor.createdAtUtcMillis != anchor.serverUtcMillis) {
            return TrustedTimeResult.Unknown(TrustedTimeUnknownReason.MALFORMED_ANCHOR)
        }
        if (!isIntegrityValid(anchor)) {
            return TrustedTimeResult.Unknown(TrustedTimeUnknownReason.INTEGRITY_CHECK_FAILED)
        }
        if (anchor.deviceId != deviceId || anchor.screenId != screenId) {
            return TrustedTimeResult.Unknown(TrustedTimeUnknownReason.DEVICE_IDENTITY_MISMATCH)
        }
        if (bootIdentity.isNullOrBlank() || anchor.bootIdentity != bootIdentity) {
            return TrustedTimeResult.Unknown(TrustedTimeUnknownReason.BOOT_CHANGED)
        }
        if (elapsedRealtimeMillis < anchor.elapsedRealtimeMillis) {
            return TrustedTimeResult.Unknown(TrustedTimeUnknownReason.MONOTONIC_CLOCK_RESET)
        }
        val age = elapsedRealtimeMillis - anchor.elapsedRealtimeMillis
        if (maxAgeMillis <= 0L || age > maxAgeMillis) {
            return TrustedTimeResult.Unknown(TrustedTimeUnknownReason.ANCHOR_TOO_OLD)
        }
        return runCatching {
            TrustedTimeResult.Known(Instant.ofEpochMilli(anchor.serverUtcMillis).plusMillis(age), age)
        }.getOrElse { TrustedTimeResult.Unknown(TrustedTimeUnknownReason.MALFORMED_ANCHOR) }
    }

    fun isIntegrityValid(anchor: TrustedTimeAnchor): Boolean =
        anchor.integritySha256.matches(Regex("[0-9a-f]{64}")) &&
            constantTimeEquals(anchor.integritySha256, integrityDigest(anchor.copy(integritySha256 = "")))

    private fun integrityDigest(anchor: TrustedTimeAnchor): String {
        val canonical = listOf(
            anchor.formatVersion.toString(), anchor.serverUtcMillis.toString(),
            anchor.elapsedRealtimeMillis.toString(), anchor.bootIdentity,
            anchor.deviceId, anchor.screenId, anchor.createdAtUtcMillis.toString(),
        ).joinToString("\n")
        return MessageDigest.getInstance("SHA-256").digest(canonical.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }
    }

    private fun constantTimeEquals(left: String, right: String): Boolean =
        MessageDigest.isEqual(left.toByteArray(Charsets.US_ASCII), right.toByteArray(Charsets.US_ASCII))
}
