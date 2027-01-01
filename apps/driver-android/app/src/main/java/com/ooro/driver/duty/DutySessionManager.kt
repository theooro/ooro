package com.ooro.driver.duty

import android.content.Context
import android.provider.Settings
import androidx.core.content.ContextCompat
import com.ooro.driver.data.SecureSessionStore
import com.ooro.driver.network.ApiProvider
import com.ooro.driver.network.SecureTokenProvider
import com.ooro.driver.domain.DutySessionSummary
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.UUID

class DutySessionManager(private val context: Context, private val api: ApiProvider) {
    private val installationId get() = com.ooro.driver.pulse.DriverInstallation.id(context)
    suspend fun start(): DutySessionSummary = withContext(Dispatchers.IO) { require(LocationPermissionCoordinator(context).hasLocationPermission()) { "Location permission is required to start duty" }; check(DutyStops.flush(context, driverId(), api.api)) { "Your last duty has not finished ending. Connect to the internet and try again." }; if (com.ooro.driver.BuildConfig.PULSE_ENABLED || com.ooro.driver.BuildConfig.LINK_ENABLED) api.api.registerDevice(installationId, com.ooro.driver.BuildConfig.VERSION_NAME, android.os.Build.VERSION.RELEASE, android.os.Build.MANUFACTURER, android.os.Build.MODEL); val session = api.api.startDuty(installationId, "android-duty-start-${UUID.randomUUID()}"); ContextCompat.startForegroundService(context, DriverDutyLocationService.intent(context, session.id)); session }
    suspend fun stop(session: DutySessionSummary, reason: String = "DRIVER_ENDED"): DutySessionSummary = withContext(Dispatchers.IO) { val owner = driverId(); stopLocally(session.id); val ended = api.api.stopDuty(session.id, reason, "android-duty-stop-${UUID.randomUUID()}"); DutyStops.confirm(context, owner, session.id); ended }
    /** Ends capture on this phone without waiting for the network, and keeps it ended until OORO confirms. */
    fun stopLocally(sessionId: String) { DutyStops.request(context, driverId(), sessionId); context.stopService(DriverDutyLocationService.intent(context, sessionId)) }
    private fun driverId() = SecureSessionStore(context).get()?.driverId
    fun syncAssignment(sessionId: String, assignmentEpoch: String?) {
        context.startService(DriverDutyLocationService.assignmentIntent(context, sessionId, assignmentEpoch))
    }
    companion object { fun forContext(context: Context): DutySessionManager { val store = SecureSessionStore(context); return DutySessionManager(context, ApiProvider(object : SecureTokenProvider { override fun token() = store.get()?.accessToken })) } }
}

/** A cold process can resume an already-open server duty after the authenticated dashboard reloads. */
internal object DutyServiceRecoveryPolicy {
    fun shouldStart(activeDutyId: String?, serviceDutyId: String?, endedOnThisPhone: Set<String> = emptySet()): Boolean =
        !activeDutyId.isNullOrBlank() && activeDutyId != serviceDutyId && activeDutyId !in endedOnThisPhone
}
