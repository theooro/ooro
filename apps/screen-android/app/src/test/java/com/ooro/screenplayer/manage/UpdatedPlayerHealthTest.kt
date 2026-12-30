package com.ooro.screenplayer.manage

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.ooro.screenplayer.recordManifestSync
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class)
class UpdatedPlayerHealthTest {
    @Test fun theSyncThePlayerRecordsIsWhatProvesAnUpdateHealthy() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        assertFalse(updatedPlayerIsHealthy(context, installedAtMillis = 1_000))
        recordManifestSync(context, atMillis = 2_000)
        assertTrue(updatedPlayerIsHealthy(context, installedAtMillis = 1_000))
        assertFalse(updatedPlayerIsHealthy(context, installedAtMillis = 3_000))
    }
}
