package com.ooro.screenplayer.manage

import android.content.Context
import android.content.Intent
import android.os.StatFs
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Button
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.ooro.screenplayer.sync.SyncWorker
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private data class ManagementStatus(val displayId: String?, val pendingCommands: Int, val installs: List<String>, val freeMegabytes: Long, val legacyAgent: Boolean)

private suspend fun readStatus(context: Context): ManagementStatus = withContext(Dispatchers.IO) {
    val credentials = ManagementStore(context).credentials()
    ManagementStatus(
        displayId = credentials?.displayId,
        pendingCommands = credentials?.let { PreferencesCommandJournal(context).all(it.managedDeviceId).count { receipt -> !receipt.acknowledged } } ?: 0,
        installs = InstallStateDbProvider.get(context).installStates().recent().map { it.state + (it.error?.let { error -> " ($error)" } ?: "") },
        freeMegabytes = StatFs(context.filesDir.absolutePath).availableBytes / 1_048_576,
        legacyAgent = runCatching { context.packageManager.getPackageInfo("com.ooro.deviceagent", 0) }.isSuccess,
    )
}

/** Staff only. Enrols this screen for device management; no credential is ever shown. */
@Composable internal fun ManagementPanel() {
    val context = LocalContext.current.applicationContext
    val activity = LocalContext.current
    val scope = rememberCoroutineScope()
    var status by remember { mutableStateOf<ManagementStatus?>(null) }
    var code by remember { mutableStateOf("") }
    var message by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var refresh by remember { mutableIntStateOf(0) }
    LaunchedEffect(refresh) { status = readStatus(context) }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        val current = status ?: return@Column
        Text(if (current.displayId == null) "Device management: not enrolled" else "Device management: enrolled", color = Color.White)
        Text("Pending commands: ${current.pendingCommands}", color = Color.White)
        Text("Updates: " + current.installs.ifEmpty { listOf("none") }.joinToString(), color = Color.White)
        Text("Free storage: ${current.freeMegabytes} MB", color = Color.White)
        if (current.legacyAgent) Text("The separate DeviceOS app is still installed. Enrol here with a new DeviceOS code; the server then stops the old app. Do not uninstall it yet.", color = Color(0xFFFFD166))
        OutlinedTextField(code, { code = it.take(32) }, label = { Text("DeviceOS enrollment code") }, singleLine = true)
        Button(enabled = !busy && code.isNotBlank(), onClick = {
            busy = true
            scope.launch {
                message = withContext(Dispatchers.IO) {
                    runCatching { ManagementStore(context).save(ManagementApi().enroll(code.trim(), capabilities(context))) }
                        .fold({ SyncWorker.enqueueNow(context); "Enrolled. Sync scheduled." }, { "Enrollment failed: ${it.message}" })
                }
                code = ""; busy = false; refresh++
            }
        }) { Text("Enrol device management") }
        message?.let { Text(it, color = Color.White) }
        val access = remember(refresh) { com.ooro.screenplayer.technician.TechnicianStore(context).recentAudit() }
        if (access.isNotEmpty()) Text("Technician access log:\n" + access.joinToString("\n"), color = Color(0xFF9AA4AE))
        // Android's own approval screen, opened only from here so passengers never see it.
        val approval = context.getSharedPreferences("install_approval", Context.MODE_PRIVATE).getString("uri", null)
        if (approval != null) Button(onClick = {
            context.getSharedPreferences("install_approval", Context.MODE_PRIVATE).edit().remove("uri").apply()
            runCatching { activity.startActivity(Intent.parseUri(approval, Intent.URI_INTENT_SCHEME)) }
            refresh++
        }) { Text("Review pending installation") }
    }
}
