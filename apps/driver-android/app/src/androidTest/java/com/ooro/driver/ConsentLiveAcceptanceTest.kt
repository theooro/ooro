package com.ooro.driver

import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.platform.app.InstrumentationRegistry
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import com.ooro.driver.data.DriverDatabase
import com.ooro.driver.data.DutyLocationEntity
import com.ooro.driver.domain.DutyLocationSample
import com.ooro.driver.duty.DriverDutyLocationService
import com.ooro.driver.network.ApiException
import com.ooro.driver.network.HttpDriverApi
import com.ooro.driver.sync.DriverSyncWorker
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.fail
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import java.time.Instant
import java.util.UUID

/**
 * The real app against a real local API. Skipped unless the host passes a session for a prepared,
 * approved driver: -e ooroAccess, -e ooroRefresh, -e ooroDriver.
 */
class ConsentLiveAcceptanceTest {
    @get:Rule val rule = createAndroidComposeRule<MainActivity>()
    private val arguments = InstrumentationRegistry.getArguments()
    private val context get() = InstrumentationRegistry.getInstrumentation().targetContext

    private fun waitForText(text: String) = rule.waitUntil(20_000) { rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty() }
    private fun openConsent() {
        waitForText("Profile")
        rule.onNodeWithText("Profile").performClick()
        rule.onNodeWithText("Privacy and consent").performClick()
        waitForText("Your consent")
    }
    private fun refused(what: String, call: suspend () -> Unit) {
        try { runBlocking { call() }; fail("$what was accepted") } catch (error: ApiException) { assertEquals("$what: ${error.message}", true, error.status in listOf(403, 404, 409)) }
    }

    @Test fun consentControlsShiftsDutyAndLocationOnTheRealServer() {
        val access = arguments.getString("ooroAccess")
        assumeTrue(access != null && !BuildConfig.USE_MOCK_BACKEND)
        var token = access
        val api = HttpDriverApi(BuildConfig.API_BASE_URL) { token }
        fun point(session: String, at: Instant = Instant.now()) = DutyLocationSample(UUID.randomUUID().toString(), session, at, 12.97, 77.59, 8f, null, null)
        val option = runBlocking { api.shiftOptions() }.single()

        // An expired access token is renewed and the request repeated.
        val sessions = com.ooro.driver.data.SecureSessionStore(context)
        sessions.save(com.ooro.driver.data.Session("expired", arguments.getString("ooroRefresh")!!, arguments.getString("ooroDriver")!!))
        com.ooro.driver.network.SessionRenewal.install(sessions)
        val stale = HttpDriverApi(BuildConfig.API_BASE_URL) { sessions.get()?.accessToken }
        assertEquals(1, runBlocking { stale.shiftOptions() }.size)
        val renewed = sessions.get()!!
        token = renewed.accessToken // renewal revokes the old one

        refused("A screen shift without consent") { api.startShift(option) }
        refused("Duty without consent") { api.startDuty("acceptance-installation", UUID.randomUUID().toString()) }

        rule.activity.runOnUiThread { rule.activity.seedSessionForAcceptance(renewed.accessToken, renewed.refreshToken, renewed.driverId) }
        openConsent()
        repeat(2) { left ->
            rule.onAllNodesWithText("I agree")[0].performScrollTo().performClick()
            rule.waitUntil(20_000) { rule.onAllNodesWithText("I agree").fetchSemanticsNodes().size == 1 - left }
        }
        rule.onNodeWithText("Continue").performScrollTo().performClick()

        runBlocking { api.startShift(option) }
        val duty = runBlocking { api.startDuty("acceptance-installation", UUID.randomUUID().toString()) }
        context.startForegroundService(DriverDutyLocationService.intent(context, duty.id))
        rule.waitUntil(20_000) { DriverDutyLocationService.trackingSessionId == duty.id }
        val sent = point(duty.id)
        assertEquals(setOf(sent.id), runBlocking { api.sendDutyLocations(duty.id, listOf(sent)) }.accepted)

        openConsent()
        rule.onAllNodesWithText("Withdraw consent")[0].performScrollTo().performClick()
        rule.onAllNodesWithText("Withdraw consent").let { buttons -> buttons[buttons.fetchSemanticsNodes().size - 1].performClick() }
        waitForText("I agree")
        rule.waitUntil(20_000) { DriverDutyLocationService.trackingSessionId == null }
        rule.waitUntil(20_000) { runBlocking { api.currentDuty() } == null }
        assertNull(runBlocking { api.shiftOptions() }.single().activeShiftId)
        refused("A screen shift after withdrawal") { api.startShift(option) }
        refused("Duty after withdrawal") { api.startDuty("acceptance-installation", UUID.randomUUID().toString()) }
        val whileWithdrawn = Instant.now()
        refused("Location after withdrawal") { api.sendDutyLocations(duty.id, listOf(point(duty.id))) }

        // While consent is missing the sync worker neither sends nor marks what is queued.
        val dao = DriverDatabase.get(context).dutyLocations()
        runBlocking { dao.add(DutyLocationEntity(UUID.randomUUID().toString(), duty.id, Instant.now().toString(), 12.9, 77.5, 8f, null, null)) }
        val request = OneTimeWorkRequestBuilder<DriverSyncWorker>().build()
        WorkManager.getInstance(context).enqueue(request)
        rule.waitUntil(30_000) { WorkManager.getInstance(context).getWorkInfoById(request.id).get()?.runAttemptCount.let { it != null && it > 0 } }
        assertEquals(1, runBlocking { dao.pending(10) }.size)
        runBlocking { dao.discardUnsent() }

        // Agreeing again restores duty, and a point from the withdrawn period is still not kept.
        rule.onAllNodesWithText("I agree")[0].performScrollTo().performClick()
        rule.waitUntil(20_000) { rule.onAllNodesWithText("I agree").fetchSemanticsNodes().isEmpty() }
        val resumed = runBlocking { api.startDuty("acceptance-installation", UUID.randomUUID().toString()) }
        assertNotNull(resumed)
        assertEquals(emptySet<String>(), runBlocking { api.sendDutyLocations(resumed.id, listOf(point(resumed.id, whileWithdrawn))) }.accepted)
        runBlocking { api.sendDutyLocations(resumed.id, listOf(point(resumed.id))) }
    }
}
