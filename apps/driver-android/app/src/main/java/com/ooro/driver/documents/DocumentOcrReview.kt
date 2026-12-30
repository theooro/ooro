package com.ooro.driver.documents

import android.net.Uri
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Button
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import com.ooro.driver.BuildConfig
import com.ooro.driver.DriverAppViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
fun DocumentOcrReview(vm: DriverAppViewModel, uri: Uri, mime: String, rotation: Int, cropSquare: Boolean) {
    if (!BuildConfig.ENABLE_DOCUMENT_OCR) return
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var suggestion by remember(uri, rotation, cropSquare) { mutableStateOf<DocumentOcrSuggestion?>(null) }
    var suggestionOwner by remember(uri, rotation, cropSquare) { mutableStateOf<String?>(null) }
    var busy by remember(uri, rotation, cropSquare) { mutableStateOf(false) }
    var status by remember(uri, rotation, cropSquare) { mutableStateOf("") }
    Column(Modifier.fillMaxWidth()) {
        Text("Optional on-device name suggestion. It does not verify identity. You can enter your name manually.")
        OutlinedButton(enabled = !busy && mime in listOf("image/jpeg", "image/png"), onClick = {
            busy = true
            suggestionOwner = vm.profile.value?.id
            scope.launch {
                try {
                    val image = withContext(Dispatchers.IO) { DocumentOcrImage.read(context.contentResolver, uri, rotation, cropSquare) }
                    try { suggestion = BundledDocumentOcr().suggest(image) } finally { image.recycle() }
                    status = if (suggestion == null) "No reliable name found. Keep the manual profile entry." else "Review and edit before applying."
                } catch (cancelled: CancellationException) { throw cancelled }
                catch (_: Exception) { status = "Reading is unavailable. Keep the manual profile entry." }
                finally { busy = false }
            }
        }) { Text(if (busy) "Reading on device…" else "Read name on this device") }
        if (status.isNotEmpty()) Text(status)
        suggestion?.let { result ->
            DocumentOcrSuggestionReview(result) { edited ->
                val profile = vm.profile.value
                if (profile != null && profile.id == suggestionOwner) vm.saveProfile(edited, profile.email.orEmpty(), profile.phone, profile.city.orEmpty(), profile.language)
                suggestion = null
                status = if (profile != null && profile.id == suggestionOwner) "Profile change submitted. Document verification remains separate." else "Account changed. Discarded the suggestion."
            }
        }
    }
}

@Composable
fun DocumentOcrSuggestionReview(suggestion: DocumentOcrSuggestion, apply: (String) -> Unit) {
    var edited by remember(suggestion) { mutableStateOf(suggestion.name) }
    OutlinedTextField(edited, { edited = it.take(80) }, label = { Text("Suggested name (editable)") }, modifier = Modifier.fillMaxWidth())
    Button(enabled = edited.isNotBlank(), onClick = { apply(edited.trim()) }) { Text("Use edited name") }
}
