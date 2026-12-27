package com.ooro.driver

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.time.ZoneId
import java.time.format.DateTimeFormatter

val CONSENT_LANGUAGES = listOf("en" to "English", "kn" to "ಕನ್ನಡ", "te" to "తెలుగు", "hi" to "हिन्दी")
private val consentDate = DateTimeFormatter.ofPattern("d MMM yyyy, HH:mm")

/** Each purpose is agreed to or withdrawn on its own. The wording comes from the server with its version. */
@Composable
fun ConsentScreen(vm: DriverAppViewModel, onDone: () -> Unit) {
    val view by vm.consent.collectAsState()
    val message by vm.message.collectAsState()
    var withdrawing by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) { vm.loadConsent() }
    BackHandler(onBack = onDone)
    Column(Modifier.fillMaxSize().background(Color(0xFFF7F7F4)).verticalScroll(rememberScrollState()).padding(24.dp)) {
        Spacer(Modifier.height(28.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            CONSENT_LANGUAGES.forEach { (code, name) -> TextButton({ vm.loadConsent(code) }) { Text(if (view?.locale == code) "✓ $name" else name) } }
        }
        val current = view
        if (current == null) {
            Text(stringResource(R.string.consent_unavailable_offline), Modifier.padding(top = 16.dp))
            OutlinedButton({ vm.loadConsent() }, Modifier.padding(top = 8.dp)) { Text(stringResource(R.string.consent_retry)) }
            TextButton(onDone) { Text(stringResource(R.string.consent_close)) }
            return@Column
        }
        Text(current.labels.heading, fontSize = 28.sp, fontWeight = FontWeight.SemiBold)
        if (current.items.any { it.draft }) Text(current.labels.draft, Modifier.padding(top = 8.dp), color = Color(0xFF9B2020), fontWeight = FontWeight.SemiBold)
        current.items.forEach { item ->
            Card(Modifier.fillMaxWidth().padding(top = 16.dp)) {
                Column(Modifier.padding(16.dp)) {
                    Text(item.title, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
                    Text(item.body, Modifier.padding(top = 8.dp), lineHeight = 22.sp)
                    val state = when (item.state) { "GRANTED" -> current.labels.granted; "WITHDRAWN" -> current.labels.withdrawn; "OUTDATED" -> current.labels.outdated; else -> current.labels.missing }
                    Text("v${item.version} · $state" + (item.changedAt?.let { " · " + consentDate.format(it.atZone(ZoneId.systemDefault())) } ?: ""), Modifier.padding(top = 10.dp), color = Color.Gray, fontSize = 12.sp)
                    if (item.state == "GRANTED") Unit
                    else if (item.collectable) Button({ vm.grantConsent(item) }, Modifier.fillMaxWidth().padding(top = 10.dp)) { Text(current.labels.agree) }
                    else Text(current.labels.unavailable, Modifier.padding(top = 10.dp), color = Color(0xFF9B2020))
                    // Also offered to drivers tracked on the earlier permissions, who never agreed on this screen.
                    if (item.state == "GRANTED" || item.canWithdraw) OutlinedButton({ withdrawing = item.purpose }, Modifier.fillMaxWidth().padding(top = 10.dp)) { Text(current.labels.withdraw) }
                }
            }
        }
        message?.let { Text(it, Modifier.padding(top = 12.dp), color = Color(0xFF9B2020)) }
        // Never a dead end: while consent cannot be collected the driver can still move on, and duty stays blocked.
        Button(onDone, Modifier.fillMaxWidth().padding(top = 16.dp), enabled = current.mayProceed) { Text(current.labels.continueLabel) }
        TextButton(onDone) { Text(stringResource(R.string.consent_close)) }
        if (current.history.isNotEmpty()) {
            Text(current.labels.history, Modifier.padding(top = 20.dp), fontWeight = FontWeight.SemiBold)
            current.history.forEach { entry ->
                val title = current.items.firstOrNull { it.purpose == entry.purpose }?.title ?: entry.purpose
                val action = if (entry.action == "GRANTED") current.labels.granted else current.labels.withdrawn
                Text("${consentDate.format(entry.at.atZone(ZoneId.systemDefault()))} · $title · $action · v${entry.version}", Modifier.padding(top = 6.dp), color = Color.Gray, fontSize = 12.sp)
            }
        }
    }
    withdrawing?.let { purpose ->
        AlertDialog(
            onDismissRequest = { withdrawing = null },
            title = { Text(view?.labels?.withdraw.orEmpty()) },
            text = { Text(view?.labels?.withdrawEffect?.ifBlank { null } ?: view?.items?.firstOrNull { it.purpose == purpose }?.body.orEmpty()) },
            confirmButton = { TextButton({ vm.withdrawConsent(purpose); withdrawing = null }) { Text(view?.labels?.withdraw.orEmpty()) } },
            dismissButton = { TextButton({ withdrawing = null }) { Text(stringResource(R.string.consent_close)) } },
        )
    }
}
