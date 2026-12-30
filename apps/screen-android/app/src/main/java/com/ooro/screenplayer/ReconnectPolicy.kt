package com.ooro.screenplayer

import kotlin.random.Random

/**
 * How a screen rejoins after an outage. A whole fleet regains the network in the same second, so each
 * screen waits a random while: first the schedule and authorization, then the queued play history.
 */
internal const val RECOVERY_SYNC_SPREAD_MILLIS = 10_000L
internal const val RECOVERY_PROOF_DELAY_MILLIS = 10_000L
internal const val RECOVERY_PROOF_SPREAD_MILLIS = 20_000L
internal const val MAX_PROOF_BATCHES_PER_RUN = 10
/** A pause or revocation reaches an online screen within one of these, not one heartbeat cycle. */
internal const val COMMAND_POLL_INTERVAL_MILLIS = 15_000L
internal const val COMMAND_POLL_MAX_BACKOFF_MILLIS = 90_000L
internal const val MAX_BUSY_WAITS_PER_RUN = 6

internal fun recoverySyncDelayMillis(random: Random = Random.Default): Long = random.nextLong(RECOVERY_SYNC_SPREAD_MILLIS)
internal fun recoveryProofDelayMillis(random: Random = Random.Default): Long = RECOVERY_PROOF_DELAY_MILLIS + random.nextLong(RECOVERY_PROOF_SPREAD_MILLIS)
/** Between two batches of one backlog, so no screen holds the server continuously. */
internal fun proofBatchPauseMillis(random: Random = Random.Default): Long = 500L + random.nextLong(1_500L)
/** The server named a delay; a little more keeps refused screens from returning together. */
internal fun busyRetryDelayMillis(retryAfterSeconds: Long, random: Random = Random.Default): Long = retryAfterSeconds.coerceIn(1L, 60L) * 1_000L + random.nextLong(2_000L)
/** Jitter keeps a fleet that started together from polling in the same second. */
internal fun commandPollDelayMillis(consecutiveFailures: Int, random: Random = Random.Default): Long =
    (COMMAND_POLL_INTERVAL_MILLIS shl consecutiveFailures.coerceIn(0, 3)).coerceAtMost(COMMAND_POLL_MAX_BACKOFF_MILLIS) + random.nextLong(3_000L)
