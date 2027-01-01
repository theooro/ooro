package com.ooro.driver.network

import android.os.Build
import com.ooro.driver.BuildConfig
import com.ooro.driver.data.Session
import com.ooro.driver.domain.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.time.Instant
import java.security.MessageDigest
import android.util.Base64

data class DimRequest(val id: String, val status: String)
data class PairableVehicle(val id: String, val registrationNumber: String)
/** A screen this driver may run a shift on. `activeShiftId` belongs to whoever holds the vehicle now. */
data class ShiftOption(val accessId: String, val registration: String, val activeShiftId: String?, val mine: Boolean)
/** Starting duty takes the screen shift only when there is exactly one, so a rental driver never takes over the wrong vehicle. */
fun autoShiftChoice(options: List<ShiftOption>): ShiftOption? = options.singleOrNull()?.takeUnless { it.mine }
interface DriverApi {
    suspend fun linkConfiguration(installationId: String): JSONObject = throw UnsupportedOperationException("Link unavailable")
    suspend fun enrollLinkIdentity(installationId: String, keyId: String, publicSpki: String, proof: String) { throw UnsupportedOperationException("Link unavailable") }
    suspend fun currentLinkGrant(installationId: String, keyId: String): JSONObject = throw UnsupportedOperationException("Link unavailable")
    suspend fun deliverLinkMessages(installationId: String, messages: List<String>): List<String?> = throw UnsupportedOperationException("Link unavailable")
    suspend fun pulseConsent(): com.ooro.driver.pulse.PulseConsent = throw UnsupportedOperationException("Pulse unavailable")
    suspend fun grantPulseConsent(consent: com.ooro.driver.pulse.PulseConsent) { throw UnsupportedOperationException("Pulse unavailable") }
    suspend fun withdrawPulseConsent() { throw UnsupportedOperationException("Pulse unavailable") }
    suspend fun sendPulseBatch(payload: String): com.ooro.driver.pulse.PulseReceipt = throw UnsupportedOperationException("Pulse unavailable")
    suspend fun pulseTrips(): List<com.ooro.driver.pulse.PulseTrip> = emptyList()

    suspend fun requestDim(): DimRequest = throw UnsupportedOperationException()
    suspend fun dimStatus(commandId: String): String = throw UnsupportedOperationException()
    suspend fun pairableVehicles(): List<PairableVehicle> = emptyList()
    suspend fun shiftOptions(): List<ShiftOption> = emptyList()
    suspend fun startShift(option: ShiftOption) {}
    suspend fun endShift(option: ShiftOption) {}
    suspend fun driverAuthConfig(): DriverAuthConfig
    suspend fun requestEmailOtp(email: String)
    suspend fun verifyEmailOtp(email: String, otp: String): SessionResponse
    suspend fun authenticateGoogle(idToken: String): SessionResponse
    suspend fun requestOtp(phone: String)
    suspend fun verifyOtp(phone: String, otp: String): SessionResponse
    suspend fun refreshSession(session: Session): Session
    suspend fun logout(refreshToken: String)
    suspend fun pairDisplay(code: String, driverId: String, vehicleId: String): DisplayBinding
    suspend fun sendRideEvents(events: List<NormalizedRideEvent>): UploadReceipt
    suspend fun sendLocations(samples: List<LocationSample>)
    suspend fun sendProof(proofs: List<ProofOfPlay>)
    suspend fun requestPayout(amountMinor: Long, method: String): PayoutResponse
    suspend fun activationEligibility(): ActivationEligibility
    suspend fun registerDevice(installationId: String, appVersion: String, androidVersion: String, manufacturer: String, model: String)
    suspend fun startDuty(installationId: String, idempotencyKey: String): DutySessionSummary
    suspend fun stopDuty(sessionId: String, reason: String, idempotencyKey: String): DutySessionSummary
    suspend fun sendDutyLocations(sessionId: String, samples: List<DutyLocationSample>): UploadReceipt
    suspend fun setMobilityProvider(provider: String, enabled: Boolean)
    suspend fun setPermission(permission: String, granted: Boolean)
    suspend fun updateProfile(name: String, email: String?, phone: String?, city: String, language: String)
    suspend fun uploadDocument(documentType: String, contentType: String, content: ByteArray, onProgress: (Int) -> Unit = {}): String
    suspend fun requiredAgreements(): List<AgreementSummary>
    suspend fun acceptAgreement(versionId: String): AgreementSummary
    suspend fun submitOnboarding(): String
    suspend fun createBeneficiary(type: String, value: String): String
    suspend fun createVehicle(type: String, registrationNumber: String, manufacturer: String, model: String): String
    suspend fun currentDuty(): DutySessionSummary?
    suspend fun dashboard(): DriverDashboardSnapshot
    suspend fun onboardingStatus(): OnboardingStatusSnapshot
    suspend fun createSupportTicket(category: String, description: String): String
    suspend fun consent(locale: String): ConsentView
    suspend fun grantConsent(item: ConsentItem, locale: String)
    suspend fun withdrawConsent(purpose: String, locale: String)
}
/** A refusal from the server, as opposed to not reaching it. */
class ApiException(val status: Int, message: String, val code: String? = null) : IllegalStateException(message)
data class ConsentItem(val purpose: String, val version: Int, val state: String, val title: String, val body: String, val contentHash: String, val draft: Boolean, val collectable: Boolean, val changedAt: Instant?, val blocksDuty: Boolean = false, val canWithdraw: Boolean = false)
data class ConsentLabels(val heading: String, val draft: String, val agree: String, val withdraw: String, val granted: String, val missing: String, val withdrawn: String, val outdated: String, val unavailable: String, val continueLabel: String, val history: String, val withdrawEffect: String = "")
data class ConsentEntry(val purpose: String, val action: String, val version: Int, val at: Instant)
data class ConsentView(val locale: String, val labels: ConsentLabels, val items: List<ConsentItem>, val history: List<ConsentEntry>) {
    /** Before the server enforces consent, a consent that cannot yet be given does not stop duty. */
    val mayProceed get() = items.none { it.blocksDuty }
}
data class AgreementSummary(val id: String, val type: String, val version: String, val contentUrl: String? = null, val contentHash: String? = null, val accepted: Boolean = false)
data class OnboardingDocumentStatus(val type: String, val status: String, val rejectionReason: String?)
data class OnboardingReviewStatus(val decision: String, val reason: String?, val createdAt: Instant)
data class OnboardingStatusSnapshot(val onboardingStatus: String, val accountStatus: String, val documents: List<OnboardingDocumentStatus>, val reviews: List<OnboardingReviewStatus>)
data class RideTimelineItem(val id: String, val provider: String, val state: String, val verificationStatus: String, val updatedAt: Instant, val source: String)
data class PayoutHistoryItem(val id: String, val amountMinor: Long, val status: String, val createdAt: Instant, val method: String)
data class DriverDashboardSnapshot(val name: String, val onboardingStatus: String, val accountStatus: String, val city: String?, val vehicleLabel: String?, val vehicleStatus: String?, val displayLabel: String?, val displayState: String?, val duty: DutySessionSummary?, val lastLocationAt: Instant?, val lastEventAt: Instant?, val notificationState: String, val locationState: String, val availableMinor: Long, val pendingMinor: Long, val settledMinor: Long, val rides: List<RideTimelineItem>, val payouts: List<PayoutHistoryItem>, val beneficiaryStatus: String?, val permissions: Map<String, Boolean>)
data class SessionResponse(val accessToken: String, val refreshToken: String, val driverId: String, val profile: DriverProfile)
data class DriverAuthConfig(val emailEnabled: Boolean, val googleEnabled: Boolean, val phoneEnabled: Boolean, val googleWebClientId: String?)
data class PayoutResponse(val id: String, val status: PayoutStatus)

class MockDriverApi(
    private val submittedProvider: () -> Boolean = { false },
    private val markSubmitted: () -> Unit = {},
    private val scenario: () -> String = { "APPROVED" }
) : DriverApi {
    override suspend fun driverAuthConfig() = DriverAuthConfig(true, false, true, null)
    override suspend fun pairableVehicles() = listOf(PairableVehicle("vehicle-demo", "KA01DEMO"))
    override suspend fun requestEmailOtp(email: String) = Unit
    override suspend fun verifyEmailOtp(email: String, otp: String): SessionResponse { require(otp == "000000") { "Use 000000 in debug mode" }; return SessionResponse("demo-access", "demo-refresh", "demo-driver", DriverProfile("demo-driver", "OORO Demo Driver", "", email, "Bengaluru", driverType = DriverType.INDIVIDUAL, kycStatus = VerificationStatus.VERIFIED)) }
    override suspend fun authenticateGoogle(idToken: String): SessionResponse = verifyEmailOtp("google.driver@example.test", "000000")
    override suspend fun requestOtp(phone: String) = Unit
    override suspend fun verifyOtp(phone: String, otp: String): SessionResponse { require(otp == "000000") { "Use 000000 in debug mode" }; return SessionResponse("demo-access", "demo-refresh", "demo-driver", DriverProfile("demo-driver", "OORO Demo Driver", phone, "driver@example.test", "Bengaluru", driverType = DriverType.INDIVIDUAL, kycStatus = VerificationStatus.VERIFIED)) }
    override suspend fun refreshSession(session: Session) = session
    override suspend fun logout(refreshToken: String) = Unit
    override suspend fun pairDisplay(code: String, driverId: String, vehicleId: String): DisplayBinding { require(code.replace(" ", "").uppercase() in setOf("OORO-DEMO", "742981")) { "Invalid development display code" }; return DisplayBinding("OORO-DEMO", vehicleId, "Demo Display", DisplayState.IDLE_SLEEP, Instant.now(), "1.0.0", 1, networkType = NetworkType.WIFI) }
    override suspend fun sendRideEvents(events: List<NormalizedRideEvent>) = UploadReceipt(events.map { it.eventId }.toSet(), emptyMap())
    override suspend fun sendLocations(samples: List<LocationSample>) = Unit
    override suspend fun sendProof(proofs: List<ProofOfPlay>) = Unit
    override suspend fun requestPayout(amountMinor: Long, method: String) = PayoutResponse("payout-demo", PayoutStatus.PROCESSING)
    override suspend fun activationEligibility(): ActivationEligibility {
        val status = scenario()
        return ActivationEligibility(status == "APPROVED", if (status == "APPROVED") emptyList() else listOf("DRIVER_NOT_APPROVED"), status == "APPROVED")
    }
    override suspend fun registerDevice(installationId: String, appVersion: String, androidVersion: String, manufacturer: String, model: String) = Unit
    override suspend fun startDuty(installationId: String, idempotencyKey: String) = DutySessionSummary("duty-demo", "ACTIVE", Instant.now())
    override suspend fun stopDuty(sessionId: String, reason: String, idempotencyKey: String) = DutySessionSummary(sessionId, "ENDED", Instant.now(), Instant.now())
    override suspend fun sendDutyLocations(sessionId: String, samples: List<DutyLocationSample>) = UploadReceipt(samples.map { it.id }.toSet(), emptyMap())
    override suspend fun setMobilityProvider(provider: String, enabled: Boolean) = Unit
    override suspend fun setPermission(permission: String, granted: Boolean) = Unit
    override suspend fun updateProfile(name: String, email: String?, phone: String?, city: String, language: String) = Unit
    override suspend fun uploadDocument(documentType: String, contentType: String, content: ByteArray, onProgress: (Int) -> Unit) = "demo-document"
    override suspend fun requiredAgreements() = listOf(AgreementSummary("demo-agreement", "DRIVER_PARTICIPATION", "1.0", contentHash = "development-manual-review"))
    override suspend fun acceptAgreement(versionId: String) = AgreementSummary(versionId, "DRIVER_PARTICIPATION", "1.0", contentHash = "development-manual-review", accepted = true)
    override suspend fun submitOnboarding(): String { markSubmitted(); return "SUBMITTED" }
    override suspend fun createBeneficiary(type: String, value: String) = "demo-beneficiary"
    override suspend fun createVehicle(type: String, registrationNumber: String, manufacturer: String, model: String) = "demo-vehicle"
    override suspend fun currentDuty(): DutySessionSummary? = null
    private val mockConsent = mutableSetOf("LOCATION", "DATA_PROCESSING")
    override suspend fun consent(locale: String) = ConsentView(
        locale,
        ConsentLabels("Your consent", "DRAFT wording. Not yet approved by legal review.", "I agree", "Withdraw consent", "Given", "Not given", "Withdrawn", "Wording changed.", "Consent cannot be collected yet.", "Continue", "History"),
        listOf("LOCATION" to "Location while on duty", "DATA_PROCESSING" to "Processing your data").map { (purpose, title) -> ConsentItem(purpose, 1, if (purpose in mockConsent) "GRANTED" else "MISSING", title, "Development wording.", "development", true, true, null, purpose !in mockConsent) },
        emptyList(),
    )
    override suspend fun grantConsent(item: ConsentItem, locale: String) { mockConsent += item.purpose }
    override suspend fun withdrawConsent(purpose: String, locale: String) { mockConsent -= purpose }
    override suspend fun dashboard(): DriverDashboardSnapshot {
        val status = if (submittedProvider()) "SUBMITTED" else scenario()
        val approved = status == "APPROVED" || status == "APPROVED_NO_DISPLAY"
        return DriverDashboardSnapshot("OORO Demo Driver", if (approved) "APPROVED" else status, if (status == "SUSPENDED") "SUSPENDED" else "ACTIVE", "Bengaluru", "Demo vehicle", "ACTIVE", if (status == "APPROVED_NO_DISPLAY") null else "Demo Display", "READY", null, null, null, "ENABLED", "GRANTED", 0, 0, 0, emptyList(), emptyList(), "PENDING", mapOf("LOCATION" to true, "DATA_PROCESSING" to true))
    }
    override suspend fun onboardingStatus(): OnboardingStatusSnapshot {
        val status = if (submittedProvider()) "SUBMITTED" else scenario()
        val documents = if (status == "REJECTED") listOf(OnboardingDocumentStatus("PAN", "REJECTED", "Document is not readable")) else emptyList()
        return OnboardingStatusSnapshot(if (status == "APPROVED_NO_DISPLAY") "APPROVED" else status, if (status == "SUSPENDED") "SUSPENDED" else if (status == "APPROVED" || status == "APPROVED_NO_DISPLAY") "ACTIVE" else "PENDING", documents, emptyList())
    }
    override suspend fun createSupportTicket(category: String, description: String) = "support-demo"
}

/** What the server did with each record sent. Anything in neither list must be kept and sent again. */
data class UploadReceipt(val accepted: Set<String>, val rejected: Map<String, String>)

/** A partial/unknown response leaves unresolved IDs queued for retry. */
fun mobilityEventsReceipt(body: String): UploadReceipt {
    val data = JSONObject(body).optJSONArray("data") ?: return UploadReceipt(emptySet(), emptyMap())
    val accepted = linkedSetOf<String>()
    val rejected = linkedMapOf<String, String>()
    for (i in 0 until data.length()) {
        val item = data.optJSONObject(i) ?: continue
        val id = item.optString("eventId").takeIf(String::isNotBlank) ?: continue
        val refusal = item.optJSONObject("rejected")
        if (refusal != null) rejected[id] = refusal.optString("code", "REJECTED")
        else if (!item.has("error")) accepted += id
    }
    return UploadReceipt(accepted, rejected)
}

/** A server that predates per-record answers stored everything it answered 2xx to. */
fun uploadReceipt(body: String, sent: List<String>): UploadReceipt {
    val data = JSONObject(body).optJSONObject("data")
    val ids = data?.optJSONArray("acceptedIds") ?: return UploadReceipt(sent.toSet(), emptyMap())
    val rejected = data.optJSONArray("rejected")
    return UploadReceipt(
        (0 until ids.length()).map { ids.getString(it) }.toSet(),
        (0 until (rejected?.length() ?: 0)).map { rejected!!.getJSONObject(it) }.filter { !it.isNull("id") }.associate { it.getString("id") to it.getString("reason") },
    )
}

class HttpDriverApi(private val baseUrl: String, private val renew: suspend (String) -> Boolean = SessionRenewal::renew, private val token: () -> String?) : DriverApi {
    private fun data(response: String): JSONObject = JSONObject(response).optJSONObject("data") ?: JSONObject(response)
    private fun arrayData(response: String): org.json.JSONArray = JSONObject(response).optJSONArray("data") ?: org.json.JSONArray(response)
    /** Access tokens are short-lived, so one refusal is answered by renewing the session and trying once more. */
    private suspend fun request(path: String, method: String, body: String? = null, headers: Map<String, String> = emptyMap()): String {
        val used = token()
        return try { attempt(path, method, body, headers) } catch (refused: ApiException) {
            if (refused.status != 401 || used == null || path.startsWith("/api/auth/") || !renew(used)) throw refused
            attempt(path, method, body, headers)
        }
    }
    private suspend fun attempt(path: String, method: String, body: String? = null, headers: Map<String, String> = emptyMap()): String = withContext(Dispatchers.IO) {
        val connection = (URL(baseUrl.trimEnd('/') + path).openConnection() as HttpURLConnection).apply { requestMethod = method; connectTimeout = 10_000; readTimeout = 15_000; setRequestProperty("Accept", "application/json"); setRequestProperty("X-Ooro-Device-Time", System.currentTimeMillis().toString()); headers.forEach { (name, value) -> setRequestProperty(name, value) }; token()?.let { setRequestProperty("Authorization", "Bearer $it") }; if (body != null) { doOutput = true; setRequestProperty("Content-Type", "application/json"); outputStream.use { it.write(body.toByteArray()) } } }
        if (connection.responseCode !in 200..299) {
            val body = (connection.errorStream ?: connection.inputStream)?.bufferedReader()?.use { it.readText() }.orEmpty()
            val message = runCatching { JSONObject(body).optJSONObject("error")?.optString("message") }.getOrNull().orEmpty()
            throw ApiException(connection.responseCode, message.ifBlank { "Request failed (HTTP ${connection.responseCode})" }, runCatching { JSONObject(body).optJSONObject("error")?.optString("code") }.getOrNull())
        }
        connection.inputStream.bufferedReader().use { it.readText() }
    }
    override suspend fun linkConfiguration(installationId: String): JSONObject {
        require(installationId.length in 8..160)
        return data(request("/api/driver/link/config", "GET", headers = mapOf("x-ooro-installation-id" to installationId)))
    }
    override suspend fun enrollLinkIdentity(installationId: String, keyId: String, publicSpki: String, proof: String) {
        require(installationId.length in 8..160 && publicSpki.length in 32..1024 && proof.length in 1..4096)
        java.util.UUID.fromString(keyId)
        request("/api/driver/link/keys", "POST", JSONObject().put("keyId", keyId).put("publicSpki", publicSpki).put("proof", proof).toString(),
            mapOf("x-ooro-installation-id" to installationId))
    }
    override suspend fun currentLinkGrant(installationId: String, keyId: String): JSONObject {
        require(installationId.length in 8..160)
        return data(request("/api/driver/link/grants/current", "POST", JSONObject().put("keyId", keyId).toString(),
            mapOf("x-ooro-installation-id" to installationId)))
    }
    override suspend fun deliverLinkMessages(installationId: String, messages: List<String>): List<String?> {
        require(installationId.length in 8..160 && messages.size in 1..20)
        val root = data(request("/api/driver/link/messages", "POST",
            JSONObject().put("messages", org.json.JSONArray(messages)).toString(),
            mapOf("x-ooro-installation-id" to installationId)))
        val results = root.optJSONArray("results") ?: return emptyList()
        return (0 until results.length()).map { index ->
            results.optJSONObject(index)?.optString("receipt")?.takeIf { it.isNotBlank() && it != "null" }
        }
    }
    override suspend fun pulseConsent(): com.ooro.driver.pulse.PulseConsent {
        val row = data(request("/api/driver/pulse/consent", "GET"))
        return com.ooro.driver.pulse.PulseConsent(row.getString("state"), row.getInt("version"), row.getString("contentHash"), row.getBoolean("collectable"), row.getString("title"), row.getString("body"), row.getBoolean("draft"))
    }
    override suspend fun grantPulseConsent(consent: com.ooro.driver.pulse.PulseConsent) {
        request("/api/driver/pulse/consent", "POST", JSONObject().put("version", consent.version).put("locale", "en").put("contentHash", consent.contentHash).toString())
    }
    override suspend fun withdrawPulseConsent() { request("/api/driver/pulse/consent/withdraw", "POST", "{}") }
    override suspend fun sendPulseBatch(payload: String): com.ooro.driver.pulse.PulseReceipt {
        val row = data(request("/api/driver/pulse/batches", "POST", payload))
        val results = row.getJSONArray("results")
        return com.ooro.driver.pulse.PulseReceipt(row.getString("batchId"), row.getString("receiptId"), (0 until results.length()).map { results.getJSONObject(it) }.filter { !it.isNull("eventId") }.associate {
            it.getString("eventId") to (it.getString("status") to it.optString("reason").takeIf(String::isNotBlank))
        })
    }
    override suspend fun pulseTrips(): List<com.ooro.driver.pulse.PulseTrip> {
        val rows = data(request("/api/driver/pulse/trips?limit=10", "GET")).getJSONArray("trips")
        return (0 until rows.length()).map { rows.getJSONObject(it) }.map { row ->
            val summary = row.optJSONObject("summary")
            com.ooro.driver.pulse.PulseTrip(row.getString("id"), row.getString("startedAt"), summary?.takeUnless { it.isNull("coverage") }?.getDouble("coverage"), summary?.takeUnless { it.isNull("distanceMeters") }?.getDouble("distanceMeters"), summary?.optString("confidence"))
        }
    }
    override suspend fun driverAuthConfig(): DriverAuthConfig { val row = data(request("/api/driver/auth/config", "GET")); return DriverAuthConfig(row.optBoolean("emailEnabled"), row.optBoolean("googleEnabled"), row.optBoolean("phoneEnabled"), row.optString("googleWebClientId").takeIf { it.isNotBlank() }) }
    override suspend fun requestEmailOtp(email: String) { request("/api/driver/auth/email/request-otp", "POST", JSONObject().put("email", email.trim()).toString()) }
    override suspend fun verifyEmailOtp(email: String, otp: String): SessionResponse { val response = data(request("/api/driver/auth/email/verify-otp", "POST", JSONObject().put("email", email.trim()).put("code", otp).toString())); return sessionResponse(response, null) }
    override suspend fun authenticateGoogle(idToken: String): SessionResponse { val response = data(request("/api/driver/auth/google", "POST", JSONObject().put("idToken", idToken).toString())); return sessionResponse(response, null) }
    private fun sessionResponse(response: JSONObject, fallbackPhone: String?): SessionResponse { val driver = response.optJSONObject("driver") ?: JSONObject(); val user = response.optJSONObject("user") ?: JSONObject(); val id = driver.optString("id", user.optString("id")); return SessionResponse(response.getString("accessToken"), response.getString("refreshToken"), id, DriverProfile(id, user.optString("name", ""), user.optString("phone").takeIf { it.isNotBlank() } ?: fallbackPhone ?: "", user.optString("email").takeIf { it.isNotBlank() })) }
    override suspend fun requestOtp(phone: String) { request("/api/auth/request-otp", "POST", JSONObject().put("phone", phone).toString()) }
    override suspend fun verifyOtp(phone: String, otp: String): SessionResponse { val response = data(request("/api/auth/verify-otp", "POST", JSONObject().put("phone", phone).put("code", otp).toString())); val driver = response.optJSONObject("driver") ?: JSONObject(); val user = response.optJSONObject("user") ?: JSONObject(); val id = driver.optString("id", user.optString("id")); return SessionResponse(response.getString("accessToken"), response.getString("refreshToken"), id, DriverProfile(id, user.optString("name", ""), phone, user.optString("email").takeIf { it.isNotBlank() })) }
    override suspend fun refreshSession(session: Session): Session { val response = data(request("/api/auth/refresh", "POST", JSONObject().put("refreshToken", session.refreshToken).toString())); return session.copy(accessToken = response.getString("accessToken"), refreshToken = response.getString("refreshToken")) }
    override suspend fun logout(refreshToken: String) { request("/api/auth/logout", "POST", JSONObject().put("refreshToken", refreshToken).toString()) }
    override suspend fun pairableVehicles(): List<PairableVehicle> {
        val rows = arrayData(request("/api/vehicles", "GET"))
        return (0 until rows.length()).map { rows.getJSONObject(it) }
            .filter { it.optString("status") in setOf("VERIFIED", "ACTIVE") }
            .map { PairableVehicle(it.getString("id"), it.optString("registrationNumber")) }
    }

    override suspend fun shiftOptions(): List<ShiftOption> {
        val rows = arrayData(request("/api/v1/driver/access", "GET"))
        return (0 until rows.length()).map { rows.getJSONObject(it) }.map {
            ShiftOption(it.getString("id"), it.optString("registration"), if (it.isNull("activeShiftId")) null else it.getString("activeShiftId"), it.optBoolean("mine"))
        }
    }

    override suspend fun startShift(option: ShiftOption) = switchShift(option, offDuty = false)
    override suspend fun endShift(option: ShiftOption) = switchShift(option, offDuty = true)

    private suspend fun switchShift(option: ShiftOption, offDuty: Boolean) {
        request("/api/v1/driver/switch", "POST", JSONObject().put("accessId", option.accessId)
            .put("expectedShiftId", option.activeShiftId ?: JSONObject.NULL).put("offDuty", offDuty).toString())
    }

    override suspend fun requestDim(): DimRequest {
        val access = JSONObject(request("/api/v1/driver/access", "GET")).getJSONArray("data")
        val shift = (0 until access.length()).map { access.getJSONObject(it) }
            .singleOrNull { it.optBoolean("mine") && !it.isNull("activeShiftId") }
            ?: throw IllegalStateException("Active screen shift required")
        val command = data(request("/api/v1/driver/dim", "POST",
            JSONObject().put("shiftId", shift.getString("activeShiftId")).toString()))
        return DimRequest(command.getString("id"), command.getString("status"))
    }

    override suspend fun dimStatus(commandId: String): String {
        val commands = data(request("/api/v1/driver/requests", "GET")).getJSONArray("commands")
        val row = (0 until commands.length()).map { commands.getJSONObject(it) }
            .firstOrNull { it.getString("id") == commandId } ?: return "UNAVAILABLE"
        return row.getString("status")
    }
    override suspend fun pairDisplay(code: String, driverId: String, vehicleId: String): DisplayBinding { val result = data(request("/api/displays/pair", "POST", JSONObject().put("pairingCode", code.replace(" ", "")).put("vehicleId", vehicleId).toString())); return DisplayBinding(result.getString("displayId"), vehicleId, result.optString("displayName", "OORO Display"), DisplayState.IDLE_SLEEP) }
    override suspend fun sendRideEvents(events: List<NormalizedRideEvent>): UploadReceipt {
        val rows = org.json.JSONArray(events.map { event -> JSONObject().put("eventId", event.eventId).put("provider", event.provider)
            .put("eventType", event.eventType.name).put("timestamp", event.timestamp.toString()).put("confidence", event.confidence)
            .put("source", "NOTIFICATION").put("sourcePackage", event.sourcePackage).put("evidenceClass", event.evidence.name)
            .put("diagnosticCode", event.diagnosticCode).put("dutySessionId", event.dutySessionId)
            .put("assignmentEpoch", event.assignmentEpoch) })
        return mobilityEventsReceipt(request("/api/mobility/events", "POST", JSONObject().put("events", rows).toString(), mapOf("X-Ooro-Event-Ownership" to "snapshot-v1")))
    }
    override suspend fun sendLocations(samples: List<LocationSample>) { samples.groupBy { it.rideId }.forEach { (rideId, points) -> request("/api/rides/$rideId/locations", "POST", JSONObject().put("points", org.json.JSONArray(points.map { JSONObject().put("timestamp", it.timestamp.toString()).put("latitude", it.latitude).put("longitude", it.longitude).put("accuracy", it.accuracyMeters).put("speed", it.speedMps).put("bearing", it.bearing) })).toString()) } }
    override suspend fun sendProof(proofs: List<ProofOfPlay>) { request("/api/device/proof-of-play", "POST", JSONObject().put("events", org.json.JSONArray(proofs.map { JSONObject().put("proofId", it.proofId).put("rideId", it.rideId).put("displayId", it.displayId).put("creativeId", it.creativeId).put("playbackStartedAt", it.playbackStartedAt.toString()).put("playbackEndedAt", it.playbackEndedAt?.toString()).put("expectedDuration", it.expectedDurationSeconds).put("actualDuration", it.actualDurationSeconds).put("manifestVersion", it.manifestVersion).put("playerVersion", it.playerVersion).put("playbackCompleted", it.playbackCompleted) })).toString()) }
    override suspend fun requestPayout(amountMinor: Long, method: String): PayoutResponse { val result = data(request("/api/payouts", "POST", JSONObject().put("amountMinor", amountMinor).put("payoutMethodId", method).put("idempotencyKey", "android-${System.currentTimeMillis()}-$amountMinor").toString())); return PayoutResponse(result.getString("id"), PayoutStatus.valueOf(result.optString("status", "PROCESSING"))) }
    override suspend fun activationEligibility(): ActivationEligibility { val result = data(request("/api/driver/activation-eligibility", "GET")); return ActivationEligibility(result.optBoolean("eligible"), (result.optJSONArray("reasons")?.let { array -> (0 until array.length()).map { array.getString(it) } } ?: emptyList()), result.optBoolean("advertisingEligible")) }
    override suspend fun registerDevice(installationId: String, appVersion: String, androidVersion: String, manufacturer: String, model: String) { request("/api/driver/devices", "POST", JSONObject().put("installationId", installationId).put("appVersion", appVersion).put("androidVersion", androidVersion).put("manufacturer", manufacturer).put("model", model).toString()) }
    override suspend fun startDuty(installationId: String, idempotencyKey: String): DutySessionSummary { val result = data(request("/api/driver/duty-sessions", "POST", JSONObject().put("installationId", installationId).put("idempotencyKey", idempotencyKey).toString())); return DutySessionSummary(result.getString("id"), result.getString("status"), Instant.parse(result.getString("startedAt")), result.optString("endedAt").takeIf { it.isNotBlank() }?.let(Instant::parse), result.optString("vehicleId").takeIf { it.isNotBlank() }, result.optString("displayId").takeIf { it.isNotBlank() }) }
    override suspend fun stopDuty(sessionId: String, reason: String, idempotencyKey: String): DutySessionSummary { val result = data(request("/api/driver/duty-sessions/$sessionId/stop", "POST", JSONObject().put("reason", reason).put("idempotencyKey", idempotencyKey).toString())); return DutySessionSummary(result.getString("id"), result.getString("status"), Instant.now(), result.optString("endedAt").takeIf { it.isNotBlank() }?.let(Instant::parse)) }
    override suspend fun sendDutyLocations(sessionId: String, samples: List<DutyLocationSample>): UploadReceipt = uploadReceipt(request("/api/driver/duty-sessions/$sessionId/locations", "POST", JSONObject().put("points", org.json.JSONArray(samples.map { sample -> JSONObject().put("id", sample.id).put("timestamp", sample.timestamp.toString()).put("latitude", sample.latitude).put("longitude", sample.longitude).put("accuracy", sample.accuracyMeters).apply { sample.speedMps?.let { put("speed", it) }; sample.bearing?.let { put("bearing", it) }; sample.assignmentEpoch?.let { put("assignmentEpoch", it) }; sample.source.takeIf { it in setOf("FUSED", "NATIVE_GNSS") }?.let { put("source", it) } } })).toString()), samples.map { it.id })
    override suspend fun setMobilityProvider(provider: String, enabled: Boolean) { request("/api/driver/mobility/providers/$provider", "PATCH", JSONObject().put("enabled", enabled).put("parserVersion", 1).toString()) }
    override suspend fun setPermission(permission: String, granted: Boolean) { request("/api/driver/permissions", "PATCH", JSONObject().put("permission", permission).put("granted", granted).put("source", "ANDROID").toString()) }
    override suspend fun updateProfile(name: String, email: String?, phone: String?, city: String, language: String) { request("/api/drivers/me", "PATCH", JSONObject().put("name", name).put("email", email ?: JSONObject.NULL).put("phone", phone ?: JSONObject.NULL).put("city", city).put("preferredLanguage", language).toString()) }
    override suspend fun uploadDocument(documentType: String, contentType: String, content: ByteArray, onProgress: (Int) -> Unit): String {
        require(content.size in 1..10 * 1024 * 1024) { "Document must be between 1 byte and 10 MB" }
        val digest = MessageDigest.getInstance("SHA-256").digest(content).joinToString("") { "%02x".format(it) }
        val session = data(request("/api/driver/documents/upload-session", "POST", JSONObject().put("documentType", documentType).put("contentType", contentType).put("sizeBytes", content.size).put("sha256", digest).toString()))
        if (session.optString("uploadMode") == "PRIVATE_SIGNED_URL") {
            val url = session.optString("uploadUrl").takeIf { it.isNotBlank() } ?: error("Upload provider did not return an upload URL")
            withContext(Dispatchers.IO) { (URL(url).openConnection() as HttpURLConnection).apply { requestMethod = "PUT"; doOutput = true; connectTimeout = 10_000; readTimeout = 30_000; setRequestProperty("Content-Type", contentType); setRequestProperty("x-amz-meta-sha256", digest); outputStream.use { output -> content.inputStream().use { input -> val buffer = ByteArray(16 * 1024); var sent = 0; var read = input.read(buffer); while (read >= 0) { currentCoroutineContext().ensureActive(); output.write(buffer, 0, read); sent += read; onProgress(35 + (sent * 60 / content.size)); read = input.read(buffer) } } }; if (responseCode !in 200..299) error("Document upload failed: HTTP $responseCode") } }
            return data(request("/api/driver/documents/${session.getString("uploadSessionId")}/complete", "POST", JSONObject().toString())).getString("id").also { onProgress(100) }
        }
        onProgress(90)
        return data(request("/api/driver/documents/${session.getString("uploadSessionId")}/complete", "POST", JSONObject().put("contentBase64", Base64.encodeToString(content, Base64.NO_WRAP)).toString())).getString("id").also { onProgress(100) }
    }
    override suspend fun requiredAgreements(): List<AgreementSummary> { val array = arrayData(request("/api/agreements/required", "GET")); return (0 until array.length()).map { val row = array.getJSONObject(it); AgreementSummary(row.getString("id"), row.getString("type"), row.getString("version"), row.optString("contentUrl").takeIf(String::isNotBlank), row.optString("contentHash").takeIf(String::isNotBlank)) } }
    override suspend fun acceptAgreement(versionId: String): AgreementSummary { val row = data(request("/api/agreements/$versionId/accept", "POST", JSONObject().toString())); return AgreementSummary(versionId, "DRIVER_PARTICIPATION", row.optString("agreementVersion", "unknown"), contentHash = row.optString("contentHash").takeIf(String::isNotBlank), accepted = true) }
    override suspend fun submitOnboarding(): String { return data(request("/api/driver/onboarding/submit", "POST", JSONObject().toString())).getString("onboardingStatus") }
    override suspend fun createBeneficiary(type: String, value: String): String { return data(request("/api/driver/beneficiaries", "POST", JSONObject().put("type", type).put("value", value).toString())).getString("id") }
    override suspend fun createVehicle(type: String, registrationNumber: String, manufacturer: String, model: String): String { return data(request("/api/vehicles", "POST", JSONObject().put("type", type).put("registrationNumber", registrationNumber).put("manufacturer", manufacturer).put("model", model).toString())).getString("id") }
    override suspend fun currentDuty(): DutySessionSummary? { val raw = request("/api/driver/duty-sessions/current", "GET"); val wrapper = JSONObject(raw); val row = wrapper.optJSONObject("data") ?: return null; return DutySessionSummary(row.getString("id"), row.getString("status"), Instant.parse(row.getString("startedAt")), row.optString("endedAt").takeIf { it.isNotBlank() }?.let(Instant::parse), row.optString("vehicleId").takeIf { it.isNotBlank() }, row.optString("displayId").takeIf { it.isNotBlank() }) }
    override suspend fun dashboard(): DriverDashboardSnapshot {
        val root = data(request("/api/driver/dashboard", "GET")); val profile = root.getJSONObject("profile"); val vehicle = root.optJSONArray("vehicles")?.optJSONObject(0); val display = vehicle?.optJSONArray("displays")?.optJSONObject(0); val dutyRow = root.optJSONObject("duty"); val duty = dutyRow?.let { DutySessionSummary(it.getString("id"), it.getString("status"), Instant.parse(it.getString("startedAt")), it.optString("endedAt").takeIf(String::isNotBlank)?.let(Instant::parse), it.optString("vehicleId").takeIf(String::isNotBlank), it.optString("displayId").takeIf(String::isNotBlank)) }; val earnings = root.getJSONObject("earnings"); val rides = (0 until (root.optJSONArray("rides")?.length() ?: 0)).map { val row = root.getJSONArray("rides").getJSONObject(it); RideTimelineItem(row.getString("id"), row.getString("provider"), row.getString("state"), row.optString("verificationStatus", "PENDING"), Instant.parse(row.getString("updatedAt")), row.optString("source", "UNKNOWN")) }; val payouts = (0 until (root.optJSONArray("payouts")?.length() ?: 0)).map { val row = root.getJSONArray("payouts").getJSONObject(it); PayoutHistoryItem(row.getString("id"), row.getString("amountMinor").toLong(), row.getString("status"), Instant.parse(row.getString("createdAt")), row.optJSONObject("payoutMethod")?.optString("maskedValue", "") ?: "") }; val permissions = mutableMapOf<String, Boolean>(); (0 until (root.optJSONArray("permissions")?.length() ?: 0)).forEach { val row = root.getJSONArray("permissions").getJSONObject(it); permissions[row.getString("permission")] = row.optBoolean("granted") && row.isNull("revokedAt") }; return DriverDashboardSnapshot(profile.getString("name"), profile.getString("onboardingStatus"), profile.getString("accountStatus"), profile.optString("city").takeIf(String::isNotBlank), vehicle?.let { "${it.optString("registrationNumber")} · ${it.optString("manufacturer")} ${it.optString("model")}" }, vehicle?.optString("status"), display?.optString("name"), display?.optString("state"), duty, dutyRow?.optString("lastLocationAt")?.takeIf(String::isNotBlank)?.let(Instant::parse), dutyRow?.optString("lastEventAt")?.takeIf(String::isNotBlank)?.let(Instant::parse), root.optJSONArray("devices")?.optJSONObject(0)?.optString("notificationState", "UNKNOWN") ?: "UNKNOWN", root.optJSONArray("devices")?.optJSONObject(0)?.optString("locationState", "UNKNOWN") ?: "UNKNOWN", earnings.optString("availableMinor", "0").toLong(), earnings.optString("pendingMinor", "0").toLong(), earnings.optString("settledMinor", "0").toLong(), rides, payouts, root.optJSONArray("beneficiaries")?.optJSONObject(0)?.optString("verificationStatus"), permissions)
    }
    override suspend fun onboardingStatus(): OnboardingStatusSnapshot {
        val root = data(request("/api/driver/onboarding/status", "GET"))
        val documents = (0 until (root.optJSONArray("documents")?.length() ?: 0)).map { index ->
            val row = root.getJSONArray("documents").getJSONObject(index)
            OnboardingDocumentStatus(row.optString("documentType", "UNKNOWN"), row.optString("status", "PENDING"), row.optString("rejectionReason").takeIf(String::isNotBlank))
        }
        val reviews = (0 until (root.optJSONArray("reviews")?.length() ?: 0)).map { index ->
            val row = root.getJSONArray("reviews").getJSONObject(index)
            OnboardingReviewStatus(row.optString("decision", "UNKNOWN"), row.optString("reason").takeIf(String::isNotBlank), Instant.parse(row.getString("createdAt")))
        }
        return OnboardingStatusSnapshot(root.optString("onboardingStatus", "UNKNOWN"), root.optString("accountStatus", "UNKNOWN"), documents, reviews)
    }
    override suspend fun createSupportTicket(category: String, description: String): String = data(request("/api/support/tickets", "POST", JSONObject().put("category", category).put("description", description).toString())).getString("id")
    override suspend fun consent(locale: String): ConsentView {
        val root = data(request("/api/driver/consent?locale=$locale", "GET"))
        val labels = root.getJSONObject("labels")
        val items = root.getJSONArray("items")
        val history = arrayData(request("/api/driver/consent/history", "GET"))
        return ConsentView(
            root.getString("locale"),
            ConsentLabels(labels.getString("heading"), labels.getString("draft"), labels.getString("agree"), labels.getString("withdraw"), labels.getString("granted"), labels.getString("missing"), labels.getString("withdrawn"), labels.getString("outdated"), labels.getString("unavailable"), labels.getString("continue"), labels.getString("history"), labels.optString("withdrawEffect")),
            (0 until items.length()).map { items.getJSONObject(it) }.map { ConsentItem(it.getString("purpose"), it.getInt("version"), it.getString("state"), it.getString("title"), it.getString("body"), it.getString("contentHash"), it.getBoolean("draft"), it.getBoolean("collectable"), blocksDuty = it.optBoolean("blocksDuty", it.getString("state") != "GRANTED"), canWithdraw = it.optBoolean("canWithdraw", it.getString("state") == "GRANTED"), changedAt = if (it.isNull("changedAt")) null else Instant.parse(it.getString("changedAt"))) },
            (0 until history.length()).map { history.getJSONObject(it) }.map { ConsentEntry(it.getString("purpose"), it.getString("action"), it.getInt("version"), Instant.parse(it.getString("createdAt"))) },
        )
    }
    override suspend fun grantConsent(item: ConsentItem, locale: String) { request("/api/driver/consent", "POST", JSONObject().put("purpose", item.purpose).put("version", item.version).put("locale", locale).put("contentHash", item.contentHash).toString()) }
    override suspend fun withdrawConsent(purpose: String, locale: String) { request("/api/driver/consent/withdraw", "POST", JSONObject().put("purpose", purpose).put("locale", locale).toString()) }
}

class ApiProvider(private val session: SecureTokenProvider) { val api: DriverApi = if (BuildConfig.USE_MOCK_BACKEND) MockDriverApi() else HttpDriverApi(BuildConfig.API_BASE_URL) { session.token() } }
interface SecureTokenProvider { fun token(): String? }
