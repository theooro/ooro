package com.ooro.driver

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp

/** India's single emergency number. */
private const val EMERGENCY_NUMBER = "112"

/**
 * Opens the phone's dialler and leaves the call to the driver. It needs no permission, sign-in or
 * connection to OORO, and claims nothing about help being on the way.
 */
@Composable
internal fun EmergencyCallCard() {
    val context = LocalContext.current
    var failed by remember { mutableStateOf(false) }
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(18.dp)) {
            Text("Emergency", style = MaterialTheme.typography.titleLarge)
            Text("Calls the national emergency service, not OORO.")
            Button(
                onClick = { failed = runCatching { context.startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:$EMERGENCY_NUMBER"))) }.isFailure },
                colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error, contentColor = MaterialTheme.colorScheme.onError),
            ) { Text("Call $EMERGENCY_NUMBER") }
            if (failed) Text("This device cannot place calls. Dial $EMERGENCY_NUMBER from a phone.", color = MaterialTheme.colorScheme.error)
        }
    }
}
