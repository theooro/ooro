package com.ooro.screenplayer

import android.app.Activity
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import androidx.test.core.app.ApplicationProvider
import com.ooro.screenplayer.kiosk.OoroDeviceAdminReceiver
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class)
class KioskHomeTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val activity get() = Robolectric.buildActivity(Activity::class.java).get()
    private fun homes(): List<IntentFilter> {
        val filters = mutableListOf<IntentFilter>()
        shadowOf(context.packageManager).getPersistentPreferredActivities(filters, mutableListOf<ComponentName>(), context.packageName)
        return filters.filter { it.hasAction(Intent.ACTION_MAIN) && it.hasCategory(Intent.CATEGORY_HOME) }
    }

    /** Otherwise a silent self-update leaves the screen on the stock launcher. */
    @Test fun aDeviceOwnerPlayerIsTheHomeApp() {
        shadowOf(context.getSystemService(DevicePolicyManager::class.java)).setDeviceOwner(OoroDeviceAdminReceiver.component(context))
        OoroDeviceAdminReceiver.initialize(context, activity)
        assertEquals(1, homes().size)
    }

    @Test fun aPlayerThatDoesNotOwnTheDeviceChangesNothing() {
        OoroDeviceAdminReceiver.initialize(context, activity)
        assertEquals(0, homes().size)
    }
}
