package com.ooro.driver

import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@Composable
internal fun ScreenDimControl(vm: DriverAppViewModel) {
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf("") }
    val shifts by vm.shifts.collectAsState()
    LaunchedEffect(Unit) { vm.refreshShifts() }
    // One button per screen the driver may run: how a rental driver switches vehicle.
    shifts.forEach { option ->
        if (option.mine) OutlinedButton(onClick = { vm.endShift(option) }) { Text("End screen shift on ${option.registration}") }
        else OutlinedButton(onClick = { vm.startShift(option) }) { Text("Start screen shift on ${option.registration}") }
    }
    if (shifts.isEmpty()) Text("No screen is assigned to you yet. Ask your operator for access or a pairing code.")
    OutlinedButton(enabled = !busy, onClick = {
        busy = true
        message = "Checking active shift…"
        scope.launch {
            try {
                val request = vm.requestScreenDim()
                message = "Request queued. Waiting for the screen."
                repeat(24) {
                    delay(5000)
                    when (vm.screenDimStatus(request.id)) {
                        "ACKNOWLEDGED" -> { message = "Screen confirmed temporary dimming."; return@launch }
                        "FAILED", "CANCELLED", "EXPIRED", "UNAVAILABLE" -> {
                            message = "Dimming was not confirmed. Check your shift or contact support."
                            return@launch
                        }
                    }
                }
                message = "Request window ended without confirmation."
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                message = "Check your network and active shift. Calibrated screens allow one request every five minutes."
            } finally {
                busy = false
            }
        }
    }) { Text("Dim active shift screen for up to 2 minutes") }
    if (message.isNotEmpty()) Text(message)
}
