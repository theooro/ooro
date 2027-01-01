package com.ooro.deviceagent

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Bundle
import android.view.ViewGroup
import android.widget.*
import androidx.core.content.ContextCompat
import com.ooro.deviceagent.data.SecureStore
import com.ooro.deviceagent.install.InstallResultReceiver
import com.ooro.deviceagent.kiosk.KioskPolicyController
import com.ooro.deviceagent.network.DeviceOsApi
import com.ooro.deviceagent.sync.WorkScheduler
import com.ooro.deviceagent.sync.capabilities

class MainActivity : Activity() {
    private val approvalReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) { launchPendingApproval() }
    }

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(48, 48, 48, 48) }
        val title = TextView(this).apply { text = "OORO DeviceOS\nManaged policy controller"; textSize = 22f }
        val status = TextView(this).apply { textSize = 14f }
        val policyStatus = TextView(this).apply { textSize = 14f }
        val linkStatus = TextView(this).apply {
            textSize = 14f
            text = "Link relay · ${com.ooro.link.LinkBleCapabilities.inspect(this@MainActivity, com.ooro.link.LinkBleCapabilities.Role.SCREEN_PERIPHERAL, BuildConfig.LINK_ENABLED).state.name.replace('_', ' ')}"
        }
        val code = EditText(this).apply { hint = "Existing OORO pairing code"; inputType = 1 }
        val button = Button(this).apply { text = "Enroll agent" }
        val rotate = Button(this).apply { text = "Rotate stored credential"; isEnabled = false }
        val applyKiosk = Button(this).apply { text = "Apply managed kiosk policy" }
        root.addView(title); root.addView(status, ViewGroup.LayoutParams(-1, -2)); root.addView(linkStatus, ViewGroup.LayoutParams(-1, -2)); root.addView(policyStatus, ViewGroup.LayoutParams(-1, -2)); root.addView(applyKiosk, ViewGroup.LayoutParams(-1, -2)); root.addView(code, ViewGroup.LayoutParams(-1, -2)); root.addView(button, ViewGroup.LayoutParams(-1, -2)); root.addView(rotate, ViewGroup.LayoutParams(-1, -2))
        setContentView(root)

        val store = SecureStore(this)
        val current = store.credentials()
        val kiosk = KioskPolicyController(this)
        var lastPolicyResult = "No policy operation requested"
        val renderKioskStatus = {
            val facts = kiosk.status()
            policyStatus.text = listOf(
                "Device Owner status: ${if (facts.deviceOwner) "DeviceOS Agent owns device" else "DeviceOS Agent is not Device Owner"}",
                "Device Owner identity: ${facts.ownerIdentity}",
                "HOME handler: ${facts.homeHandler}",
                "DeviceOS Agent Lock Task allowlisted: ${facts.agentAllowlisted}",
                "Screen Player Lock Task allowlisted: ${facts.screenPlayerAllowlisted}",
                "Lock Task active: ${facts.lockTaskActive}",
                "Last policy operation: $lastPolicyResult",
            ).joinToString("\n")
            applyKiosk.isEnabled = facts.deviceOwner
        }
        status.text = if (current == null) "Not enrolled. Observation mode does not require Device Owner." else "Enrolled for display ${current.displayId}."
        renderKioskStatus()
        applyKiosk.setOnClickListener {
            applyKiosk.isEnabled = false
            val result = kiosk.apply()
            lastPolicyResult = result.name
            renderKioskStatus()
        }
        rotate.isEnabled = current != null
        button.setOnClickListener {
            val pairingCode = code.text.toString().trim(); button.isEnabled = false
            Thread {
                try {
                    val credentials = DeviceOsApi().enroll(pairingCode, capabilities(this)); store.save(credentials)
                    runOnUiThread { status.text = "Enrolled. Sync scheduled."; button.isEnabled = true; rotate.isEnabled = true; WorkScheduler.enqueue(this) }
                } catch (error: Throwable) { runOnUiThread { status.text = "Enrollment failed: ${error.message}"; button.isEnabled = true } }
            }.start()
        }
        rotate.setOnClickListener {
            val credentials = store.credentials() ?: return@setOnClickListener; rotate.isEnabled = false
            Thread {
                try {
                    val rotated = DeviceOsApi().rotateCredential(credentials); store.save(rotated)
                    runOnUiThread { status.text = "Credential rotated. Sync scheduled."; rotate.isEnabled = true; WorkScheduler.enqueue(this) }
                } catch (error: Throwable) { runOnUiThread { status.text = "Credential rotation failed: ${error.message}"; rotate.isEnabled = true } }
            }.start()
        }
    }

    override fun onStart() {
        super.onStart()
        val filter = IntentFilter(InstallResultReceiver.PENDING_APPROVAL_ACTION)
        ContextCompat.registerReceiver(this, approvalReceiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
        launchPendingApproval()
    }

    override fun onStop() { unregisterReceiver(approvalReceiver); super.onStop() }

    private fun launchPendingApproval() {
        val prefs = getSharedPreferences("install_approval", MODE_PRIVATE)
        val uri = prefs.getString("uri", null) ?: return
        prefs.edit().remove("uri").apply()
        runCatching { startActivity(Intent.parseUri(uri, Intent.URI_INTENT_SCHEME)) }
    }
}
