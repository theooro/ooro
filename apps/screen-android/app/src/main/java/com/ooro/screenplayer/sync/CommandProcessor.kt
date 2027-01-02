package com.ooro.screenplayer.sync

import android.content.Context
import android.content.Intent
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import androidx.room.withTransaction
import com.ooro.screenplayer.ManifestRefreshBus
import com.ooro.screenplayer.PlaybackControl
import com.ooro.screenplayer.UnpairPendingBus
import com.ooro.screenplayer.recordManifestSync
import com.ooro.screenplayer.api.CommandResult
import com.ooro.screenplayer.api.DeviceApi
import com.ooro.screenplayer.data.DeviceStore
import com.ooro.screenplayer.data.AuthorizationRevocationAttempt
import com.ooro.screenplayer.data.retryAuthorizationRevocation
import com.ooro.screenplayer.data.ManifestEntity
import com.ooro.screenplayer.data.OoroDatabase
import com.ooro.screenplayer.model.DeviceCredentials
import com.ooro.screenplayer.player.AssetManager
import java.time.Instant
import java.util.UUID
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONObject

internal const val RESTART_RESUME_EXTRA = "com.ooro.screenplayer.command.RESUME_ID"
private const val MAX_ERROR_LENGTH = 180
private val allowedDeviceCommands = setOf(
    "TEMPORARY_DIM", "WINDOW_SCHEDULE", "REFRESH_MANIFEST", "SYNC_MANIFEST", "HEALTH_CHECK", "RESTART_PLAYER", "RESTART_APP", "UNPAIR",
    "PAUSE_PLAYBACK", "RESUME_PLAYBACK", "REBOOT_DEVICE", "RETRIEVE_DIAGNOSTICS", "CHECK_UPDATES", "START_SESSION", "STOP_SESSION",
)
/** Long enough for a slow shutdown, short enough that an operator learns the device never went down. */
internal const val REBOOT_CONFIRM_MILLIS = 5 * 60_000L
internal enum class RebootOutcome { RESTARTED, NOT_RESTARTED, WAIT }
internal fun rebootOutcome(bootCountBefore: Int, bootCountNow: Int?, requestedAt: Long, now: Long): RebootOutcome = when {
    bootCountNow != null && bootCountNow > bootCountBefore -> RebootOutcome.RESTARTED
    now - requestedAt >= REBOOT_CONFIRM_MILLIS || now < requestedAt -> RebootOutcome.NOT_RESTARTED
    else -> RebootOutcome.WAIT
}

internal fun commandIdIsValid(id: String): Boolean = runCatching { UUID.fromString(id); true }.getOrDefault(false)
internal fun commandIsExpired(expiresAt: Instant?, now: Instant): Boolean = expiresAt != null && !now.isBefore(expiresAt)
internal fun supportedDeviceCommand(type: String): Boolean = type.uppercase() in allowedDeviceCommands
/**
 * Every command here is authorized by the server at the moment it starts; none may run on an old answer. That is
 * separate from cached playback, which has its own lease and continues offline, as do settings already applied.
 * UNVERIFIED (no answer, or one that settles nothing) leaves the command waiting until it can be asked again or expires.
 */
internal enum class StartPermission { AUTHORIZED, CLOSED, UNVERIFIED }
/** An API older than command progress answers DELIVERED. */
internal fun startPermission(serverStatus: String?): StartPermission = when (serverStatus) {
    "PROCESSING", "DELIVERED" -> StartPermission.AUTHORIZED
    "ACKNOWLEDGED", "SUCCEEDED", "FAILED", "CANCELLED", "EXPIRED" -> StartPermission.CLOSED
    else -> StartPermission.UNVERIFIED
}
internal fun startRefusal(code: String?): StartPermission =
    if (code in closedCommandCodes) StartPermission.CLOSED else StartPermission.UNVERIFIED
private val closedCommandCodes = setOf("COMMAND_EXPIRED", "COMMAND_CLOSED", "NOT_FOUND")
internal fun shouldFinalizeAcknowledgedUnpair(confirmedUnpairPending: Boolean, hasAcknowledgedUnpair: Boolean): Boolean =
    confirmedUnpairPending && hasAcknowledgedUnpair
internal enum class ReceiptRecovery { RETRY_ACK, FAIL_INTERRUPTED, FAIL_EXPIRED, WAIT_FOR_RESUME, REPLAY_NOT_STARTED, NONE }
internal fun receiptRecovery(phase: CommandReceiptPhase, expired: Boolean): ReceiptRecovery = when (phase) {
    CommandReceiptPhase.ACK_PENDING -> ReceiptRecovery.RETRY_ACK
    CommandReceiptPhase.RUNNING -> ReceiptRecovery.FAIL_INTERRUPTED
    CommandReceiptPhase.WAITING_RESUME -> if (expired) ReceiptRecovery.FAIL_EXPIRED else ReceiptRecovery.WAIT_FOR_RESUME
    CommandReceiptPhase.RECEIVED -> if (expired) ReceiptRecovery.FAIL_EXPIRED else ReceiptRecovery.REPLAY_NOT_STARTED
    CommandReceiptPhase.ACKED -> ReceiptRecovery.NONE
}
internal fun sanitizedCommandError(value: String?): String = (value ?: "Command failed")
    .replace(Regex("Bearer\\s+\\S+", RegexOption.IGNORE_CASE), "Bearer [redacted]")
    .replace(Regex("(token|password|secret|jwt)=?[^ ,;]+", RegexOption.IGNORE_CASE), "$1=[redacted]")
    .take(MAX_ERROR_LENGTH)

/** Executes only the small command vocabulary authorized by the paired-screen API. */
internal class CommandProcessor(
    private val context: Context, private val api: DeviceApi, private val store: DeviceStore,
    private val device: DeviceControl = AndroidDeviceControl(context),
    /** Sends the player's current health. HEALTH_CHECK succeeds only once the server has accepted it. */
    private val reportHealth: suspend (DeviceCredentials) -> Unit = { throw UnsupportedOperationException("Health reporting is unavailable here") },
) {
    private val receipts = CommandReceiptStore(context)
    /** This player is about to be replaced: whatever is left waits for the new one. */
    private var restartLaunched = false
    /** Commands this poll could not get permission for. They wait for the next poll. */
    private val unverified = mutableSetOf<String>()
    private var serverUnreachable = false

    suspend fun poll() {
        com.ooro.screenplayer.RuntimeDiagnostics.increment(com.ooro.screenplayer.RuntimeDiagnostics.Counter.COMMAND_POLL)
        val credentials = store.credentials() ?: return
        val credentialSavedAt = store.credentialsSavedAt()
        try {
            // An acknowledged UNPAIR receipt is only a crash-recovery signal while
            // its revocation marker is still pending. Replaying it after a later
            // successful pairing would clear the newly stored credentials.
            val hasAcknowledgedUnpair = receipts.forDevice(credentials.deviceId).any {
                it.commandId == store.confirmedUnpairCommandId() && it.commandType == "UNPAIR" && it.phase == CommandReceiptPhase.ACKED && it.result?.status == "SUCCEEDED"
            }
            if (shouldFinalizeAcknowledgedUnpair(store.confirmedUnpairPending(), hasAcknowledgedUnpair)) {
                invalidateAuthorizationAfterConfirmedUnpair()
                store.clearIfCurrent(credentials, credentialSavedAt)
                ManifestRefreshBus.request()
                return
            }
            val commands = api.pendingCommands(credentials)
            store.confirmToken(credentials)
            Log.i("OoroScreen", "command poll accepted displayId=${credentials.screenId} count=${commands.size}")
            // The whole batch is on disk before anything runs, so the ones that must wait are truly received.
            processingMutex.withLock { commands.forEach { journal(it, credentials) } }
            val mayContinue = coroutineScope {
                val waiting = commands.drop(1)
                if (waiting.isNotEmpty()) launch { waiting.forEach { if (receipts.get(it.id)?.phase == CommandReceiptPhase.RECEIVED) reportReceived(credentials, it.id) } }
                commands.all { command -> process(command, credentials); store.credentials() != null && !restartLaunched && !serverUnreachable }
            }
            if (!mayContinue) return
            // Under the same lock as execution: another poll's command that is still running looks
            // exactly like one a dead process left behind. The journal is read after the lock is held.
            processingMutex.withLock {
                receipts.forDevice(credentials.deviceId).forEach { receipt ->
                    if (restartLaunched || serverUnreachable) return
                    if (receipt.commandId in unverified) return@forEach
                    when (receiptRecovery(receipt.phase, commandIsExpired(receipt.expiresAt, Instant.now()))) {
                        ReceiptRecovery.RETRY_ACK -> receipt.result?.let { acknowledge(credentials, receipt, it) }
                        ReceiptRecovery.FAIL_INTERRUPTED -> finish(credentials, receipt, failure(receipt, "FAILED", "COMMAND_INTERRUPTED", "Previous execution was interrupted; action was not repeated"))
                        ReceiptRecovery.FAIL_EXPIRED -> finish(credentials, receipt, failure(receipt, "FAILED", "COMMAND_EXPIRED", "Command expired before execution or player resume"))
                        ReceiptRecovery.WAIT_FOR_RESUME -> settleReboot(credentials, receipt)
                        ReceiptRecovery.NONE -> Unit
                        ReceiptRecovery.REPLAY_NOT_STARTED -> processLocked(com.ooro.screenplayer.api.DeviceCommand(receipt.commandId, receipt.commandType, receipt.payload?.let(::JSONObject), receipt.expiresAt), credentials)
                    }
                }
                if (!restartLaunched && !serverUnreachable) renewCredential(credentials)
            }
        } catch (error: Throwable) {
            Log.w("OoroScreen", "command poll failed displayId=${credentials.screenId}", error)
            throw error
        }
    }

    /** Under the command lock, so it never crosses an unpair. A failure keeps the present token and is tried again later. */
    private suspend fun renewCredential(credentials: DeviceCredentials) {
        if (store.credentials() != credentials || store.authorizationRevocationPending() || !store.tokenRenewalDue()) return
        store.recordTokenRenewalAttempt()
        try {
            val renewed = store.renewToken(credentials, api.renewCredential(credentials))
            Log.i("OoroScreen", "screen credential renewed=$renewed")
        } catch (error: kotlinx.coroutines.CancellationException) {
            throw error
        } catch (error: Exception) {
            Log.w("OoroScreen", "screen credential not renewed reason=${error.javaClass.simpleName}")
        }
    }

    private fun journal(command: com.ooro.screenplayer.api.DeviceCommand, credentials: DeviceCredentials): CommandReceipt? {
        if (!commandIdIsValid(command.id)) return null
        return receipts.get(command.id) ?: CommandReceipt(
            commandId = command.id,
            commandType = command.type.uppercase(),
            deviceId = credentials.deviceId,
            phase = CommandReceiptPhase.RECEIVED,
            expiresAt = command.expiresAt,
            payload = command.payload?.toString(),
        ).also(receipts::put)
    }

    /** Information only: tried once, briefly, and its loss stops nothing. */
    private suspend fun reportReceived(credentials: DeviceCredentials, commandId: String) {
        try {
            api.reportCommandProgress(credentials, commandId, "RECEIVED")
        } catch (error: kotlinx.coroutines.CancellationException) {
            throw error
        } catch (error: Exception) {
            Log.w("OoroScreen", "command receipt not recorded commandId=$commandId", error)
        }
    }

    private suspend fun requestStart(credentials: DeviceCredentials, commandId: String): StartPermission = try {
        startPermission(api.reportCommandProgress(credentials, commandId, "PROCESSING"))
    } catch (error: kotlinx.coroutines.CancellationException) {
        throw error
    } catch (error: Exception) {
        val refusal = error as? com.ooro.screenplayer.api.DeviceApiException
        Log.w("OoroScreen", "command not authorized commandId=$commandId", error)
        // No answer at all: the remaining commands would only wait for the same timeout.
        if (refusal?.status == null) serverUnreachable = true
        startRefusal(refusal?.code)
    }

    private suspend fun process(command: com.ooro.screenplayer.api.DeviceCommand, credentials: DeviceCredentials) = processingMutex.withLock {
        processLocked(command, credentials)
    }

    private suspend fun processLocked(command: com.ooro.screenplayer.api.DeviceCommand, credentials: DeviceCredentials) {
        if (!commandIdIsValid(command.id)) {
            Log.w("OoroScreen", "invalid command ignored idFormat=invalid type=${command.type.take(48)}")
            return
        }
        if (!credentials.deviceId.isNotBlank() || !credentials.screenId.isNotBlank() || !credentials.token.isNotBlank()) {
            Log.w("OoroScreen", "command skipped because paired identity is incomplete commandId=${command.id}")
            return
        }
        val previous = receipts.get(command.id)
        if (previous != null && previous.deviceId != credentials.deviceId) {
            Log.w("OoroScreen", "command receipt device mismatch commandId=${command.id}")
            return
        }
        if (previous?.phase == CommandReceiptPhase.ACKED) {
            previous.result?.let { acknowledge(credentials, previous, it) }
            return
        }
        if (previous?.phase == CommandReceiptPhase.ACK_PENDING) {
            previous.result?.let { acknowledge(credentials, previous, it) }
            return
        }
        if (previous?.phase == CommandReceiptPhase.WAITING_RESUME) {
            if (commandIsExpired(previous.expiresAt, Instant.now())) {
                finish(credentials, previous, failure(previous, "FAILED", "COMMAND_EXPIRED", "Command expired before the player resumed"))
            } else settleReboot(credentials, previous)
            return
        }
        if (previous?.phase == CommandReceiptPhase.RUNNING) {
            finish(credentials, previous, failure(previous, "FAILED", "COMMAND_INTERRUPTED", "Previous execution was interrupted; action was not repeated"))
            return
        }

        val receipt = previous ?: journal(command, credentials) ?: return

        if (!supportedDeviceCommand(command.type)) {
            finish(credentials, receipt, failure(receipt, "UNSUPPORTED", "UNSUPPORTED_COMMAND", "This player does not support this command"))
            return
        }
        if (commandIsExpired(command.expiresAt, Instant.now())) {
            finish(credentials, receipt, failure(receipt, "FAILED", "COMMAND_EXPIRED", "Command expired before execution"))
            return
        }
        // The receipt is durable before side effects. If this process dies after
        // execution begins, a retry reports interruption rather than repeating it.
        val received = receipt.copy(phase = CommandReceiptPhase.RECEIVED, updatedAt = System.currentTimeMillis())
        receipts.put(received)
        val receivedAt = Instant.now()
        when (requestStart(credentials, command.id)) {
            StartPermission.AUTHORIZED -> Unit
            StartPermission.UNVERIFIED -> { unverified += command.id; return }
            StartPermission.CLOSED -> {
                receipts.put(received.copy(phase = CommandReceiptPhase.ACKED, result = failure(received, "FAILED", "COMMAND_CLOSED", "Command was closed before execution"), updatedAt = System.currentTimeMillis()))
                return
            }
        }
        // The answer may have taken as long as a timeout to arrive.
        if (commandIsExpired(command.expiresAt, Instant.now())) {
            finish(credentials, received, failure(received, "FAILED", "COMMAND_EXPIRED", "Command expired before execution"))
            return
        }

        if (command.type.uppercase() in setOf("RESTART_PLAYER", "RESTART_APP")) {
            val waiting = received.copy(phase = CommandReceiptPhase.WAITING_RESUME, updatedAt = System.currentTimeMillis())
            receipts.put(waiting)
            try {
                val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
                    ?: throw IllegalStateException("player launch intent unavailable")
                // The player is singleTask: only clearing its task ends the running instance and starts a new one.
                launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
                launch.putExtra(RESTART_RESUME_EXTRA, command.id)
                context.startActivity(launch)
                restartLaunched = true
            } catch (error: Exception) {
                finish(credentials, waiting, failure(waiting, "FAILED", "PLAYER_RESTART_FAILED", sanitizedCommandError(error.message)))
            }
            return
        }

        if (command.type.uppercase() == "REBOOT_DEVICE") {
            val bootCount = device.bootCount()
            if (bootCount == null || !device.canReboot()) {
                finish(credentials, received, failure(received, "UNSUPPORTED", "UNSUPPORTED_COMMAND", "Android allows only a managed device to be restarted remotely"))
                return
            }
            // Written first: after the restart this is how the new process knows what it is confirming.
            val waiting = received.copy(phase = CommandReceiptPhase.WAITING_RESUME, payload = JSONObject().put("bootCount", bootCount).toString(), updatedAt = System.currentTimeMillis())
            receipts.put(waiting)
            try {
                device.reboot()
                restartLaunched = true
            } catch (error: Exception) {
                finish(credentials, waiting, failure(waiting, "FAILED", "REBOOT_FAILED", sanitizedCommandError(error.message)))
            }
            return
        }

        val running = received.copy(phase = CommandReceiptPhase.RUNNING, updatedAt = System.currentTimeMillis())
        receipts.put(running)
        try {
            val answer = if (command.type in setOf("TEMPORARY_DIM", "WINDOW_SCHEDULE")) {
                com.ooro.screenplayer.PlayerBrightness.apply(credentials.screenId, command)
                null
            } else execute(command, credentials)
            val completedAt = Instant.now()
            val result = CommandResult(command.id, credentials.deviceId, "SUCCEEDED", receivedAt, running.updatedAt.toInstant(), completedAt, result = answer)
            finish(credentials, running, result)
        } catch (error: Exception) {
            val unsupported = error is UnsupportedOperationException
            finish(credentials, running, failure(running, if (unsupported) "UNSUPPORTED" else "FAILED", if (unsupported) "UNSUPPORTED_COMMAND" else "COMMAND_FAILED", sanitizedCommandError(error.message)))
        }
    }

    private suspend fun settleReboot(credentials: DeviceCredentials, receipt: CommandReceipt) {
        if (receipt.commandType != "REBOOT_DEVICE") return
        val before = receipt.payload?.let { runCatching { JSONObject(it).getInt("bootCount") }.getOrNull() } ?: return
        when (rebootOutcome(before, device.bootCount(), receipt.updatedAt, System.currentTimeMillis())) {
            RebootOutcome.RESTARTED -> finish(credentials, receipt, CommandResult(receipt.commandId, credentials.deviceId, "SUCCEEDED", receipt.updatedAt.toInstant(), receipt.updatedAt.toInstant(), Instant.now()))
            RebootOutcome.NOT_RESTARTED -> finish(credentials, receipt, failure(receipt, "FAILED", "REBOOT_NOT_OBSERVED", "The device did not restart"))
            RebootOutcome.WAIT -> Unit
        }
    }

    /**
     * Called when the restart command's marker reaches a resumed player. [restarted] is true only for an instance
     * created by that command: the old one merely coming back to the front has restarted nothing.
     */
    suspend fun confirmRestartResumed(commandId: String?, restarted: Boolean) {
        if (commandId.isNullOrBlank() || !commandIdIsValid(commandId)) return
        val credentials = store.credentials() ?: return
        val receipt = receipts.get(commandId) ?: return
        if (receipt.deviceId != credentials.deviceId || receipt.phase != CommandReceiptPhase.WAITING_RESUME || receipt.commandType == "REBOOT_DEVICE") return
        val now = Instant.now()
        val result = if (commandIsExpired(receipt.expiresAt, now)) {
            failure(receipt, "FAILED", "COMMAND_EXPIRED", "Command expired before the player resumed")
        } else if (!restarted) {
            failure(receipt, "FAILED", "PLAYER_RESTART_FAILED", "The running player was not replaced")
        } else {
            CommandResult(commandId, credentials.deviceId, "SUCCEEDED", receipt.updatedAt.toInstant(), receipt.updatedAt.toInstant(), now)
        }
        finish(credentials, receipt, result)
    }

    private suspend fun finish(credentials: DeviceCredentials, receipt: CommandReceipt, result: CommandResult) {
        val pending = receipt.copy(phase = CommandReceiptPhase.ACK_PENDING, result = result, updatedAt = System.currentTimeMillis())
        receipts.put(pending)
        acknowledge(credentials, pending, result)
    }

    private suspend fun acknowledge(credentials: DeviceCredentials, receipt: CommandReceipt, result: CommandResult) {
        if (receipt.commandType == "UNPAIR" && result.receivedAt.toEpochMilli() < store.credentialsSavedAt()) return
        if (store.credentials() != credentials) return
        val credentialSavedAt = store.credentialsSavedAt()
        try {
            if (receipt.commandType == "UNPAIR" && result.status == "SUCCEEDED") UnpairPendingBus.request()
            if (receipt.commandType == "UNPAIR" && result.status == "SUCCEEDED" && store.confirmedUnpairCommandId() != receipt.commandId && !store.beginAuthorizationRevocation(forUnpair = true, unpairCommandId = receipt.commandId)) throw IllegalStateException("authorization revocation marker could not be persisted")
            api.acknowledgeCommand(credentials, result)
            receipts.put(receipt.copy(phase = CommandReceiptPhase.ACKED, result = result, updatedAt = System.currentTimeMillis()))
            if (receipt.commandType == "UNPAIR" && result.status == "SUCCEEDED") {
                val cleanup = retryAuthorizationRevocation(store) { OoroDatabase.get(context).manifestDao().invalidateAuthorization() }
                if (cleanup is AuthorizationRevocationAttempt.Pending) Log.w("OoroScreen", "unpair acknowledged; cached authorization remains blocked until cleanup succeeds")
                store.clearIfCurrent(credentials, credentialSavedAt)
                ManifestRefreshBus.request()
            }
            Log.i("OoroScreen", "command acknowledged type=${result.status} commandId=${result.commandId}")
        } catch (error: Exception) {
            if (ackRefusedForGood(receipt.commandType, (error as? com.ooro.screenplayer.api.DeviceApiException)?.code)) {
                receipts.put(receipt.copy(phase = CommandReceiptPhase.ACKED, result = result, updatedAt = System.currentTimeMillis()))
                Log.w("OoroScreen", "command acknowledgement refused; not retrying commandId=${result.commandId}", error)
                return
            }
            Log.w("OoroScreen", "command acknowledgement retry pending commandId=${result.commandId}", error)
        }
    }

    private fun failure(receipt: CommandReceipt, status: String, code: String, message: String): CommandResult {
        val receivedAt = receipt.updatedAt.takeIf { it > 0 }?.toInstant() ?: Instant.now()
        val startedAt = receipt.updatedAt.takeIf { receipt.phase in setOf(CommandReceiptPhase.RUNNING, CommandReceiptPhase.WAITING_RESUME) }?.toInstant()
        return CommandResult(receipt.commandId, receipt.deviceId, status, receivedAt, startedAt, Instant.now(), code, sanitizedCommandError(message))
    }

    /** Returns what the command found out, if anything. */
    private suspend fun execute(command: com.ooro.screenplayer.api.DeviceCommand, credentials: DeviceCredentials): JSONObject? {
        when (command.type.uppercase()) {
            "PAUSE_PLAYBACK" -> PlaybackControl.pause(context, credentials.screenId)
            "RESUME_PLAYBACK" -> PlaybackControl.resume(context)
            "START_SESSION" -> PlaybackControl.startSession(context, credentials.screenId, command.payload)
            "STOP_SESSION" -> PlaybackControl.stopSession(context, credentials.screenId, command.payload)
            "RETRIEVE_DIAGNOSTICS" -> return collectDeviceDiagnostics(context, credentials, device)
            "CHECK_UPDATES" -> return JSONObject().put("updatesAvailable", device.updatesAvailable() ?: throw UnsupportedOperationException("Device management is not set up on this screen"))
            "REFRESH_MANIFEST", "SYNC_MANIFEST" -> refreshManifest(credentials)
            "HEALTH_CHECK" -> reportHealth(credentials)
            // The command acknowledgement is the server's unpair transaction;
            // calling /unpair first would revoke the token before that ack.
            "UNPAIR" -> Unit
            "RESTART_PLAYER", "RESTART_APP" -> error("restart must use the resume acknowledgement path")
            else -> throw UnsupportedOperationException("Unsupported command")
        }
        return null
    }

    private suspend fun refreshManifest(credentials: DeviceCredentials) {
        val db = OoroDatabase.get(context)
        val assets = AssetManager(context)
        val manifest = api.manifest(credentials)
        val receivedElapsed = SystemClock.elapsedRealtime()
        val bootCount = runCatching { Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT) }.getOrNull()
        check(manifest.screenId == credentials.screenId) { "manifest is assigned to a different screen" }
        val authorization = com.ooro.screenplayer.issueOfflineAuthorization(credentials.screenId, manifest.generatedAt, manifest.validUntil, manifest.authenticatedServerTime, receivedElapsed, bootCount)
            ?: error("authenticated offline authorization lease is missing, expired, or invalid")
        val previousEntity = db.manifestDao().active()?.takeIf { it.authorizationScreenId == credentials.screenId }
        val previousServerTime = previousEntity?.authorizationServerTimeUtcMillis
        check(com.ooro.screenplayer.serverTimeDoesNotRollback(previousServerTime, authorization.serverTimeUtcMillis)) { "authenticated server time moved backwards; previous authorization retained" }
        val required = manifest.items.filter { it.url.isNotBlank() }
        // The player re-reads the manifest when asked, so a withdrawal is announced straight away.
        val cached = com.ooro.screenplayer.revokeThenStage(db, previousEntity, null, manifest, publish = { ManifestRefreshBus.request() }) {
            val downloaded = required.mapNotNull { assets.ensure(it) }
            manifest.sponsoredItem?.let { sponsor -> runCatching { assets.ensure(sponsor) } }
            downloaded
        }
        com.ooro.screenplayer.validateLiveLayout(manifest)
        val previous = previousEntity?.let { runCatching { com.ooro.screenplayer.api.ManifestCodec.parse(it.json) }.getOrNull() }
        check(com.ooro.screenplayer.canCommitDownloadedManifest(required.size, cached.size, com.ooro.screenplayer.revokesContent(previous, manifest))) { "required assets are unavailable" }
        check(com.ooro.screenplayer.offlineAuthorizationRemainingMillis(authorization, credentials.screenId, SystemClock.elapsedRealtime(), runCatching { Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT) }.getOrNull()) > 0L) { "manifest authorization expired while assets were prepared" }
        db.withTransaction {
            (manifest.items + listOfNotNull(manifest.sponsoredItem)).mapNotNull { it.deliveryQuota }.distinctBy { it.id }.forEach { quota ->
                val campaignId = manifest.items.firstOrNull { it.deliveryQuota?.id == quota.id }?.campaignId ?: manifest.sponsoredItem?.takeIf { it.deliveryQuota?.id == quota.id }?.campaignId.orEmpty()
                db.deliveryQuotaDao().mergeIncoming(com.ooro.screenplayer.data.DeliveryQuotaEntity(quota.id, campaignId, quota.revision, quota.remainingPlays, quota.unlimited))
            }
            check(com.ooro.screenplayer.commitIfNewest(db, ManifestEntity(version = manifest.version, timezone = manifest.timezone, validUntil = manifest.validUntil?.toString(), json = com.ooro.screenplayer.api.ManifestCodec.encode(manifest), authorizationReceivedElapsedMillis = authorization.receivedElapsedMillis, authorizationBootCount = authorization.bootCount, authorizationDurationMillis = authorization.durationMillis, authorizationScreenId = authorization.screenId, authorizationServerTimeUtcMillis = authorization.serverTimeUtcMillis))) { "a newer playlist is already stored" }
        }
        recordManifestSync(context)
        ManifestRefreshBus.request()
    }

    private suspend fun invalidateAuthorizationAfterConfirmedUnpair() {
        if (!store.confirmedUnpairPending() && !store.beginAuthorizationRevocation(forUnpair = true)) return
        retryAuthorizationRevocation(store) { OoroDatabase.get(context).manifestDao().invalidateAuthorization() }
    }

    companion object { private val processingMutex = Mutex() }
}

private fun Long.toInstant(): Instant = Instant.ofEpochMilli(this)

/** The command expired, was cancelled or is unknown. Unpair keeps retrying: it decides what may still play. */
internal fun ackRefusedForGood(commandType: String, code: String?) = commandType != "UNPAIR" && code in closedCommandCodes
