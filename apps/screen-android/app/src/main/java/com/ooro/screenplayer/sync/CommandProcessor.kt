package com.ooro.screenplayer.sync

import android.content.Context
import com.ooro.screenplayer.api.*
import com.ooro.screenplayer.data.DeviceStore
import com.ooro.screenplayer.ManifestRefreshBus
import com.ooro.screenplayer.data.ManifestEntity
import com.ooro.screenplayer.data.OoroDatabase
import com.ooro.screenplayer.model.DeviceManifest
import com.ooro.screenplayer.player.AssetManager
import com.ooro.screenplayer.kiosk.OoroDeviceAdminReceiver
import com.ooro.screenplayer.kiosk.ScreenPowerController
import java.time.Instant
import android.util.Log
import org.json.JSONObject
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

internal const val RESTART_PLAYER_COMMAND_EXTRA = "com.ooro.screenplayer.extra.RESTART_COMMAND_ID"
private val KNOWN_COMMAND_TYPES = setOf("WAKE", "SLEEP", "REBOOT", "START_SESSION", "STOP_SESSION", "SYNC_MANIFEST", "REFRESH_MANIFEST", "HEALTH_CHECK", "RESTART_PLAYER", "RESTART_APP", "CLEAR_CACHE", "CLEAR_UNUSED_CACHE", "UNPAIR")
private val IMPLEMENTED_COMMAND_TYPES = setOf("WAKE", "SLEEP", "REBOOT", "SYNC_MANIFEST", "REFRESH_MANIFEST", "HEALTH_CHECK", "RESTART_PLAYER", "RESTART_APP", "CLEAR_CACHE", "CLEAR_UNUSED_CACHE", "UNPAIR")
private val commandProcessorMutex = Mutex()
internal enum class CommandReceiptAction { EXECUTE, RETRY_ACKNOWLEDGEMENT, SKIP_ACKNOWLEDGED, WAIT_FOR_PLAYER_RESUME, REPORT_INTERRUPTED }
internal fun commandReceiptAction(receipt: StoredCommandReceipt?): CommandReceiptAction = when (receipt?.phase) {
    null -> CommandReceiptAction.EXECUTE
    CommandReceiptStore.PHASE_RESULT -> CommandReceiptAction.RETRY_ACKNOWLEDGEMENT
    CommandReceiptStore.PHASE_ACKED -> CommandReceiptAction.SKIP_ACKNOWLEDGED
    CommandReceiptStore.PHASE_WAITING_FOR_RESUME -> CommandReceiptAction.WAIT_FOR_PLAYER_RESUME
    CommandReceiptStore.PHASE_STARTED -> CommandReceiptAction.REPORT_INTERRUPTED
    else -> CommandReceiptAction.REPORT_INTERRUPTED
}
internal fun playerResumeMayAcknowledge(commandId: String?, receipt: StoredCommandReceipt?): Boolean =
    commandId != null && receipt?.commandId == commandId && receipt.phase == CommandReceiptStore.PHASE_WAITING_FOR_RESUME

internal fun validDeviceCommandId(id: String): Boolean = id.length in 1..128 && id.all { it.isLetterOrDigit() || it in "._:-" }
internal fun deviceCommandExpired(expiresAt: Instant?, now: Instant): Boolean = expiresAt != null && !expiresAt.isAfter(now)
internal fun validDeviceCommandPayload(type: String, payload: JSONObject?): Boolean {
    val normalized = type.uppercase()
    if (normalized !in KNOWN_COMMAND_TYPES) return payload == null || payload.length() == 0
    if (!payloadAllowed(normalized)) return false
    return when (normalized) {
        "REBOOT" -> payload?.opt("confirmation") == true && payload.length() == 1
        "REFRESH_MANIFEST", "SYNC_MANIFEST" -> payload == null || payload.length() == 0 ||
            (payload.length() == 1 && payload.has("manifestVersion") && payload.optLong("manifestVersion", -1) >= 0)
        else -> payload == null || payload.length() == 0
    }
}

private fun payloadAllowed(type: String) = type in IMPLEMENTED_COMMAND_TYPES || type in setOf("START_SESSION", "STOP_SESSION")

class CommandProcessor(private val context: Context, private val api: DeviceApi, private val store: DeviceStore) {
    private val receipts = CommandReceiptStore(context)
    suspend fun poll() = commandProcessorMutex.withLock { pollLocked() }

    private suspend fun pollLocked() {
        com.ooro.screenplayer.RuntimeDiagnostics.increment(com.ooro.screenplayer.RuntimeDiagnostics.Counter.COMMAND_POLL)
        val credentials = store.credentials()?.takeIf { it.deviceId.isNotBlank() && it.screenId.isNotBlank() && it.token.isNotBlank() } ?: return
        try {
            // A terminal result is committed locally before it is sent. Retry it
            // even when the server no longer returns a delivered command.
            receipts.pendingAcknowledgements().forEach { receipt -> deliverResult(credentials, receipt.result!!, receipt.commandType) }
            // The API returns queued commands only. A PROCESSING acknowledgement can
            // succeed server-side while its response is lost, so recover durable
            // in-flight markers locally and fail them without repeating work.
            receipts.startedReceipts().forEach { receipt ->
                val interrupted = CommandResult(receipt.commandId, credentials.deviceId, "FAILED", receipt.receivedAt, receipt.startedAt, Instant.now(), "INTERRUPTED_NOT_RETRIED", "Previous execution ended before a result was saved; side effect was not repeated")
                if (receipts.saveResult(interrupted, receipt.commandType)) deliverResult(credentials, interrupted, receipt.commandType)
            }
            val commands = api.pendingCommands(credentials)
            Log.i("OoroScreen", "command poll accepted displayId=${credentials.screenId} count=${commands.size}")
            commands.forEach { command ->
                if (!validDeviceCommandId(command.id)) {
                    Log.w("OoroScreen", "command rejected reason=INVALID_COMMAND_ID")
                    return@forEach
                }
                val saved = receipts.get(command.id)
                when (commandReceiptAction(saved)) {
                    CommandReceiptAction.SKIP_ACKNOWLEDGED -> return@forEach
                    CommandReceiptAction.RETRY_ACKNOWLEDGEMENT -> {
                        saved?.result?.let { deliverResult(credentials, it) }
                        return@forEach
                    }
                    CommandReceiptAction.WAIT_FOR_PLAYER_RESUME -> return@forEach
                    CommandReceiptAction.EXECUTE -> Unit
                    CommandReceiptAction.REPORT_INTERRUPTED -> {
                        val interrupted = CommandResult(command.id, credentials.deviceId, "FAILED", saved!!.receivedAt, saved.startedAt, Instant.now(), "INTERRUPTED_NOT_RETRIED", "Previous execution ended before a result was saved; side effect was not repeated")
                        if (receipts.saveResult(interrupted)) deliverResult(credentials, interrupted)
                        return@forEach
                    }
                }
                val received = Instant.now()
                val started = Instant.now()
                val type = command.type.uppercase()
                val expired = deviceCommandExpired(command.expiresAt, received)
                val validType = type in KNOWN_COMMAND_TYPES
                val validPayload = validDeviceCommandPayload(type, command.payload)
                if (expired || !validType || !validPayload || type in KNOWN_COMMAND_TYPES && type !in IMPLEMENTED_COMMAND_TYPES) {
                    val status = if (validType && type in KNOWN_COMMAND_TYPES && type !in IMPLEMENTED_COMMAND_TYPES) "UNSUPPORTED" else "FAILED"
                    val code = when {
                        expired -> "COMMAND_EXPIRED"
                        !validType -> "UNSUPPORTED_COMMAND"
                        !validPayload -> "INVALID_COMMAND_PAYLOAD"
                        else -> "UNSUPPORTED_COMMAND"
                    }
                    val result = CommandResult(command.id, credentials.deviceId, status, received, null, Instant.now(), code, code)
                    if (receipts.saveResult(result, type)) deliverResult(credentials, result, type)
                    return@forEach
                }
                // This durable marker is written before processing is acknowledged
                // or any side effect begins. A process interruption fails closed.
                if (!receipts.markStarted(command.id, type, received, started)) return@forEach
                val processing = CommandResult(command.id, credentials.deviceId, "PROCESSING", received, started, null)
                if (runCatching { api.acknowledgeCommand(credentials, processing) }.isFailure) return@forEach
                if (command.type.uppercase() == "REBOOT") {
                    if (!OoroDeviceAdminReceiver.canManagePower(context)) {
                        val unsupported = CommandResult(command.id, credentials.deviceId, "UNSUPPORTED", received, started, Instant.now(), "DEVICEOS_POLICY_REQUIRED", "Device reboot belongs to DeviceOS/OEM policy and is unsupported by Screen Player")
                        if (receipts.saveResult(unsupported, type)) deliverResult(credentials, unsupported, type)
                        return@forEach
                    }
                    val accepted = CommandResult(command.id, credentials.deviceId, "SUCCEEDED", received, started, Instant.now())
                    if (receipts.saveResult(accepted, type) && runCatching { api.acknowledgeCommand(credentials, accepted) }.isSuccess && receipts.markAcknowledged(command.id)) OoroDeviceAdminReceiver.reboot(context)
                    return@forEach
                }
                if (type in setOf("RESTART_PLAYER", "RESTART_APP")) {
                    val receiptSaved = receipts.markWaitingForResume(command.id, type, received, started)
                    if (!receiptSaved) return@forEach
                    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
                        ?.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK or android.content.Intent.FLAG_ACTIVITY_CLEAR_TOP)
                        ?.putExtra(RESTART_PLAYER_COMMAND_EXTRA, command.id)
                    runCatching { launch?.let(context::startActivity) ?: error("launch intent unavailable") }
                        .onFailure { error ->
                            val failed = CommandResult(command.id, credentials.deviceId, "FAILED", received, started, Instant.now(), "PLAYER_RESTART_FAILED", com.ooro.screenplayer.sanitizeDiagnosticError(error.message))
                            if (receipts.saveResult(failed, type)) deliverResult(credentials, failed, type)
                        }
                    return@forEach
                }
                val result = runCatching {
                    execute(command, credentials)
                    CommandResult(command.id, credentials.deviceId, "SUCCEEDED", received, started, Instant.now())
                }.getOrElse { error ->
                    val unsupported = error is UnsupportedOperationException
                    CommandResult(command.id, credentials.deviceId, if (unsupported) "UNSUPPORTED" else "FAILED", received, started, Instant.now(), if (unsupported) "UNSUPPORTED_COMMAND" else "COMMAND_FAILED", com.ooro.screenplayer.sanitizeDiagnosticError(error.message))
                }
                if (receipts.saveResult(result, type)) deliverResult(credentials, result, type)
            }
        } catch (error: Throwable) {
            Log.w("OoroScreen", "command poll failed displayId=${credentials.screenId} failure=${error::class.java.simpleName}")
            throw error
        }
    }
    suspend fun confirmPlayerResumed(commandId: String?) {
        if (commandId.isNullOrBlank() || !validDeviceCommandId(commandId)) return
        val credentials = store.credentials() ?: return
        val receipt = receipts.get(commandId)?.takeIf { playerResumeMayAcknowledge(commandId, it) } ?: return
        val result = CommandResult(commandId, credentials.deviceId, "SUCCEEDED", receipt.receivedAt, receipt.startedAt, Instant.now())
        if (receipts.saveResult(result, receipt.commandType)) deliverResult(credentials, result, receipt.commandType)
    }

    private suspend fun deliverResult(credentials: com.ooro.screenplayer.model.DeviceCredentials, result: CommandResult, commandType: String? = receipts.get(result.commandId)?.commandType) {
        runCatching { api.acknowledgeCommand(credentials, result) }
            .onSuccess {
                receipts.markAcknowledged(result.commandId)
                if (commandType == "UNPAIR" && result.status == "SUCCEEDED") store.clear()
            }
            .onFailure { error -> Log.w("OoroScreen", "command acknowledgement retained for retry commandId=${result.commandId} status=${result.status} failure=${error::class.java.simpleName}") }
    }

    private suspend fun execute(command: DeviceCommand, credentials: com.ooro.screenplayer.model.DeviceCredentials) { when (command.type.uppercase()) { "REFRESH_MANIFEST", "SYNC_MANIFEST" -> refreshManifest(credentials); "HEALTH_CHECK" -> Unit; "WAKE" -> if (!ScreenPowerController.wake(context)) error("screen wake failed"); "SLEEP" -> if (!ScreenPowerController.sleep(context)) throw UnsupportedOperationException("sleep requires Android Device Owner management"); "CLEAR_CACHE", "CLEAR_UNUSED_CACHE" -> { AssetManager(context).clear(); refreshManifest(credentials) }; "UNPAIR" -> Unit; else -> throw UnsupportedOperationException("Unsupported command: ${command.type}") } }
    private suspend fun refreshManifest(credentials: com.ooro.screenplayer.model.DeviceCredentials) { val db = OoroDatabase.get(context); val assets = AssetManager(context); val manifest = api.manifest(credentials); val receivedAt = Instant.now(); check(com.ooro.screenplayer.manifestIsAuthorizedAt(manifest, receivedAt)) { "manifest authorization is missing or expired" }; val required = manifest.items.filter { it.url.isNotBlank() }; val cached = required.mapNotNull { assets.ensure(it) }; manifest.sponsoredItem?.let { sponsor -> runCatching { assets.ensure(sponsor) } }; if (!com.ooro.screenplayer.canCommitManifestResponse(manifest, required.size, cached.size, Instant.now())) error("manifest is expired or required assets are unavailable"); db.manifestDao().put(ManifestEntity(version = manifest.version, timezone = manifest.timezone, validUntil = manifest.validUntil?.toString(), json = ManifestCodec.encode(manifest))); ManifestRefreshBus.request() }
}
