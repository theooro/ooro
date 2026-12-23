package com.ooro.screenplayer

import android.content.Intent
import android.os.SystemClock
import android.provider.Settings
import androidx.activity.compose.setContent
import androidx.test.core.app.ActivityScenario
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import com.ooro.screenplayer.api.HttpDeviceApi
import com.ooro.screenplayer.model.DeviceCredentials
import com.ooro.screenplayer.model.DisplayLayout
import java.io.File
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test

/** Local-only fixture. The test runner passes disposable credentials through private app storage. */
class RadiusDeliveryTest {
    @Test fun fundedImageOnEmptyScreen() {
        assumeDisposableEmulator()
        val inst = InstrumentationRegistry.getInstrumentation()
        val context = inst.targetContext
        val seed = File(context.cacheDir, "radius-local-fixture")
        assumeTrue(seed.isFile && BuildConfig.DEBUG && BuildConfig.API_BASE_URL == "http://10.0.2.2:18337")
        val fixture = JSONObject(seed.readText())
        check(seed.delete())
        val id = fixture.getString("displayId")
        val credentials = DeviceCredentials("fixture", id, "test", fixture.getString("token"), "Test")
        val api = HttpDeviceApi(BuildConfig.API_BASE_URL)
        val device = UiDevice.getInstance(inst)
        prepareDisposableEmulatorUi(device)
        context.assets.open("render-test/landscape.png").use { input ->
            File(context.cacheDir, "radius-image").outputStream().use { input.copyTo(it) }
        }
        ActivityScenario.launch<RenderTestActivity>(Intent(context, RenderTestActivity::class.java)).use { scenario ->
            device.wait(Until.findObject(By.text("Got it")), 1000)?.click()
            val manifest = runBlocking { api.manifest(credentials, null) }
            check(manifest.screenId == id && manifest.items.isEmpty() && manifest.radiusPolicy == 1 &&
                manifest.layout == DisplayLayout.FULLSCREEN_AD)
            val boot = Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT)
            val lease = issueOfflineAuthorization(id, manifest.generatedAt, manifest.validUntil,
                manifest.authenticatedServerTime, SystemClock.elapsedRealtime(), boot)
            val inside = java.util.concurrent.atomic.AtomicBoolean(true)
            val client = RadiusClient(context, api, { credentials },
                { RadiusFix(if (inside.get()) 12.0 else 13.0, 77.0, 5.0, SystemClock.elapsedRealtime()) }) {
                trustedScheduleTime(lease, id, SystemClock.elapsedRealtime(), boot)
            }
            scenario.onActivity { activity -> activity.setContent { RadiusFill(client, manifest) } }
            val creative = By.desc("OORO local creative")
            assertTrue("radius image did not draw", device.wait(Until.hasObject(creative), 25000))
            // Leave during playback. No completion or debit may survive the interruption.
            inside.set(false)
            assertTrue("creative persisted outside fence", device.wait(Until.gone(creative), 3000))
            scenario.onActivity { it.setContent { } }
            SystemClock.sleep(22000) // six-second fixture plus the server's 15-second permit grace
            check(!context.getSharedPreferences("radius_proofs_v1", android.content.Context.MODE_PRIVATE).contains(id))
            inside.set(true)
            scenario.onActivity { it.setContent { RadiusFill(client, manifest) } }
            assertTrue("no re-entry after hold expiry", device.wait(Until.hasObject(creative), 15000))
            val dir = File(context.getExternalFilesDir(null), "render-test-screenshots")
            dir.mkdirs()
            assertTrue(device.takeScreenshot(File(dir, "radius-local.png")))
            assertTrue(device.wait(Until.gone(creative), 20000))
            assertTrue(runBlocking { client.retry() })
        }
    }
}
