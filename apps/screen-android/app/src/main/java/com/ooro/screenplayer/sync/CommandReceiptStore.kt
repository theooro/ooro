package com.ooro.screenplayer.sync

import android.content.Context
import android.content.SharedPreferences
import com.ooro.screenplayer.api.CommandResult
import org.json.JSONObject
import java.time.Instant

internal data class StoredCommandReceipt(
    val commandId: String,
    val phase: String,
    val receivedAt: Instant,
    val startedAt: Instant?,
    val result: CommandResult?,
    val commandType: String? = null,
)

/** Durable local command receipts let duplicate delivery retry only the acknowledgement. */
internal class CommandReceiptStore(context: Context) {
    private val prefs: SharedPreferences = context.getSharedPreferences("ooro_commands", Context.MODE_PRIVATE)

    fun get(commandId: String): StoredCommandReceipt? = prefs.getString(key(commandId), null)?.let(::decode)

    fun pendingAcknowledgements(): List<StoredCommandReceipt> = prefs.all
        .filterKeys { it.startsWith(PREFIX) }
        .values.mapNotNull { (it as? String)?.let(::decode) }
        .filter { it.phase == PHASE_RESULT && it.result != null }
        .sortedBy { it.receivedAt }

    fun startedReceipts(): List<StoredCommandReceipt> = prefs.all
        .filterKeys { it.startsWith(PREFIX) }
        .values.mapNotNull { (it as? String)?.let(::decode) }
        .filter { it.phase == PHASE_STARTED }
        .sortedBy { it.receivedAt }

    fun markStarted(commandId: String, commandType: String, receivedAt: Instant, startedAt: Instant): Boolean =
        save(StoredCommandReceipt(commandId, PHASE_STARTED, receivedAt, startedAt, null, commandType))

    fun markWaitingForResume(commandId: String, commandType: String, receivedAt: Instant, startedAt: Instant): Boolean =
        save(StoredCommandReceipt(commandId, PHASE_WAITING_FOR_RESUME, receivedAt, startedAt, null, commandType))

    fun saveResult(result: CommandResult, commandType: String? = null): Boolean {
        val previous = get(result.commandId)
        return save(StoredCommandReceipt(result.commandId, PHASE_RESULT, previous?.receivedAt ?: result.receivedAt, previous?.startedAt ?: result.startedAt, result, previous?.commandType ?: commandType))
    }

    fun markAcknowledged(commandId: String): Boolean {
        val previous = get(commandId) ?: return false
        return save(previous.copy(phase = PHASE_ACKED))
    }

    private fun save(receipt: StoredCommandReceipt): Boolean {
        val committed = prefs.edit().putString(key(receipt.commandId), encode(receipt)).commit()
        if (committed) pruneAcknowledged()
        return committed
    }

    private fun pruneAcknowledged() {
        val rows = prefs.all.filterKeys { it.startsWith(PREFIX) }
            .values.mapNotNull { (it as? String)?.let(::decode) }
            .sortedBy { it.receivedAt }
        val excess = (rows.size - MAX_RECEIPTS).coerceAtLeast(0)
        if (excess == 0) return
        val removable = rows.filter { it.phase == PHASE_ACKED }.take(excess)
        if (removable.isNotEmpty()) prefs.edit().also { edit -> removable.forEach { edit.remove(key(it.commandId)) } }.commit()
    }

    private fun encode(receipt: StoredCommandReceipt): String = JSONObject()
        .put("commandId", receipt.commandId)
        .put("phase", receipt.phase)
        .put("receivedAt", receipt.receivedAt.toString())
        .put("startedAt", receipt.startedAt?.toString())
        .put("commandType", receipt.commandType)
        .put("result", receipt.result?.let(::encodeResult))
        .toString()

    private fun decode(value: String): StoredCommandReceipt? = runCatching {
        val json = JSONObject(value)
        StoredCommandReceipt(
            commandId = json.getString("commandId"),
            phase = json.getString("phase"),
            receivedAt = Instant.parse(json.getString("receivedAt")),
            startedAt = json.optString("startedAt").takeIf { it.isNotBlank() && it != "null" }?.let(Instant::parse),
            result = json.optJSONObject("result")?.let(::decodeResult),
            commandType = json.optString("commandType").takeIf { it.isNotBlank() && it != "null" },
        )
    }.getOrNull()

    private fun encodeResult(result: CommandResult) = JSONObject()
        .put("commandId", result.commandId)
        .put("deviceId", result.deviceId)
        .put("status", result.status)
        .put("receivedAt", result.receivedAt.toString())
        .put("startedAt", result.startedAt?.toString())
        .put("completedAt", result.completedAt?.toString())
        .put("errorCode", result.errorCode)
        .put("errorMessage", result.errorMessage)

    private fun decodeResult(json: JSONObject) = CommandResult(
        commandId = json.getString("commandId"),
        deviceId = json.getString("deviceId"),
        status = json.getString("status"),
        receivedAt = Instant.parse(json.getString("receivedAt")),
        startedAt = json.optString("startedAt").takeIf { it.isNotBlank() && it != "null" }?.let(Instant::parse),
        completedAt = json.optString("completedAt").takeIf { it.isNotBlank() && it != "null" }?.let(Instant::parse),
        errorCode = json.optString("errorCode").takeIf { it.isNotBlank() && it != "null" },
        errorMessage = json.optString("errorMessage").takeIf { it.isNotBlank() && it != "null" },
    )

    private fun key(commandId: String) = "$PREFIX$commandId"

    companion object {
        private const val PREFIX = "receipt:"
        private const val MAX_RECEIPTS = 200
        const val PHASE_STARTED = "STARTED"
        const val PHASE_WAITING_FOR_RESUME = "WAITING_FOR_RESUME"
        const val PHASE_RESULT = "RESULT"
        const val PHASE_ACKED = "ACKED"
    }
}
