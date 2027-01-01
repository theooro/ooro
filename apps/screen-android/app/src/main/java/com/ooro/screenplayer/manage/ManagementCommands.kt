package com.ooro.screenplayer.manage

import android.app.admin.DevicePolicyManager
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import com.ooro.screenplayer.sync.StartPermission
import org.json.JSONObject
import java.time.Instant

internal data class CommandResult(val status: String, val errorCode: String? = null)
internal data class CommandReceipt(val command: DeviceOsCommand, val started: Boolean = false,
    val result: CommandResult? = null, val acknowledged: Boolean = false, val sequence: Long = 0)
internal interface CommandJournal {
    fun all(deviceId: String): List<CommandReceipt>
    fun put(deviceId: String, receipt: CommandReceipt)
}

/** Results survive failed acknowledgements. An interrupted action is never silently repeated. */
internal class CommandProcessor(
    private val journal: CommandJournal,
    private val fetch: () -> List<DeviceOsCommand>,
    private val acknowledge: (String, CommandResult) -> Unit,
    /** Asks the server whether the command may start now and returns the status it holds. */
    private val requestStart: (String) -> String?,
    private val execute: (DeviceOsCommand) -> CommandResult,
    private val now: () -> Instant = Instant::now,
) {
    fun poll(deviceId: String) = synchronized(lock) {
        // Recover before polling: the server currently delivers each command only once.
        journal.all(deviceId).sortedBy { it.sequence }.filterNot { it.acknowledged }.forEach { process(deviceId, it) }
        val known = journal.all(deviceId).associateBy { it.command.id }.toMutableMap()
        var sequence = (known.values.maxOfOrNull { it.sequence } ?: 0) + 1
        // Persist the complete returned batch before acknowledging or executing any action.
        fetch().forEach { command ->
            if (command.id !in known) {
                val receipt = CommandReceipt(command, sequence = sequence++)
                journal.put(deviceId, receipt)
                known[command.id] = receipt
            }
        }
        journal.all(deviceId).sortedBy { it.sequence }.filterNot { it.acknowledged }.forEach { process(deviceId, it) }
    }

    private fun process(deviceId: String, receipt: CommandReceipt) {
        val result = receipt.result ?: when {
            receipt.started -> CommandResult("FAILED", "COMMAND_INTERRUPTED")
            expired(receipt) -> CommandResult("FAILED", "COMMAND_EXPIRED")
            else -> {
                // A journalled command may have been cancelled since: an old answer never starts one.
                when (startPermission(receipt.command.id)) {
                    StartPermission.AUTHORIZED -> Unit
                    StartPermission.UNVERIFIED -> return
                    StartPermission.CLOSED -> {
                        journal.put(deviceId, receipt.copy(result = CommandResult("FAILED", "COMMAND_CLOSED"), acknowledged = true))
                        return
                    }
                }
                // The answer may have taken as long as a timeout to arrive.
                if (expired(receipt)) CommandResult("FAILED", "COMMAND_EXPIRED")
                else {
                    journal.put(deviceId, receipt.copy(started = true))
                    execute(receipt.command)
                }
            }
        }
        val finished = receipt.copy(started = true, result = result)
        journal.put(deviceId, finished)
        try {
            acknowledge(receipt.command.id, result)
        } catch (error: IllegalStateException) {
            // The server no longer holds this command, so it can never be acknowledged.
            if (error.message?.startsWith("API_404") != true) throw error
        }
        journal.put(deviceId, finished.copy(acknowledged = true))
    }

    private fun expired(receipt: CommandReceipt) = receipt.command.expiresAt?.let { !now().isBefore(Instant.parse(it)) } == true

    private fun startPermission(commandId: String): StartPermission = try {
        com.ooro.screenplayer.sync.startPermission(requestStart(commandId))
    } catch (error: IllegalStateException) {
        // Any other failure ends this poll, and the command waits for the next one.
        if (error.message?.startsWith("API_404") != true && error.message?.contains("COMMAND_EXPIRED") != true) throw error
        StartPermission.CLOSED
    }

    companion object { private val lock = Any() }
}

internal class PreferencesCommandJournal(context: Context) : CommandJournal {
    private val prefs = context.getSharedPreferences("deviceos_command_receipts_v1", Context.MODE_PRIVATE)
    override fun all(deviceId: String): List<CommandReceipt> = prefs.all.filterKeys { it.startsWith("$deviceId:") }.values.map { raw ->
        val json = JSONObject(raw as String)
        val result = json.optString("status").takeIf { it.isNotBlank() }?.let { CommandResult(it, json.optString("errorCode").takeIf(String::isNotBlank)) }
        CommandReceipt(DeviceOsCommand(json.getString("id"), json.getString("type"), json.getString("package"), null,
            json.optString("expiresAt").takeIf(String::isNotBlank)), json.getBoolean("started"), result, json.getBoolean("acknowledged"), json.optLong("sequence", 0))
    }
    override fun put(deviceId: String, receipt: CommandReceipt) {
        val command = receipt.command
        val json = JSONObject().put("id", command.id).put("type", command.commandType).put("package", command.packageName)
            .put("expiresAt", command.expiresAt).put("started", receipt.started).put("acknowledged", receipt.acknowledged)
            .put("sequence", receipt.sequence).put("status", receipt.result?.status).put("errorCode", receipt.result?.errorCode)
        check(prefs.edit().putString("$deviceId:${command.id}", json.toString()).commit()) { "COMMAND_RECEIPT_WRITE_FAILED" }
    }
}

internal fun pollCommands(context: Context, credentials: ManagementCredentials, api: ManagementApi) {
    CommandProcessor(PreferencesCommandJournal(context), { api.commands(credentials) },
        { id, result -> api.acknowledgeCommand(credentials, id, result.status, result.errorCode) },
        { id -> api.startCommand(credentials, id) },
        { command -> executeCommand(context, command) }).poll(credentials.managedDeviceId)
}

private fun executeCommand(context: Context, command: DeviceOsCommand): CommandResult {
    // Never turn a remote command into an unrestricted shell or root operation.
    val manager = context.getSystemService(DevicePolicyManager::class.java)
    if (!manager.isDeviceOwnerApp(context.packageName)) return CommandResult("UNSUPPORTED", "DEVICE_OWNER_REQUIRED")
    if (command.commandType != "RESTART_APP") return CommandResult("UNSUPPORTED", "COMMAND_EXECUTION_UNSUPPORTED")
    val info = try { context.packageManager.getApplicationInfo(command.packageName, 0) }
        catch (_: android.content.pm.PackageManager.NameNotFoundException) { return CommandResult("FAILED", "APPLICATION_NOT_INSTALLED") }
    if (command.packageName == context.packageName || info.flags and (ApplicationInfo.FLAG_SYSTEM or ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) != 0) {
        return CommandResult("FAILED", "PROTECTED_APPLICATION")
    }
    val intent = context.packageManager.getLaunchIntentForPackage(command.packageName)
        ?: return CommandResult("UNSUPPORTED", "APPLICATION_NOT_LAUNCHABLE")
    return try {
        context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
        // The platform accepted a task restart; this is not proof of playback or process health.
        CommandResult("SUCCEEDED")
    } catch (_: SecurityException) { CommandResult("FAILED", "APPLICATION_START_DENIED") }
}
