package com.ooro.driver

import androidx.compose.ui.test.assertCountEquals

import android.content.Intent
import android.provider.Settings
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.click
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import android.view.inputmethod.InputMethodManager
import android.content.Context
import android.util.Log
import com.ooro.driver.data.DriverDatabase
import com.ooro.driver.data.SecureSessionStore
import com.ooro.driver.domain.RideEventType
import com.ooro.driver.notifications.NotificationInput
import com.ooro.driver.notifications.RideEventAdapterRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.rules.TestRule

class OnboardingInstrumentationTest {
    private val composeRule = createAndroidComposeRule<MainActivity>()
    @get:Rule val rule: TestRule = RuleChain.outerRule(SyntheticFixtureRule()).around(composeRule)

    private class SyntheticFixtureRule : ExternalResource() {
        override fun before() {
            val context = InstrumentationRegistry.getInstrumentation().targetContext
            DriverDatabase.get(context).clearAllTables()
            SecureSessionStore(context).clear()
            context.getSharedPreferences("driver_mock", Context.MODE_PRIVATE).edit()
                .putString("scenario", "SUBMITTED")
                .remove("submitted")
                .commit()
            context.getSharedPreferences("ooro_notification_access", Context.MODE_PRIVATE).edit().clear().commit()
        }
    }

    @Test fun loginScreenIsAccessible() {
        composeRule.onNodeWithText("Drive with confidence.").assertIsDisplayed()
        composeRule.onNodeWithText("Email address").assertIsDisplayed()
    }

    @Test fun validPhoneEnablesSecureOtpSubmission() {
        composeRule.onNode(hasSetTextAction()).performTextInput("driver@example.test")
        composeRule.waitForIdle()
        composeRule.onNode(hasText("Continue with Email").and(hasClickAction())).assertIsEnabled()
    }

    @Test fun processRecreationRetainsSafeLoginSurface() {
        composeRule.onNodeWithText("Drive with confidence.").assertIsDisplayed()
        composeRule.activityRule.scenario.recreate()
        composeRule.onNodeWithText("Drive with confidence.").assertIsDisplayed()
        composeRule.onNodeWithText("Email address").assertIsDisplayed()
    }

    @Test fun notificationAccessSettingsAreResolvableWithoutGrantingAccess() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val intent = Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)
        assertNotNull(context.packageManager.resolveActivity(intent, 0))
    }

    @Test fun fixtureAdapterNormalizesOnlyTheDebugFixturePackage() {
        val registry = RideEventAdapterRegistry()
        val fixtureEvent = registry.normalize(NotificationInput("com.ooro.driver.notificationfixture", "OORO Fixture", "Fixture ride accepted", 1_000))
        assertEquals("INTERNAL_FIXTURE", fixtureEvent?.provider)
        assertEquals(RideEventType.RIDE_ACCEPTED, fixtureEvent?.eventType)
        assertNull(registry.normalize(NotificationInput("com.ooro.driver.notificationfixture.evil", "Fixture", "Fixture ride accepted", 1_000)))
    }

    @Test fun invalidOtpShowsActionableError() {
        composeRule.activityRule.scenario.onActivity { it.seedSyntheticOtp("9876543210") }
        waitForText("Six-digit verification code")
        composeRule.onNode(hasSetTextAction()).performTextInput("111111")
        composeRule.onNode(hasText("Verify & continue").and(hasClickAction())).performClick()
        waitForText("Use 000000 in debug mode")
    }

    @Test fun newDriverCanCompleteVisibleRegistrationThroughPendingReview() {
        authenticateForScenario("NEW")
        waitForText("How do you work?")
        composeRule.onNode(hasText("Individual Driver").and(hasClickAction())).performClick()
        waitForText("Your profile")
        composeRule.onNodeWithText("Full name").performTextInput("Test Driver")
        composeRule.onNodeWithText("Email (verified by sign-in)").assertExists()
        composeRule.onNodeWithText("City").performTextInput("Bengaluru")
        hideKeyboard()
        composeRule.onNode(hasText("Save and continue").and(hasClickAction())).assertIsEnabled().performClick()
        waitForText("Identity and documents")
        composeRule.onNode(hasText("Use controlled test document").and(hasClickAction())).performClick()
        composeRule.onNode(hasText("Upload selected document").and(hasClickAction())).performClick()
        waitForText("Document submitted for review")
        composeRule.onNode(hasText("Continue").and(hasClickAction())).performScrollTo().performClick()
        waitForText("Register your vehicle")
        composeRule.onNodeWithText("Registration number").performTextInput("KA01AB1234")
        composeRule.onNodeWithText("Manufacturer").performTextInput("OORO")
        composeRule.onNodeWithText("Model").performTextInput("Driver Cab")
        hideKeyboard()
        composeRule.onNode(hasText("Save vehicle").and(hasClickAction())).assertIsEnabled().performClick()
        waitForText("Which display are you using?")
        composeRule.onNode(hasText("Company-Owned Display").and(hasClickAction())).performClick()
        waitForText("Connect an OORO display")
        composeRule.onNode(hasText("Continue without pairing").and(hasClickAction())).performClick()
        reviewConsentAndContinue()
        waitForText("Connect your ride tools.")
        val toggles = composeRule.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.ToggleableState))
        // Only acknowledge the first checkbox. Leave provider-specific switches untouched.
        toggles[0].performScrollTo().performClick()
        composeRule.onNode(hasText("Continue to payment setup").and(hasClickAction())).assertIsEnabled().performScrollTo().performClick()
        waitForText("Payout beneficiary")
        composeRule.onNodeWithText("Account or IFSC details").performTextInput("TESTBANK123456")
        hideKeyboard()
        composeRule.onNode(hasText("Submit for verification").and(hasClickAction())).assertIsEnabled().performClick()
        waitForText("Review agreements")
        waitForText("Accept this version")
        composeRule.onNode(hasText("Accept this version").and(hasClickAction())).performClick()
        composeRule.waitUntil(10_000) {
            runCatching {
                composeRule.onNode(hasText("Submit application").and(hasClickAction())).assertIsEnabled()
                true
            }.getOrDefault(false)
        }
        composeRule.onNode(hasText("Submit application").and(hasClickAction())).assertIsEnabled().performClick()
        waitForText("Application status")
        composeRule.onNodeWithText("SUBMITTED").assertIsDisplayed()
    }

    @Test fun rejectedApplicationShowsReasonAndCorrectionAction() {
        authenticateForScenario("REJECTED")
        waitForText("Application status")
        waitForText("Changes needed: PAN")
        composeRule.onNodeWithText("Document is not readable").assertIsDisplayed()
        composeRule.onNode(hasText("Correct and resubmit").and(hasClickAction())).performClick()
        waitForText("Identity and documents")
    }

    @Test fun approvedDriverWithoutDisplayIsSentToDisplaySetup() {
        authenticateForScenario("APPROVED_NO_DISPLAY")
        waitForText("Which display are you using?")
        composeRule.onNode(hasText("My Own OORO Display").and(hasClickAction())).performClick()
        waitForText("Connect an OORO display")
        composeRule.onNode(hasText("Continue without pairing").and(hasClickAction())).performClick()
        reviewConsentAndContinue()
        waitForText("Connect your ride tools.")
        val toggles = composeRule.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.ToggleableState))
        // Only acknowledge the first checkbox. Leave provider-specific switches untouched.
        toggles[0].performScrollTo().performClick()
        composeRule.onNode(hasText("Continue to payment setup").and(hasClickAction())).assertIsEnabled().performScrollTo().performClick()
        waitForText("Payout beneficiary")
    }

    @Test fun approvedDriverCanNavigateDashboardTabsAndLogout() {
        authenticateForScenario("APPROVED")
        waitForText("Good morning, OORO Demo Driver")
        composeRule.onNode(hasText("Rides").and(hasClickAction())).performClick()
        waitForText("Ride activity")
        composeRule.onNode(hasText("Earnings").and(hasClickAction())).performClick()
        waitForText("Earnings & payouts")
        composeRule.onNode(hasText("Profile").and(hasClickAction())).performClick()
        waitForText("Driver profile")
        composeRule.onNode(hasText("Log out").and(hasClickAction())).performClick()
        waitForText("Drive with confidence.")
    }

    private fun reviewConsentAndContinue() {
        waitForText("Your consent")
        composeRule.onNodeWithText("DRAFT wording. Not yet approved by legal review.").assertIsDisplayed()
        composeRule.onNodeWithText("Location while on duty").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithText("Processing your data").performScrollTo().assertIsDisplayed()
        // Synthetic accounts start with both consents given. Do not skip the review
        // or grant anything on behalf of the driver to make the journey pass.
        composeRule.onAllNodesWithText("I agree").assertCountEquals(0)
        composeRule.onNode(hasText("Continue").and(hasClickAction())).performScrollTo().assertIsEnabled().performClick()
    }

    private fun enterPhoneAndRequestOtp() {
        waitForText("Drive with confidence.")
        composeRule.onNode(hasSetTextAction()).performTextInput("9876543210")
        composeRule.onNode(hasText("Continue securely").and(hasClickAction())).performClick()
        waitForText("Six-digit verification code")
    }

    private fun authenticateForScenario(scenario: String) {
        composeRule.activityRule.scenario.onActivity { it.seedSyntheticAuthenticatedScenario(scenario) }
    }

    private fun hideKeyboard() {
        composeRule.activityRule.scenario.onActivity { activity ->
            val focus = activity.currentFocus
            if (focus != null) activity.getSystemService(InputMethodManager::class.java).hideSoftInputFromWindow(focus.windowToken, 0)
            focus?.clearFocus()
        }
        composeRule.waitForIdle()
    }

    private fun waitForText(value: String) {
        try {
            composeRule.waitUntil(10_000) { composeRule.onAllNodesWithText(value).fetchSemanticsNodes().isNotEmpty() }
        } catch (error: Throwable) {
            var state = "unavailable"
            composeRule.activityRule.scenario.onActivity { state = it.syntheticDebugState() }
            Log.e("JourneyFailure", "waitingFor=$value state=$state semantics=${composeRule.onRoot(useUnmergedTree = true).fetchSemanticsNode()}")
            throw AssertionError("Timed out waiting for [$value]", error)
        }
        composeRule.onNodeWithText(value).assertIsDisplayed()
    }

    @Test fun consentCanBeWithdrawnAndGivenAgainFromTheProfile() {
        composeRule.activity.seedSyntheticAuthenticatedScenario("APPROVED")
        composeRule.waitUntil(10_000) { composeRule.onAllNodesWithText("Profile").fetchSemanticsNodes().isNotEmpty() }
        composeRule.onNodeWithText("Profile").performClick()
        composeRule.onNodeWithText("Privacy and consent").performClick()
        composeRule.waitUntil(10_000) { composeRule.onAllNodesWithText("Your consent").fetchSemanticsNodes().isNotEmpty() }
        composeRule.onNodeWithText("DRAFT wording. Not yet approved by legal review.").assertIsDisplayed()
        composeRule.onAllNodesWithText("Withdraw consent")[0].performScrollTo().performClick()
        composeRule.onAllNodesWithText("Withdraw consent").let { buttons -> buttons[buttons.fetchSemanticsNodes().size - 1].performClick() }
        composeRule.waitUntil(10_000) { composeRule.onAllNodesWithText("I agree").fetchSemanticsNodes().size == 1 }
        composeRule.onNodeWithText("Continue").performScrollTo().assertIsNotEnabled()
        composeRule.onNodeWithText("I agree").performScrollTo().performClick()
        composeRule.waitUntil(10_000) { composeRule.onAllNodesWithText("I agree").fetchSemanticsNodes().isEmpty() }
        composeRule.onNodeWithText("Continue").performScrollTo().assertIsEnabled()
    }
}
