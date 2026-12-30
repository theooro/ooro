package com.ooro.driver

import android.content.Intent
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.room.Room
import com.ooro.driver.data.DriverDatabase
import com.ooro.driver.data.SecureSessionStore
import com.ooro.driver.network.*
import com.ooro.driver.domain.ActivationEligibility
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class)
class IndependentEmergencyOfflineTest {
    @get:Rule val compose = createEmptyComposeRule()
    @Test fun apiFailureAndNoTrackingDoNotDisableEmergencyDiallingOnHome() {
        val activity = Robolectric.buildActivity(ComponentActivity::class.java).setup().get()
        val db = Room.inMemoryDatabaseBuilder(activity, DriverDatabase::class.java).allowMainThreadQueries().build()
        val unavailable = object : DriverApi by MockDriverApi() {
            override suspend fun dashboard(): DriverDashboardSnapshot = throw java.io.IOException("offline")
            override suspend fun activationEligibility(): ActivationEligibility = throw java.io.IOException("offline")
            override suspend fun driverAuthConfig(): DriverAuthConfig = throw java.io.IOException("offline")
        }
        val vm = DriverAppViewModel(db, SecureSessionStore(activity), unavailable, activity)
        try {
            compose.runOnUiThread { activity.setContent { DashboardScreen(vm) } }
            compose.onNodeWithText("Call 112").assertIsDisplayed().assertIsEnabled().performClick()
            val intent = shadowOf(activity).nextStartedActivity
            assertEquals(Intent.ACTION_DIAL, intent.action)
            assertEquals("tel:112", intent.dataString)
        } finally { db.close() }
    }
}
