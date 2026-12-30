package com.ooro.link

import android.Manifest
import android.bluetooth.BluetoothManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import java.util.UUID

/** A probe only. No scanner, advertiser, bonding prompt or GATT service starts as a side effect. */
object LinkBleCapabilities {
    val SERVICE_UUID: UUID = UUID.fromString("f738a71b-bc84-447c-a190-456b38f419b7")
    enum class Role { PHONE_CENTRAL, SCREEN_PERIPHERAL }
    enum class State { DISABLED, UNSUPPORTED, PERMISSION_REQUIRED, BLUETOOTH_OFF, READY_FOR_ACCEPTANCE }
    data class Status(val state: State, val missingPermissions: List<String> = emptyList())

    fun inspect(context: Context, role: Role, featureEnabled: Boolean = false): Status {
        if (!featureEnabled) return Status(State.DISABLED)
        if (!context.packageManager.hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE)) return Status(State.UNSUPPORTED)
        val permissions = if (Build.VERSION.SDK_INT >= 31) listOf(Manifest.permission.BLUETOOTH_CONNECT,
            if (role == Role.PHONE_CENTRAL) Manifest.permission.BLUETOOTH_SCAN else Manifest.permission.BLUETOOTH_ADVERTISE)
        else if (role == Role.PHONE_CENTRAL) listOf(Manifest.permission.ACCESS_FINE_LOCATION) else emptyList()
        val missing = permissions.filter { context.checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        if (missing.isNotEmpty()) return Status(State.PERMISSION_REQUIRED, missing)
        val adapter = (context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter ?: return Status(State.UNSUPPORTED)
        if (!adapter.isEnabled) return Status(State.BLUETOOTH_OFF)
        if (role == Role.SCREEN_PERIPHERAL && !adapter.isMultipleAdvertisementSupported) return Status(State.UNSUPPORTED)
        // Ready to test is deliberately not a claim of an authenticated connection or internet reachability.
        return Status(State.READY_FOR_ACCEPTANCE)
    }
}
