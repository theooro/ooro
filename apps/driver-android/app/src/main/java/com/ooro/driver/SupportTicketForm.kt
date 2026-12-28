package com.ooro.driver

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

data class SupportSubmission(val id: String, val description: String)

@Composable
internal fun SupportTicketForm(
    submitting: Boolean,
    submission: SupportSubmission?,
    onSubmit: (String, String) -> Unit,
    onSubmissionHandled: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    var category by rememberSaveable { mutableStateOf("GENERAL") }
    var description by rememberSaveable { mutableStateOf("") }
    LaunchedEffect(submission?.id) {
        submission?.let { completed ->
            if (description.trim() == completed.description) description = ""
            onSubmissionHandled(completed.id)
        }
    }
    Column(modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)
        .verticalScroll(rememberScrollState()).imePadding().padding(20.dp)) {
        Text("Help & Safety", fontSize = 28.sp, fontWeight = FontWeight.SemiBold)
        Text("Get help without distracting from driving.", Modifier.padding(top = 8.dp), color = Color.Gray)
        Spacer(Modifier.height(16.dp))
        Text("Report an issue", fontWeight = FontWeight.SemiBold)
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            listOf("GENERAL", "DISPLAY", "PAYMENT", "RIDE").forEach { value ->
                TextButton({ category = value }, enabled = !submitting) { Text(if (category == value) "✓ $value" else value) }
            }
        }
        OutlinedTextField(description, { description = it.take(2000) }, label = { Text("Describe the issue") },
            minLines = 4, enabled = !submitting, modifier = Modifier.fillMaxWidth().testTag("support-description"))
        Button({ onSubmit(category, description.trim()) }, Modifier.fillMaxWidth().padding(top = 12.dp)
            .testTag("support-submit"), enabled = description.trim().length >= 10 && !submitting) {
            Text(if (submitting) "Submitting…" else "Submit support request")
        }
        Spacer(Modifier.height(20.dp))
        Text("Support tickets are not an emergency service. Contact local emergency services directly if there is immediate danger.",
            color = Color.Gray, fontSize = 13.sp)
    }
}
