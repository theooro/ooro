package com.ooro.driver.pulse

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.ooro.driver.DriverAppViewModel

/** Private, retrospective figures only. No live score, pay decisions or raw-route export. */
@Composable
fun PulsePanel(vm: DriverAppViewModel) {
    val state by vm.pulse.collectAsState()
    val dashboard by vm.dashboard.collectAsState()
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("Pulse trip insights", style = MaterialTheme.typography.titleMedium)
            if (!state.enabled) Text("Pulse pilot is disabled. No optional Pulse telemetry is collected.")
            else {
                state.message?.let { Text(it) }
                Text("Consent: ${state.consent?.state ?: "Not confirmed"}")
                Text(if (state.captureAllowed && state.queued < PulseNative.MAX_QUEUE && dashboard.dutySession != null) "Optional collection permitted during this duty. Coverage remains subject to location availability." else "Optional Pulse collection is stopped or paused.")
                Text("Queued points: ${state.queued}. Expired local points: ${state.expired}.")
                Text("Local optional points expire after 24 hours. Your pay and duty do not depend on Pulse.")
                state.consent?.let { consent ->
                    if (consent.draft) Text("Draft consent wording — not approved for production.")
                    Text(consent.title); Text(consent.body)
                    if (consent.state == "GRANTED") OutlinedButton(onClick = vm::withdrawPulseConsent) { Text("Stop Pulse and withdraw consent") }
                    else Button(onClick = vm::grantPulseConsent, enabled = consent.collectable && !state.busy && dashboard.dutySession == null) { Text("I agree to optional Pulse collection") }
                    if (dashboard.dutySession != null && consent.state != "GRANTED") Text("Review and agree while off duty.")
                }
                OutlinedButton(onClick = vm::refreshPulse, enabled = !state.busy) { Text("Refresh Pulse") }
                state.trips.forEach { trip ->
                    Text("Trip ${trip.startedAt}: ${trip.coverage?.let { "${(it * 100).toInt()}% measured" } ?: "Coverage unknown"}; ${trip.distanceMeters?.let { "${it.toInt()} m" } ?: "Distance unknown"}; ${trip.confidence ?: "Summary pending"}")
                }
            }
        }
    }
}
