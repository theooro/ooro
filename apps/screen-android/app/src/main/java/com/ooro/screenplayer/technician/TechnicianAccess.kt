package com.ooro.screenplayer.technician

import java.security.MessageDigest
import java.util.Base64
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/**
 * Technician access for one device. The server issues the secret and recovery entries; the APK holds
 * no shared code. Without them nothing opens.
 */
data class TechnicianGrant(val secret: ByteArray, val recovery: List<String>)
data class TechnicianState(val failures: Int = 0, val lockouts: Int = 0, val lockedUntilTick: Long = 0, val lockMillis: Long = 0, val bootCount: Int = 0, val usedRecovery: Set<String> = emptySet())
enum class TechnicianResult { GRANTED, REFUSED, LOCKED, NOT_CONFIGURED }

private const val WINDOW_SECONDS = 600L
private const val ATTEMPTS = 5
private const val FIRST_LOCK_MILLIS = 5 * 60_000L
private const val LONGEST_LOCK_MILLIS = 60 * 60_000L
private const val SESSION_MILLIS = 10 * 60_000L

fun technicianCode(secret: ByteArray, epochSeconds: Long): String {
    val counter = epochSeconds / WINDOW_SECONDS
    val message = ByteArray(8) { (counter ushr (56 - it * 8)).toByte() }
    val hash = Mac.getInstance("HmacSHA256").run { init(SecretKeySpec(secret, "HmacSHA256")); doFinal(message) }
    val offset = hash.last().toInt() and 0x0f
    val value = (0 until 4).fold(0) { acc, i -> (acc shl 8) or (hash[offset + i].toInt() and 0xff) } and 0x7fffffff
    return (value % 100_000_000).toString().padStart(8, '0')
}

/** "salt:sha256" for a single-use offline code. Codes are long random strings chosen by the server. */
fun recoveryEntry(code: String, salt: String): String {
    val digest = MessageDigest.getInstance("SHA-256").digest((salt + normalized(code)).toByteArray())
    return "$salt:${Base64.getEncoder().encodeToString(digest)}"
}

private fun normalized(code: String) = code.trim().uppercase()
private fun same(a: String, b: String) = MessageDigest.isEqual(a.toByteArray(), b.toByteArray())

fun verifyTechnician(code: String, grant: TechnicianGrant?, state: TechnicianState, trustedEpochSeconds: Long?, nowTick: Long, bootCount: Int): Pair<TechnicianResult, TechnicianState> {
    if (grant == null || grant.secret.size < 16) return TechnicianResult.NOT_CONFIGURED to state
    // The tick clock restarts with the device, so an unfinished lock restarts with it.
    var current = if (state.bootCount != bootCount) state.copy(bootCount = bootCount, lockedUntilTick = if (state.lockMillis > 0) nowTick + state.lockMillis else 0) else state
    if (current.lockMillis > 0 && nowTick < current.lockedUntilTick) return TechnicianResult.LOCKED to current
    current = current.copy(lockMillis = 0, lockedUntilTick = 0)

    val timed = trustedEpochSeconds != null && listOf(trustedEpochSeconds, trustedEpochSeconds - WINDOW_SECONDS).any { same(technicianCode(grant.secret, it), code.trim()) }
    val recovery = grant.recovery.firstOrNull { entry -> entry !in current.usedRecovery && same(recoveryEntry(code, entry.substringBefore(':')), entry) }
    if (timed || recovery != null) {
        return TechnicianResult.GRANTED to current.copy(failures = 0, lockouts = 0, usedRecovery = current.usedRecovery + listOfNotNull(recovery))
    }
    val failures = current.failures + 1
    if (failures < ATTEMPTS) return TechnicianResult.REFUSED to current.copy(failures = failures)
    val lock = (FIRST_LOCK_MILLIS shl current.lockouts.coerceAtMost(4)).coerceAtMost(LONGEST_LOCK_MILLIS)
    return TechnicianResult.LOCKED to current.copy(failures = 0, lockouts = current.lockouts + 1, lockMillis = lock, lockedUntilTick = nowTick + lock)
}

fun technicianSessionExpired(openedAtTick: Long, nowTick: Long): Boolean = nowTick - openedAtTick >= SESSION_MILLIS
