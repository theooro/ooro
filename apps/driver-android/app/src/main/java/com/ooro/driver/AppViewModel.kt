package com.ooro.driver

import android.content.Context
import android.net.Uri
import android.content.ContentResolver
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.ooro.driver.data.*
import com.ooro.driver.domain.*
import com.ooro.driver.network.*
import com.ooro.driver.notifications.NormalizedRideEventBus
import com.ooro.driver.duty.DutySessionManager
import com.ooro.driver.documents.DocumentImageProcessor
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.Job
import kotlinx.coroutines.withContext
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential

enum class AppMode { LOGIN, OTP, ONBOARDING, FLEET_INQUIRY, DASHBOARD }
enum class OnboardingStep { DRIVER_TYPE, PROFILE, KYC, VEHICLE, DISPLAY_OWNERSHIP, PAIR_DISPLAY, CONSENT, PERMISSIONS, PAYMENT, TERMS, APPLICATION_STATUS, COMPLETE }
data class DashboardState(val todayMinor: Long = 0, val verifiedRides: Int = 0, val advertisingSeconds: Long = 0, val display: DisplayBinding? = null, val activeRide: RideCandidate? = null, val dutySession: DutySessionSummary? = null, val activation: ActivationEligibility? = null, val snapshot: DriverDashboardSnapshot? = null, val onboarding: OnboardingStatusSnapshot? = null, val loading: Boolean = false, val error: String? = null, val uploadProgress: Int? = null, val uploadError: String? = null, val supportSubmitting: Boolean = false, val supportSubmission: SupportSubmission? = null)

class DriverAppViewModel(private val database: DriverDatabase, private val sessionStore: SecureSessionStore, private val api: DriverApi, private val context: Context) : ViewModel() {
    private val _mode = MutableStateFlow(if (sessionStore.get() == null) AppMode.LOGIN else AppMode.DASHBOARD); val mode: StateFlow<AppMode> = _mode
    private val _step = MutableStateFlow(OnboardingStep.DRIVER_TYPE); val step: StateFlow<OnboardingStep> = _step
    private val _message = MutableStateFlow<String?>(null); val message: StateFlow<String?> = _message
    private val _savedPhone = MutableStateFlow(""); val savedPhone: StateFlow<String> = _savedPhone
    private val _authLoading = MutableStateFlow(false); val authLoading: StateFlow<Boolean> = _authLoading
    private val _otpResendSeconds = MutableStateFlow(0); val otpResendSeconds: StateFlow<Int> = _otpResendSeconds
    private val _email = MutableStateFlow(""); val email: StateFlow<String> = _email
    private val _googleEnabled = MutableStateFlow(false); val googleEnabled: StateFlow<Boolean> = _googleEnabled
    private val _profile = MutableStateFlow<DriverProfile?>(null); val profile: StateFlow<DriverProfile?> = _profile
    private val _dashboard = MutableStateFlow(DashboardState()); val dashboard: StateFlow<DashboardState> = _dashboard
    private val _agreements = MutableStateFlow<List<AgreementSummary>>(emptyList()); val agreements: StateFlow<List<AgreementSummary>> = _agreements
    private var phone = ""
    private var uploadJob: Job? = null
    private var otpCountdownJob: Job? = null
    private val eventListener: (NormalizedRideEvent) -> Unit = { if (it.provider != "SYSTEM" && _dashboard.value.dutySession != null) handleRideEvent(it) }
    init {
        NormalizedRideEventBus.subscribe(eventListener)
        viewModelScope.launch {
            runCatching { api.driverAuthConfig() }.onSuccess { authConfig -> _googleEnabled.value = authConfig.googleEnabled && !authConfig.googleWebClientId.isNullOrBlank() }
            database.driverState().current()?.let { saved ->
                phone = saved.phone.orEmpty()
                _savedPhone.value = phone
                val restored = runCatching { OnboardingStep.valueOf(saved.onboardingStep) }.getOrDefault(OnboardingStep.DRIVER_TYPE)
                _step.value = restored
                if (restored != OnboardingStep.COMPLETE && restored != OnboardingStep.APPLICATION_STATUS) _mode.value = AppMode.ONBOARDING
            }
            val session = sessionStore.get()
            if (session != null) {
                // Only the server saying the session is over signs the driver out. No network is not that.
                if (com.ooro.driver.network.SessionRenewal.renew(session.accessToken, api::refreshSession) != com.ooro.driver.network.SessionRenewal.Outcome.OVER) {
                    runCatching { api.currentDuty() }.onSuccess { duty -> _dashboard.value = _dashboard.value.copy(dutySession = duty?.takeIf { it.id !in endedDuties() }) }
                    refreshDashboard()
                } else {
                    sessionStore.clear()
                    context.stopService(android.content.Intent(context, com.ooro.driver.duty.DriverDutyLocationService::class.java))
                    _mode.value = AppMode.LOGIN
                    _message.value = "Your session expired. Please sign in again."
                }
            }
        }
    }
    fun requestOtp(phoneNumber: String) { if (_otpResendSeconds.value > 0 || _authLoading.value) return; phone = phoneNumber; _savedPhone.value = phoneNumber; viewModelScope.launch { _authLoading.value = true; _message.value = null; runCatching { api.requestOtp(phoneNumber) }.onSuccess { _mode.value = AppMode.OTP; _message.value = "WhatsApp verification code sent. Check your WhatsApp messages."; startOtpCountdown() }.onFailure { _message.value = it.message ?: "Unable to send WhatsApp verification code. Confirm WhatsApp is active for this number and try again." }; _authLoading.value = false } }
    fun requestEmailOtp(emailAddress: String) { val normalized = emailAddress.trim(); if (_otpResendSeconds.value > 0 || _authLoading.value || !normalized.contains("@")) return; _email.value = normalized; viewModelScope.launch { _authLoading.value = true; _message.value = null; runCatching { api.requestEmailOtp(normalized) }.onSuccess { _mode.value = AppMode.OTP; _message.value = "If this email can be used for OORO Driver, a verification code has been sent."; startOtpCountdown() }.onFailure { _message.value = it.message ?: "Unable to send a verification code. Please try again." }; _authLoading.value = false } }
    fun verifyEmailOtp(otp: String) { val address = _email.value; if (address.isBlank()) return; viewModelScope.launch { _authLoading.value = true; _message.value = null; runCatching { api.verifyEmailOtp(address, otp) }.onSuccess { completeAuthentication(it, "") }.onFailure { _message.value = it.message ?: "That code is invalid or expired." }; _authLoading.value = false } }
    fun signInWithGoogle() { if (_authLoading.value) return; viewModelScope.launch { _authLoading.value = true; _message.value = null; runCatching {
        val authConfig = api.driverAuthConfig(); val clientId = authConfig.googleWebClientId?.takeIf { authConfig.googleEnabled && it.isNotBlank() } ?: error("Google sign-in is not available")
        val option = GetGoogleIdOption.Builder().setServerClientId(clientId).setFilterByAuthorizedAccounts(false).setAutoSelectEnabled(false).build()
        val credential = CredentialManager.create(context).getCredential(context, GetCredentialRequest.Builder().addCredentialOption(option).build()).credential
        val googleCredential = credential as? CustomCredential
        if (googleCredential?.type != GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) error("Google sign-in was cancelled")
        api.authenticateGoogle(GoogleIdTokenCredential.createFrom(googleCredential.data).idToken)
    }.onSuccess { completeAuthentication(it, "") }.onFailure { _message.value = it.message ?: "Google sign-in could not be completed." }; _authLoading.value = false } }
    private fun completeAuthentication(response: SessionResponse, authenticatedPhone: String) { viewModelScope.launch { SessionRenewal.signIn(Session(response.accessToken, response.refreshToken, response.driverId)); _profile.value = response.profile; phone = authenticatedPhone; _savedPhone.value = authenticatedPhone; val saved = database.driverState().current(); val restored = runCatching { OnboardingStep.valueOf(saved?.onboardingStep ?: OnboardingStep.DRIVER_TYPE.name) }.getOrDefault(OnboardingStep.DRIVER_TYPE); database.driverState().save(DriverStateEntity(driverId = response.driverId, phone = authenticatedPhone, onboardingStep = restored.name)); _step.value = restored; _mode.value = if (restored == OnboardingStep.COMPLETE) AppMode.DASHBOARD else AppMode.ONBOARDING } }
    private fun startOtpCountdown() { otpCountdownJob?.cancel(); otpCountdownJob = viewModelScope.launch { _otpResendSeconds.value = 30; while (_otpResendSeconds.value > 0) { delay(1000); _otpResendSeconds.value -= 1 } } }
    fun verifyOtp(otp: String) { viewModelScope.launch { _authLoading.value = true; runCatching { api.verifyOtp(phone, otp) }.onSuccess { response -> completeAuthentication(response, phone) }.onFailure { _message.value = it.message ?: "Unable to verify OTP" }; _authLoading.value = false } }
    fun chooseDriverType(type: DriverType) { if (type == DriverType.FLEET_OWNER) _mode.value = AppMode.FLEET_INQUIRY else advance(OnboardingStep.PROFILE) }
    fun advance(next: OnboardingStep) { _step.value = next; viewModelScope.launch { database.driverState().save(DriverStateEntity(driverId = sessionStore.get()?.driverId, phone = phone, onboardingStep = next.name, driverType = "INDIVIDUAL")) } }
    suspend fun pairableVehicles() = api.pairableVehicles()
    private val _shifts = MutableStateFlow<List<ShiftOption>>(emptyList()); val shifts: StateFlow<List<ShiftOption>> = _shifts
    fun refreshShifts() { viewModelScope.launch { runCatching { api.shiftOptions() }.onSuccess { options -> _shifts.value = options; _dashboard.value.dutySession?.let { duty -> DutySessionManager.forContext(context).syncAssignment(duty.id, options.singleOrNull { it.mine }?.activeShiftId) } } } }
    fun startShift(option: ShiftOption) { viewModelScope.launch { runCatching { api.startShift(option) }.onFailure { _message.value = it.message ?: "Unable to start the screen shift" }; refreshShifts() } }
    fun endShift(option: ShiftOption) { viewModelScope.launch { runCatching { api.endShift(option) }.onFailure { _message.value = it.message ?: "Unable to end the screen shift" }; refreshShifts() } }
    private suspend fun endOwnShifts() { api.shiftOptions().filter { it.mine }.forEach { api.endShift(it) } }
    fun pairDisplay(code: String, vehicleId: String) { viewModelScope.launch { val driverId = sessionStore.get()?.driverId ?: return@launch; runCatching { api.pairDisplay(code, driverId, vehicleId) }.onSuccess { binding -> database.driverState().save(DriverStateEntity(driverId = driverId, phone = phone, onboardingStep = OnboardingStep.CONSENT.name, kycStatus = "VERIFIED", driverType = "INDIVIDUAL")); _dashboard.value = _dashboard.value.copy(display = binding); _step.value = OnboardingStep.CONSENT }.onFailure { _message.value = it.message ?: "Display pairing failed" } } }
    fun completeOnboarding() { _step.value = OnboardingStep.COMPLETE; _mode.value = AppMode.DASHBOARD; _message.value = null }
    fun refreshActivation() { viewModelScope.launch { runCatching { api.activationEligibility() }.onSuccess { _dashboard.value = _dashboard.value.copy(activation = it) } } }
    suspend fun requestScreenDim() = api.requestDim()
    suspend fun screenDimStatus(id: String) = api.dimStatus(id)

    private val _pulse = MutableStateFlow(com.ooro.driver.pulse.PulseUiState()); val pulse: StateFlow<com.ooro.driver.pulse.PulseUiState> = _pulse
    private val pulseSettings by lazy { com.ooro.driver.pulse.PulseSettings(context) }
    private fun pulseApi(owner: String): DriverApi = if (BuildConfig.USE_MOCK_BACKEND) api else HttpDriverApi(BuildConfig.API_BASE_URL) { sessionStore.get()?.takeIf { it.driverId == owner }?.accessToken }
    fun refreshPulse() {
        if (!BuildConfig.PULSE_ENABLED) return
        val owner = sessionStore.get()?.driverId ?: return
        viewModelScope.launch {
            _pulse.value = _pulse.value.copy(busy = true)
            runCatching {
                val remote = pulseApi(owner)
                val consent = remote.pulseConsent()
                val trips = remote.pulseTrips()
                if (sessionStore.get()?.driverId == owner) {
                    pulseSettings.remember(owner, consent)
                    _pulse.value = com.ooro.driver.pulse.PulseUiState(true, consent, database.pulse().countFor(owner), pulseSettings.expired(owner), trips = trips, captureAllowed = pulseSettings.collectable(owner))
                }
            }.onFailure { if (sessionStore.get()?.driverId == owner) { pulseSettings.stop(owner); _pulse.value = _pulse.value.copy(busy = false, captureAllowed = false, message = "Pulse is unavailable. Optional collection is stopped.") } }
        }
    }
    fun grantPulseConsent() {
        if (!BuildConfig.PULSE_ENABLED || _pulse.value.busy || _dashboard.value.dutySession != null) return
        val owner = sessionStore.get()?.driverId ?: return
        val consent = _pulse.value.consent?.takeIf { it.collectable } ?: return
        viewModelScope.launch {
            _pulse.value = _pulse.value.copy(busy = true)
            runCatching { pulseApi(owner).grantPulseConsent(consent) }
                .onSuccess { if (sessionStore.get()?.driverId == owner) refreshPulse() }
                .onFailure { if (sessionStore.get()?.driverId == owner) _pulse.value = _pulse.value.copy(busy = false, message = "Consent was not confirmed. Optional collection stays stopped.") }
        }
    }
    fun withdrawPulseConsent() {
        if (!BuildConfig.PULSE_ENABLED) return
        val owner = sessionStore.get()?.driverId ?: return
        // Synchronous stop precedes the coroutine, network and Room operations.
        pulseSettings.stop(owner, withdraw = true)
        _pulse.value = _pulse.value.copy(busy = true, captureAllowed = false, message = "Pulse collection stopped. Sending your withdrawal…")
        viewModelScope.launch {
            runCatching { com.ooro.driver.pulse.PulseNative(database, pulseSettings).withdraw(owner, pulseApi(owner)) }
                .onSuccess { if (sessionStore.get()?.driverId == owner) refreshPulse() }
                .onFailure { if (sessionStore.get()?.driverId == owner) _pulse.value = _pulse.value.copy(busy = false, message = "Pulse collection is stopped. Withdrawal will retry when connected.") }
        }
    }
    private fun endedDuties() = com.ooro.driver.duty.DutyStops.pending(context, sessionStore.get()?.driverId)
    fun refreshDashboard() {
        viewModelScope.launch {
            _dashboard.value = _dashboard.value.copy(loading = true, error = null)
            runCatching { api.dashboard() }.onSuccess { snapshot ->
                _dashboard.value = _dashboard.value.copy(snapshot = snapshot, dutySession = snapshot.duty?.takeIf { it.id !in endedDuties() }, loading = false, error = null)
                val duty = _dashboard.value.dutySession
                if (snapshot.duty != null && duty == null) com.ooro.driver.duty.DutyStops.flush(context, sessionStore.get()?.driverId, api)
                if (duty == null) {
                    context.stopService(android.content.Intent(context, com.ooro.driver.duty.DriverDutyLocationService::class.java))
                } else if (com.ooro.driver.duty.DutyServiceRecoveryPolicy.shouldStart(
                        duty.id, com.ooro.driver.duty.DriverDutyLocationService.trackingSessionId, endedDuties(),
                    )
                ) {
                    androidx.core.content.ContextCompat.startForegroundService(
                        context, com.ooro.driver.duty.DriverDutyLocationService.intent(context, duty.id),
                    )
                }
            }.onFailure { _dashboard.value = _dashboard.value.copy(loading = false, error = it.message ?: "Dashboard is temporarily unavailable") }
        }
    }
    fun refreshOnboardingStatus() { viewModelScope.launch { runCatching { api.onboardingStatus() }.onSuccess { _dashboard.value = _dashboard.value.copy(onboarding = it) }.onFailure { _message.value = it.message ?: "Application status is temporarily unavailable" } } }
    fun reconcileApproval() { viewModelScope.launch { runCatching { api.onboardingStatus() }.onSuccess { status -> _dashboard.value = _dashboard.value.copy(onboarding = status); if (isServerApprovedDriver(status.onboardingStatus, status.accountStatus)) { _mode.value = AppMode.DASHBOARD; refreshDashboard() } else { _message.value = "Approval is not active yet. Please refresh again later." } }.onFailure { _message.value = it.message ?: "Unable to confirm approval status" } } }
    fun setPermission(permission: String, granted: Boolean) { viewModelScope.launch { runCatching { api.setPermission(permission, granted) }.onFailure { _message.value = it.message ?: "Permission status could not be saved" } } }
    fun setMobilityProvider(provider: String, enabled: Boolean) { viewModelScope.launch { runCatching { api.setMobilityProvider(provider, enabled) }.onFailure { _message.value = it.message ?: "Provider status could not be saved" } } }
    fun refreshAgreements() { viewModelScope.launch { runCatching { api.requiredAgreements() }.onSuccess { _agreements.value = it }.onFailure { _message.value = "Unable to load current agreement versions" } } }
    fun acceptAgreement(versionId: String) { viewModelScope.launch { runCatching { api.acceptAgreement(versionId) }.onSuccess { accepted -> _agreements.value = _agreements.value.map { if (it.id == versionId) it.copy(accepted = accepted.accepted, contentHash = accepted.contentHash ?: it.contentHash) else it }; _message.value = "Agreement acceptance recorded" }.onFailure { _message.value = it.message ?: "Agreement acceptance failed" } } }
    fun submitOnboarding() { viewModelScope.launch { runCatching { api.submitOnboarding() }.onSuccess { database.driverState().save(DriverStateEntity(driverId = sessionStore.get()?.driverId, phone = phone, onboardingStep = OnboardingStep.APPLICATION_STATUS.name, driverType = "INDIVIDUAL")); _step.value = OnboardingStep.APPLICATION_STATUS; _message.value = "Application submitted for review" }.onFailure { _message.value = it.message ?: "Application could not be submitted" } } }
    fun saveBeneficiary(type: String, value: String) { viewModelScope.launch { runCatching { api.createBeneficiary(type, value.trim()) }.onSuccess { advance(OnboardingStep.TERMS); _message.value = "Beneficiary submitted for verification" }.onFailure { _message.value = it.message ?: "Bank details could not be saved" } } }
    fun saveVehicle(type: String, registrationNumber: String, manufacturer: String, model: String) { viewModelScope.launch { runCatching { api.createVehicle(type, registrationNumber.trim(), manufacturer.trim(), model.trim()) }.onSuccess { advance(OnboardingStep.DISPLAY_OWNERSHIP) }.onFailure { _message.value = it.message ?: "Vehicle could not be saved" } } }
    fun saveProfile(name: String, email: String, phoneNumber: String, city: String, language: String) { viewModelScope.launch { runCatching { api.updateProfile(name.trim(), email.trim().ifBlank { null }, phoneNumber.trim().ifBlank { null }, city.trim(), language) }.onSuccess { _profile.value = _profile.value?.copy(fullName = name.trim(), email = email.trim().ifBlank { null }, phone = phoneNumber.trim(), city = city.trim(), language = language); advance(OnboardingStep.KYC) }.onFailure { _message.value = it.message ?: "Profile could not be saved" } } }
    fun uploadDocument(resolver: ContentResolver, uri: Uri, documentType: String, contentType: String) { uploadDocument(resolver, uri, documentType, contentType, 0, false) }
    fun uploadDocument(resolver: ContentResolver, uri: Uri, documentType: String, contentType: String, rotationDegrees: Int, cropSquare: Boolean) { uploadJob?.cancel(); uploadJob = viewModelScope.launch { _dashboard.value = _dashboard.value.copy(uploadProgress = 5, uploadError = null); _message.value = "Uploading securely…"; runCatching { if (BuildConfig.USE_MOCK_BACKEND && uri.toString().startsWith("content://ooro.synthetic/")) byteArrayOf(1, 2, 3) else if (contentType.startsWith("image/")) DocumentImageProcessor.process(resolver, uri, rotationDegrees, cropSquare) else resolver.openInputStream(uri)?.use { it.readBytes() } ?: error("Unable to read selected document") }.mapCatching { bytes -> _dashboard.value = _dashboard.value.copy(uploadProgress = 35); api.uploadDocument(documentType, if (contentType.startsWith("image/")) "image/jpeg" else contentType, bytes) { progress -> _dashboard.value = _dashboard.value.copy(uploadProgress = progress) } }.onSuccess { _dashboard.value = _dashboard.value.copy(uploadProgress = null); _message.value = "Document submitted for review" }.onFailure { _dashboard.value = _dashboard.value.copy(uploadProgress = null, uploadError = it.message ?: "Document upload failed"); _message.value = it.message ?: "Document upload failed" } } }
    fun cancelDocumentUpload() { uploadJob?.cancel(); uploadJob = null; _dashboard.value = _dashboard.value.copy(uploadProgress = null, uploadError = "Upload cancelled"); _message.value = "Upload cancelled" }
    fun retryDocumentUpload(resolver: ContentResolver, uri: Uri, documentType: String, contentType: String) = uploadDocument(resolver, uri, documentType, contentType)
    fun retryDocumentUpload(resolver: ContentResolver, uri: Uri, documentType: String, contentType: String, rotationDegrees: Int, cropSquare: Boolean) = uploadDocument(resolver, uri, documentType, contentType, rotationDegrees, cropSquare)
    fun submitSupportTicket(category: String, description: String) {
        if (_dashboard.value.supportSubmitting) return
        _dashboard.value = _dashboard.value.copy(supportSubmitting = true)
        viewModelScope.launch {
            runCatching { api.createSupportTicket(category, description) }.onSuccess { id ->
                _dashboard.value = _dashboard.value.copy(supportSubmitting = false, supportSubmission = SupportSubmission(id, description))
                _message.value = "Support request submitted"
            }.onFailure {
                _dashboard.value = _dashboard.value.copy(supportSubmitting = false)
                _message.value = it.message ?: "Support request could not be submitted"
            }
        }
    }
    fun consumeSupportSubmission(id: String) {
        if (_dashboard.value.supportSubmission?.id == id) _dashboard.value = _dashboard.value.copy(supportSubmission = null)
    }
    private val _consent = MutableStateFlow<com.ooro.driver.network.ConsentView?>(null); val consent: StateFlow<com.ooro.driver.network.ConsentView?> = _consent
    private val _showConsent = MutableStateFlow(false); val showConsent: StateFlow<Boolean> = _showConsent
    private val consentPrefs get() = context.getSharedPreferences("driver_consent", Context.MODE_PRIVATE)
    private fun consentLocale() = consentPrefs.getString("locale", null) ?: java.util.Locale.getDefault().language.takeIf { code -> CONSENT_LANGUAGES.any { it.first == code } } ?: "en"
    fun openConsent() { _showConsent.value = true }
    fun closeConsent() { _showConsent.value = false; _message.value = null }
    fun loadConsent(locale: String = consentLocale()) { viewModelScope.launch { consentPrefs.edit().putString("locale", locale).apply(); runCatching { api.consent(locale) }.onSuccess { _consent.value = it; _message.value = null }.onFailure { _message.value = it.message } } }
    fun grantConsent(item: com.ooro.driver.network.ConsentItem) { viewModelScope.launch { runCatching { check(PendingWithdrawals.flush(context, sessionStore.get()?.driverId, api)) { "Your earlier withdrawal has not reached OORO yet. Try again." }; api.grantConsent(item, _consent.value?.locale ?: consentLocale()) }.onFailure { _message.value = it.message }; loadConsent(); refreshActivation() } }
    fun withdrawConsent(purpose: String) { viewModelScope.launch {
        // Stop collecting before asking the server, so a failed request cannot leave tracking running.
        _dashboard.value.dutySession?.let { DutySessionManager.forContext(context).stopLocally(it.id) }
        context.stopService(android.content.Intent(context, com.ooro.driver.duty.DriverDutyLocationService::class.java))
        withContext(Dispatchers.IO) { database.dutyLocations().discardUnsent(); database.locations().discardUnsent(); }
        PendingWithdrawals.add(context, sessionStore.get()?.driverId, purpose)
        runCatching { api.withdrawConsent(purpose, _consent.value?.locale ?: consentLocale()) }.onSuccess {
            PendingWithdrawals.remove(context, sessionStore.get()?.driverId, purpose)
            _dashboard.value = _dashboard.value.copy(dutySession = null)
            refreshActivation(); refreshDashboard()
        }.onFailure { _message.value = it.message ?: "Consent could not be withdrawn. Try again." }
        loadConsent()
    } }
    /** Asks for consent before Android asks for location. Offline, the server still refuses duty without it. */
    fun withConsent(then: () -> Unit) { viewModelScope.launch { val view = runCatching { api.consent(consentLocale()) }.getOrNull(); if (view != null && !view.mayProceed) { _consent.value = view; openConsent() } else then() } }
    fun startDuty() { viewModelScope.launch { if (!PendingWithdrawals.flush(context, sessionStore.get()?.driverId, api)) { _message.value = "Your consent withdrawal has not reached OORO yet. Connect to the internet and try again."; return@launch }; runCatching { DutySessionManager(context, com.ooro.driver.network.ApiProvider(object : SecureTokenProvider { override fun token() = sessionStore.get()?.accessToken })).start() }.onSuccess { _dashboard.value = _dashboard.value.copy(dutySession = it); _message.value = null; runCatching { autoShiftChoice(api.shiftOptions())?.let { option -> api.startShift(option) } }.onFailure { failure -> _message.value = failure.message ?: "Duty started, but the screen shift did not" }; refreshShifts() }.onFailure { _message.value = it.message ?: "Unable to start duty" } } }
    fun endDuty() { val current = _dashboard.value.dutySession ?: return; viewModelScope.launch { DutySessionManager.forContext(context).stopLocally(current.id); _dashboard.value = _dashboard.value.copy(dutySession = null); val shiftEnd = runCatching { endOwnShifts() }; runCatching { DutySessionManager(context, com.ooro.driver.network.ApiProvider(object : SecureTokenProvider { override fun token() = sessionStore.get()?.accessToken })).stop(current) }.onSuccess { _dashboard.value = _dashboard.value.copy(dutySession = null); _message.value = shiftEnd.exceptionOrNull()?.let { "Duty ended, but the screen shift is still open. End it below." } }.onFailure { _message.value = "Location sharing is off on this phone. OORO will be told your duty ended when you are connected." }; refreshShifts() } }
    fun showOnboarding() { if (_step.value == OnboardingStep.APPLICATION_STATUS) _step.value = OnboardingStep.KYC; _mode.value = AppMode.ONBOARDING }
    fun resetSyntheticState() {
        if (!BuildConfig.USE_MOCK_BACKEND) return
        uploadJob?.cancel()
        sessionStore.clear()
        context.getSharedPreferences("driver_mock", Context.MODE_PRIVATE).edit().clear().apply()
        runBlocking(Dispatchers.IO) { database.clearAllTables() }
        _mode.value = AppMode.LOGIN
        _step.value = OnboardingStep.DRIVER_TYPE
        _message.value = null
        _savedPhone.value = ""
        _profile.value = null
        _agreements.value = emptyList()
        _dashboard.value = DashboardState()
        phone = ""
    }
    fun seedSyntheticOtp(phoneNumber: String) {
        if (!BuildConfig.USE_MOCK_BACKEND) return
        phone = phoneNumber
        _savedPhone.value = phoneNumber
        _email.value = "demo.driver@example.test"
        _mode.value = AppMode.OTP
    }
    /** Instrumentation signs in with a session issued by a local API. Isolated test builds only. */
    fun seedSessionForAcceptance(accessToken: String, refreshToken: String, driverId: String) {
        if (!BuildConfig.APPLICATION_ID.endsWith(".isolated")) return
        sessionStore.save(Session(accessToken, refreshToken, driverId))
        _mode.value = AppMode.DASHBOARD
        refreshDashboard()
    }
    fun seedSyntheticAuthenticatedScenario(scenario: String) {
        if (!BuildConfig.USE_MOCK_BACKEND) return
        context.getSharedPreferences("driver_mock", Context.MODE_PRIVATE).edit().putString("scenario", scenario).remove("submitted").commit()
        sessionStore.save(Session("synthetic-access", "synthetic-refresh", "synthetic-driver"))
        phone = "9876543210"
        _savedPhone.value = phone
        when (scenario.uppercase()) {
            "REJECTED" -> { _step.value = OnboardingStep.APPLICATION_STATUS; _mode.value = AppMode.ONBOARDING }
            "APPROVED_NO_DISPLAY" -> { _step.value = OnboardingStep.DISPLAY_OWNERSHIP; _mode.value = AppMode.ONBOARDING }
            "APPROVED" -> { _step.value = OnboardingStep.COMPLETE; _mode.value = AppMode.DASHBOARD }
            else -> { _step.value = OnboardingStep.DRIVER_TYPE; _mode.value = AppMode.ONBOARDING }
        }
        refreshDashboard()
    }
    fun syntheticDebugState(): String = "mode=${_mode.value};step=${_step.value};scenario=${context.getSharedPreferences("driver_mock", Context.MODE_PRIVATE).getString("scenario", "")};session=${sessionStore.get() != null}"
    fun logout() { context.stopService(android.content.Intent(context, com.ooro.driver.duty.DriverDutyLocationService::class.java)); viewModelScope.launch { runCatching { endOwnShifts() }; val ended = SessionRenewal.signOut(); runCatching { if (ended != null) api.logout(ended.refreshToken) }; _mode.value = AppMode.LOGIN; _dashboard.value = DashboardState(); _pulse.value = com.ooro.driver.pulse.PulseUiState() } }
    fun clearMessage() { _message.value = null }
    fun simulate(event: RideEventType) { if (!BuildConfig.ALLOW_DEBUG_SIMULATION) return; handleRideEvent(NormalizedRideEvent(provider = "DEBUG", eventType = event, confidence = 1.0)) }
    private fun handleRideEvent(event: NormalizedRideEvent) {
        val dutySessionId = _dashboard.value.dutySession?.id
        val assignmentEpoch = _shifts.value.firstOrNull { it.mine }?.activeShiftId
        val ownership = snapshotRideEventOwnership(sessionStore.get()?.driverId, dutySessionId, assignmentEpoch)
        val current = _dashboard.value.activeRide
        val machine = RideStateMachine()
        val next = if (current == null) {
            RideCandidate(provider = event.provider, state = runCatching { machine.reduce(RideState.IDLE, event.eventType) }.getOrDefault(RideState.IDLE))
        } else current.copy(
            state = runCatching { machine.reduce(current.state, event.eventType) }.getOrDefault(current.state),
            pickupAt = if (event.eventType == RideEventType.PASSENGER_PICKED_UP) event.timestamp else current.pickupAt,
            completedAt = if (event.eventType == RideEventType.RIDE_COMPLETED) event.timestamp else current.completedAt,
        )
        _dashboard.value = _dashboard.value.copy(activeRide = next, display = when (next.state) {
            RideState.ACTIVE_VERIFIED -> _dashboard.value.display?.copy(state = DisplayState.ACTIVE_PLAYBACK)
            RideState.CANCELLED, RideState.COMPLETED -> _dashboard.value.display?.copy(state = DisplayState.ENDING_SESSION)
            else -> _dashboard.value.display
        })
        viewModelScope.launch {
            val ride = RideEntity(next.id, next.provider, next.state.name, next.createdAt.toString(), next.pickupAt?.toString(), next.completedAt?.toString(), next.verification?.score, next.verification?.status?.name, next.verifiedAdSeconds)
            val row = RideEventEntity(
                eventId = event.eventId, rideId = next.id, provider = event.provider, type = event.eventType.name,
                timestamp = event.timestamp.toString(), confidence = event.confidence, sourcePackage = event.sourcePackage,
                evidence = event.evidence.name, diagnosticCode = event.diagnosticCode,
                driverId = ownership?.driverId, dutySessionId = ownership?.dutySessionId,
                assignmentEpoch = ownership?.assignmentEpoch,
                quarantineReason = when { ownership == null -> "CAPTURE_OWNER_UNAVAILABLE"; ownership.assignmentEpoch == null -> "CAPTURE_ASSIGNMENT_UNKNOWN"; else -> null },
            )
            if (ownership == null) {
                database.rides().save(ride)
                database.rides().addEvent(row)
            } else {
                persistRideEventCapture(ownership, { database.rides().save(ride) }) { snapshot ->
                    database.rides().addEvent(row.copy(driverId = snapshot.driverId, dutySessionId = snapshot.dutySessionId, assignmentEpoch = snapshot.assignmentEpoch))
                }
            }
        }
    }
    override fun onCleared() { NormalizedRideEventBus.unsubscribe(eventListener); otpCountdownJob?.cancel(); super.onCleared() }
    companion object { fun factory(context: Context) = object : ViewModelProvider.Factory { override fun <T : ViewModel> create(modelClass: Class<T>): T { val db = DriverDatabase.get(context); val store = SecureSessionStore(context); val mockPrefs = context.getSharedPreferences("driver_mock", Context.MODE_PRIVATE); val api = if (BuildConfig.USE_MOCK_BACKEND) MockDriverApi(scenario = { mockPrefs.getString("scenario", "APPROVED") ?: "APPROVED" }, submittedProvider = { mockPrefs.getBoolean("submitted", false) }, markSubmitted = { mockPrefs.edit().putBoolean("submitted", true).apply() }) else HttpDriverApi(BuildConfig.API_BASE_URL) { store.get()?.accessToken }; return DriverAppViewModel(db, store, api, context) as T } } }
}
