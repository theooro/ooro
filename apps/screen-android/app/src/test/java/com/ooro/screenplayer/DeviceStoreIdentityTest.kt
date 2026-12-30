package com.ooro.screenplayer

import androidx.test.core.app.ApplicationProvider
import android.content.Context
import com.ooro.screenplayer.data.DeviceStore
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [29])
class DeviceStoreIdentityTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val preferences get() = context.getSharedPreferences("ooro_device", Context.MODE_PRIVATE)

    @Before fun resetPairingFixture() {
        preferences.edit().clear().commit()
    }

    @After fun clearPairingFixture() {
        preferences.edit().clear().commit()
    }

    @Test fun storedScreenIdentityDoesNotDecryptServerTokenOnOfflineStartup() {
        preferences.edit()
            .putString("screen_id", "paired-display")
            .putString("token", "encrypted-token-blob")
            .commit()

        assertEquals("paired-display", DeviceStore(context).storedPairedScreenId())
    }

    @Test fun storedScreenIdentityIsAbsentWithoutPersistedPairingToken() {
        preferences.edit().putString("screen_id", "stale-display-id").commit()

        assertNull(DeviceStore(context).storedPairedScreenId())
    }
}
