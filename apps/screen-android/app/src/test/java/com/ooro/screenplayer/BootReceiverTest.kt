package com.ooro.screenplayer

import android.app.Application
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import androidx.test.core.app.ApplicationProvider
import com.ooro.screenplayer.boot.BootReceiver
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class)
class BootReceiverTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()

    private fun homeIs(packageName: String) {
        val component = ComponentName(packageName, "$packageName.Home")
        val packages = shadowOf(context.packageManager)
        packages.addActivityIfNotPresent(component)
        packages.addIntentFilterForActivity(component, IntentFilter(Intent.ACTION_MAIN).apply {
            addCategory(Intent.CATEGORY_HOME); addCategory(Intent.CATEGORY_DEFAULT)
        })
    }

    private fun started(action: String): Intent? {
        BootReceiver().onReceive(context, Intent(action))
        return shadowOf(context as Application).nextStartedActivity
    }

    /** An update removes the running task; a launcher left underneath would otherwise be shown. */
    @Test fun anUpdatedHomePlayerAsksAndroidForHomeAgain() {
        homeIs(context.packageName)
        val intent = started(Intent.ACTION_MY_PACKAGE_REPLACED)!!
        assertEquals(Intent.ACTION_MAIN, intent.action)
        assertEquals(setOf(Intent.CATEGORY_HOME), intent.categories)
        assertNull(intent.component)
    }

    @Test fun bootLeavesHomeToAndroid() {
        homeIs(context.packageName)
        assertNull(started(Intent.ACTION_BOOT_COMPLETED))
    }

    @Test fun anUpdateNeverTakesTheScreenFromAnotherHomeApp() {
        homeIs("com.example.launcher")
        assertNull(started(Intent.ACTION_MY_PACKAGE_REPLACED))
    }
}
