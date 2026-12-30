package com.ooro.driver

import android.content.Intent
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.room.Room
import com.ooro.driver.data.DriverDatabase
import com.ooro.driver.data.SecureSessionStore
import com.ooro.driver.network.MockDriverApi
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** Emergency calling has to work with no signal to OORO and no permission granted. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class)
class EmergencyCallTest {
    @get:Rule val compose = createEmptyComposeRule()

    /** Renders the screen a signed-in driver actually gets, not the button on its own. */
    @Test fun theDriversHomeScreenOpensTheDiallerWithTheNationalNumber() {
        val activity = Robolectric.buildActivity(ComponentActivity::class.java).setup().get()
        val database = Room.inMemoryDatabaseBuilder(activity, DriverDatabase::class.java).allowMainThreadQueries().build()
        val vm = DriverAppViewModel(database, SecureSessionStore(activity), MockDriverApi(), activity)
        compose.runOnUiThread { activity.setContent { DashboardScreen(vm) } }
        compose.onNodeWithText("Call 112").performClick()
        val started = shadowOf(activity).nextStartedActivity
        assertEquals(Intent.ACTION_DIAL, started.action)
        assertEquals("tel:112", started.dataString)
    }
}
