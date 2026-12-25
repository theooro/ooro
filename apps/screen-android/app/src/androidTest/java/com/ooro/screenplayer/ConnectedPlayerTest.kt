package com.ooro.screenplayer

import android.os.SystemClock
import androidx.lifecycle.ViewModelProvider
import androidx.test.core.app.ActivityScenario
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import java.io.File
import java.security.KeyStore
import java.security.cert.CertificateFactory
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManagerFactory
import org.json.JSONObject
import org.junit.Assume.assumeTrue
import org.junit.Test

/** Only the test process trusts the run-specific loopback certificate. */
class ConnectedPlayerTest {
    @Test fun pairAndPlayInMainActivity() {
        assumeDisposableEmulator()
        val inst = InstrumentationRegistry.getInstrumentation()
        val seed = File(inst.targetContext.cacheDir, "standard-fixture")
        assumeTrue(seed.exists() && BuildConfig.DEBUG && BuildConfig.API_BASE_URL == "http://10.0.2.2:18337")
        val fixture = JSONObject(seed.readText())
        check(seed.delete())
        val cert = CertificateFactory.getInstance("X.509").generateCertificate(fixture.getString("cert").byteInputStream())
        val store = KeyStore.getInstance(KeyStore.getDefaultType()).apply {
            load(null)
            setCertificateEntry("fixture", cert)
        }
        val factory = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm()).apply { init(store) }
        val previous = HttpsURLConnection.getDefaultSSLSocketFactory()
        val device = UiDevice.getInstance(inst)
        prepareDisposableEmulatorUi(device)
        try {
            HttpsURLConnection.setDefaultSSLSocketFactory(SSLContext.getInstance("TLS").apply {
                init(null, factory.trustManagers, null)
            }.socketFactory)
            ActivityScenario.launch(MainActivity::class.java).use { scenario ->
                device.wait(Until.findObject(By.text("Got it")), 1500)?.click()
                lateinit var vm: ScreenViewModel
                scenario.onActivity {
                    vm = ViewModelProvider(it)[ScreenViewModel::class.java]
                    check(!vm.isPaired)
                    vm.pair(fixture.getString("code"))
                }
                check(device.wait(Until.hasObject(By.desc("OORO creative")), 40000)) {
                    "MainActivity image missing, paired=${vm.isPaired} authorized=${vm.authorizationValid.value}"
                }
                check(vm.screenId == fixture.getString("displayId"))
                check(device.takeScreenshot(File(inst.targetContext.filesDir, "main-image.png")))
                val deadline = SystemClock.elapsedRealtime() + 65000
                var sawVideo = false
                var sawSchedule = false
                var sawDim = false
                while (SystemClock.elapsedRealtime() < deadline) {
                    if (vm.currentCreative.value?.type?.name == "VIDEO") sawVideo = true
                    scenario.onActivity {
                        if (it.window.attributes.screenBrightness == 0.65f) {
                            sawSchedule = true
                            File(inst.targetContext.cacheDir, "schedule-observed").writeText("yes")
                        }
                        if (it.window.attributes.screenBrightness == 0.55f) sawDim = true
                    }
                    val live = (vm.state.value as? com.ooro.screenplayer.ScreenState.Player)?.manifest
                    val layoutReady = !fixture.optBoolean("requiresLayout") || live?.layoutDelivery != null
                    if (layoutReady && live?.layoutDelivery != null) {
                        check(device.takeScreenshot(File(inst.targetContext.filesDir, "live-layout.png")))
                    }
                    if (layoutReady && sawVideo && sawSchedule && sawDim && File(inst.targetContext.cacheDir, "proof-confirmed").delete()) return
                    SystemClock.sleep(500)
                }
                error("Missing confirmation video=$sawVideo schedule=$sawSchedule dim=$sawDim")
            }
        } finally {
            HttpsURLConnection.setDefaultSSLSocketFactory(previous)
        }
    }
}
