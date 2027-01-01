package com.ooro.screenplayer.api

import com.ooro.screenplayer.BuildConfig
import com.ooro.screenplayer.data.DeviceStore
import com.ooro.screenplayer.model.*
import android.util.Log
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import org.json.JSONArray
import java.net.HttpURLConnection
import java.net.URL
import java.io.IOException
import java.net.ConnectException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import javax.net.ssl.SSLException
import java.time.Instant

data class DeviceCommand(val id: String, val type: String, val payload: JSONObject?, val expiresAt: Instant?)
data class CommandResult(val commandId: String, val deviceId: String, val status: String, val receivedAt: Instant, val startedAt: Instant?, val completedAt: Instant?, val errorCode: String? = null, val errorMessage: String? = null, val result: JSONObject? = null)
data class ProofUploadResult(val accepted: Int, val acceptedEventIds: Set<String> = emptySet(), val rejectedEventIds: Set<String> = emptySet())
data class LinkedPhoneLocation(val eventId: String, val driverId: String, val installationId: String, val displayId: String,
                               val vehicleId: String?, val shiftId: String, val assignmentEpoch: String,
                               val observedAt: Instant, val latitude: Double, val longitude: Double,
                               val accuracyM: Double, val speedMps: Double?, val bearingDegrees: Double?,
                               val source: String, val sourceSequence: Long, val expiresAt: Instant)
data class LinkLocationResult(val location: LinkedPhoneLocation?, val unavailableReason: String?)
internal fun linkedPhoneLocationEligible(location: LinkedPhoneLocation, screenId: String, now: Instant): Boolean =
    location.displayId == screenId && location.assignmentEpoch == location.shiftId &&
        location.latitude.isFinite() && location.latitude in -90.0..90.0 &&
        location.longitude.isFinite() && location.longitude in -180.0..180.0 &&
        location.accuracyM.isFinite() && location.accuracyM in 0.0..100.0 &&
        location.source in setOf("FUSED_HIGH_ACCURACY", "ANDROID_GNSS") && location.sourceSequence >= 0 &&
        !location.observedAt.isAfter(now.plusSeconds(2)) &&
        !location.observedAt.isBefore(now.minusSeconds(15)) &&
        location.expiresAt > now && !location.expiresAt.isAfter(location.observedAt.plusSeconds(16))
enum class DeviceFailureKind { DNS_ERROR, CONNECTION_REFUSED, TIMEOUT, TLS_ERROR, NETWORK_UNAVAILABLE, AUTH_EXPIRED, AUTH_INVALID, AUTH_REVOKED, DEVICE_NOT_FOUND, PAIRING_REQUIRED, EDGE_REJECTED, SERVER_UNAVAILABLE, MANIFEST_PARSE_FAILED, REQUEST_FAILED }

class DeviceApiException(
    val kind: DeviceFailureKind,
    val status: Int? = null,
    val endpoint: String,
    cause: Throwable? = null,
    val clientRequestId: String? = null,
    val requestId: String? = null,
    val contentType: String? = null,
    val serverInstanceId: String? = null,
    val code: String? = null,
    val retryAfterSeconds: Long? = null,
) : IOException(kind.name, cause)

internal fun classifyDeviceFailure(status: Int, code: String?, edgeRejected: Boolean = false): DeviceFailureKind = when {
    edgeRejected || (status == 403 && code == "CLOUDFLARE_1010") -> DeviceFailureKind.EDGE_REJECTED
    status >= 500 -> DeviceFailureKind.SERVER_UNAVAILABLE
    status == 401 && code in setOf("DEVICE_AUTH_EXPIRED", "TOKEN_EXPIRED", "AUTH_EXPIRED") -> DeviceFailureKind.AUTH_EXPIRED
    status == 401 && code in setOf("DEVICE_REVOKED", "AUTH_REVOKED") -> DeviceFailureKind.AUTH_REVOKED
    status == 401 -> DeviceFailureKind.AUTH_INVALID
    status == 404 && code == "DEVICE_NOT_FOUND" -> DeviceFailureKind.DEVICE_NOT_FOUND
    status == 409 && code == "PAIRING_REQUIRED" -> DeviceFailureKind.PAIRING_REQUIRED
    else -> DeviceFailureKind.REQUEST_FAILED
}
internal fun classifyNetworkFailure(error: Throwable): DeviceFailureKind {
    val cause = generateSequence(error) { it.cause }.firstOrNull { it is UnknownHostException || it is ConnectException || it is SocketTimeoutException || it is SSLException }
    return when (cause) {
        is UnknownHostException -> DeviceFailureKind.DNS_ERROR
        is ConnectException -> DeviceFailureKind.CONNECTION_REFUSED
        is SocketTimeoutException -> DeviceFailureKind.TIMEOUT
        is SSLException -> DeviceFailureKind.TLS_ERROR
        else -> DeviceFailureKind.NETWORK_UNAVAILABLE
    }
}

interface DeviceApi {
    /** Asks for this screen's next token. The present one stays valid until the new one is first used. */
    suspend fun renewCredential(credentials: DeviceCredentials): String = throw UnsupportedOperationException("Credential renewal unavailable")
    suspend fun linkConfiguration(credentials: DeviceCredentials): JSONObject = throw UnsupportedOperationException("Link unavailable")
    suspend fun enrollLinkIdentity(credentials: DeviceCredentials, keyId: String, publicSpki: String, proof: String) { throw UnsupportedOperationException("Link unavailable") }
    suspend fun currentLinkGrants(credentials: DeviceCredentials, keyId: String): JSONObject = throw UnsupportedOperationException("Link unavailable")
    suspend fun deliverLinkMessages(credentials: DeviceCredentials, messages: List<String>): List<String?> = throw UnsupportedOperationException("Link unavailable")
    suspend fun linkedPhoneLocation(credentials: DeviceCredentials): LinkLocationResult = LinkLocationResult(null, "UNSUPPORTED")
    suspend fun pulseContext(credentials: DeviceCredentials): JSONObject = throw UnsupportedOperationException("Pulse unavailable")
    suspend fun uploadPulse(credentials: DeviceCredentials, payload: String): JSONObject = throw UnsupportedOperationException("Pulse unavailable")
 suspend fun acknowledgeLayout(credentials: DeviceCredentials, manifest: DeviceManifest, status: String, errorCode: String? = null) { throw UnsupportedOperationException("Layout acknowledgement is unavailable") }; suspend fun health(); suspend fun pair(request: PairRequest): PairResponse; suspend fun manifest(credentials: DeviceCredentials, correlationId: String? = null): DeviceManifest; suspend fun heartbeat(credentials: DeviceCredentials, status: PlayerStatus, manifestVersion: Long, telemetry: HeartbeatTelemetry = HeartbeatTelemetry()); suspend fun uploadProof(credentials: DeviceCredentials, events: List<ProofOfPlay>): ProofUploadResult; suspend fun pendingCommands(credentials: DeviceCredentials): List<DeviceCommand> = emptyList(); suspend fun acknowledgeCommand(credentials: DeviceCredentials, result: CommandResult) {}; /** The command's status on the server after the report, or null when the server did not say. */ suspend fun reportCommandProgress(credentials: DeviceCredentials, commandId: String, status: String): String? = null; suspend fun reportPairingFailure(credentials: DeviceCredentials, failureStage: String, exceptionClass: String?, sqliteCode: Int?) {}; suspend fun unpair(credentials: DeviceCredentials) }

class MockDeviceApi : DeviceApi {
    override suspend fun health() = Unit
    override suspend fun pair(request: PairRequest) = PairResponse(DeviceCredentials(request.deviceId, "demo-screen", "demo-workspace", "demo-token-${request.deviceId}", "Demo Screen"))
    override suspend fun manifest(credentials: DeviceCredentials, correlationId: String?): DeviceManifest {
        val now = Instant.now()
        return DeviceManifest(1, credentials.screenId, BuildConfig.DEFAULT_TIMEZONE, listOf(ManifestItem("demo-image", "demo-campaign", "demo-creative", CreativeType.IMAGE, "", null, 8, 1, null, null, emptySet(), null, null, "demo-asset", deliveryQuota = DeliveryQuota("demo-grant", 1, 100, false))), now.plusSeconds(900), generatedAt = now, authenticatedServerTime = now)
    }
    override suspend fun heartbeat(credentials: DeviceCredentials, status: PlayerStatus, manifestVersion: Long, telemetry: HeartbeatTelemetry) = Unit
    override suspend fun uploadProof(credentials: DeviceCredentials, events: List<ProofOfPlay>) = ProofUploadResult(events.size, events.map { it.eventId }.toSet())
    override suspend fun unpair(credentials: DeviceCredentials) = Unit
}

class HttpDeviceApi(private val baseUrl: String) : DeviceApi {
    init { require(BuildConfig.DEBUG || baseUrl.startsWith("https://")) { "Release screen builds require HTTPS" } }
    internal suspend fun radius(token: String, action: String, payload: JSONObject): JSONObject {
        require(action == "permit" || action == "proof")
        return JSONObject(request("/api/v1/device/radius/$action", "POST", token, payload.toString())).getJSONObject("data")
    }
    private suspend fun request(path: String, method: String, token: String?, body: String? = null, correlationId: String? = null, timeoutMillis: Int? = null, onSuccess: ((Int, HttpURLConnection) -> Unit)? = null): String = withContext(Dispatchers.IO) {
        val connection = try { (URL(baseUrl.trimEnd('/') + path).openConnection() as HttpURLConnection).apply { requestMethod = method; if (path.startsWith("/api/v1/device/radius/")) { instanceFollowRedirects = false; setRequestProperty("X-OORO-Proof-Ack", "1") }; useCaches = false; connectTimeout = timeoutMillis ?: 10_000; readTimeout = timeoutMillis ?: 15_000; setRequestProperty("Accept", "application/json"); if (path.startsWith("/api/device/pulse/")) setRequestProperty("X-Ooro-Device-Time", System.currentTimeMillis().toString()); if (path == "/api/device/manifest") { setRequestProperty("Cache-Control", "no-cache"); correlationId?.let { setRequestProperty("X-Client-Request-ID", it) } }; token?.let { setRequestProperty("Authorization", "Bearer $it") }; if (body != null) { doOutput = true; setRequestProperty("Content-Type", "application/json"); outputStream.use { it.write(body.toByteArray()) } } } } catch (error: IOException) { throw DeviceApiException(classifyNetworkFailure(error), endpoint = path, cause = error, clientRequestId = correlationId) }
        val status = try { connection.responseCode } catch (error: IOException) { throw DeviceApiException(classifyNetworkFailure(error), endpoint = path, cause = error, clientRequestId = correlationId) }
        if (status !in 200..299) {
            val errorBody = runCatching { (connection.errorStream ?: connection.inputStream).use { it.readBoundedUtf8(16_384) } }.getOrDefault("")
            val detail = runCatching { JSONObject(errorBody).optJSONObject("error")?.optString("code") }.getOrNull().orEmpty()
                .takeIf { it.matches(Regex("[A-Za-z0-9_.-]{1,80}")) }.orEmpty()
            val requestId = responseRequestId(connection, errorBody)
            val contentType = safeContentType(connection.contentType)
            val instanceId = safeResponseInstanceId(connection)
            val edgeRejected = status == 403 && (
                !connection.getHeaderField("cf-ray").isNullOrBlank() ||
                    connection.getHeaderField("server")?.contains("cloudflare", ignoreCase = true) == true ||
                    errorBody.contains("error 1010", ignoreCase = true)
                )
            if (path == "/api/device/manifest") {
                Log.w("OoroManifestSync", "manifest response failed clientRequestId=${correlationId ?: "unavailable"} requestId=${requestId ?: "unavailable"} status=$status contentType=${contentType ?: "unavailable"} failureClass=${classifyDeviceFailure(status, detail, edgeRejected)} serverInstanceId=${instanceId ?: "unavailable"}")
            }
            throw DeviceApiException(classifyDeviceFailure(status, detail.takeIf { it.isNotBlank() }, edgeRejected), status, path,
                clientRequestId = correlationId, requestId = requestId, contentType = contentType, serverInstanceId = instanceId, code = detail.takeIf { it.isNotBlank() }, retryAfterSeconds = connection.getHeaderField("Retry-After")?.toLongOrNull())
        }
        onSuccess?.invoke(status, connection)
        return@withContext connection.inputStream.bufferedReader().use { it.readText() }
    }
    override suspend fun pulseContext(credentials: DeviceCredentials) = JSONObject(request("/api/device/pulse/context", "GET", credentials.token)).getJSONObject("data")
    override suspend fun uploadPulse(credentials: DeviceCredentials, payload: String) = JSONObject(request("/api/device/pulse/batches", "POST", credentials.token, payload)).getJSONObject("data")
    override suspend fun linkConfiguration(credentials: DeviceCredentials): JSONObject {
        if (!BuildConfig.LINK_ENABLED) throw DeviceApiException(DeviceFailureKind.NETWORK_UNAVAILABLE, endpoint = "/api/device/link/config")
        return JSONObject(request("/api/device/link/config", "GET", credentials.token)).getJSONObject("data")
    }
    override suspend fun enrollLinkIdentity(credentials: DeviceCredentials, keyId: String, publicSpki: String, proof: String) {
        if (!BuildConfig.LINK_ENABLED) return
        require(keyId.length == 36 && publicSpki.length in 32..1024 && proof.length in 1..4096)
        request("/api/device/link/keys", "POST", credentials.token,
            JSONObject().put("keyId", keyId).put("publicSpki", publicSpki).put("proof", proof).toString())
    }
    override suspend fun currentLinkGrants(credentials: DeviceCredentials, keyId: String): JSONObject {
        if (!BuildConfig.LINK_ENABLED) throw DeviceApiException(DeviceFailureKind.NETWORK_UNAVAILABLE, endpoint = "/api/device/link/grants/current")
        require(keyId.length == 36)
        return JSONObject(request("/api/device/link/grants/current", "POST", credentials.token,
            JSONObject().put("keyId", keyId).toString())).getJSONObject("data")
    }
    override suspend fun deliverLinkMessages(credentials: DeviceCredentials, messages: List<String>): List<String?> {
        if (!BuildConfig.LINK_ENABLED) return emptyList()
        require(messages.size in 1..20 && messages.all { it.length in 1..32 * 1024 })
        val data = JSONObject(request("/api/device/link/messages", "POST", credentials.token,
            JSONObject().put("messages", org.json.JSONArray(messages)).toString())).getJSONObject("data")
        val results = data.optJSONArray("results") ?: return emptyList()
        return (0 until results.length()).map { index ->
            results.optJSONObject(index)?.optString("receipt")?.takeIf { it.isNotBlank() && it != "null" }
        }
    }
    override suspend fun linkedPhoneLocation(credentials: DeviceCredentials): LinkLocationResult {
        if (!BuildConfig.LINK_ENABLED) return LinkLocationResult(null, "FEATURE_DISABLED")
        val data = JSONObject(request("/api/device/link/location", "GET", credentials.token)).getJSONObject("data")
        if (data.optString("state") != "AVAILABLE") return LinkLocationResult(null, data.optString("reason", "UNAVAILABLE"))
        val row = data.getJSONObject("location")
        val location = LinkedPhoneLocation(
            eventId = row.getString("eventId"), driverId = row.getString("driverId"), installationId = row.getString("installationId"),
            displayId = row.getString("displayId"), vehicleId = row.optString("vehicleId").takeIf(String::isNotBlank),
            shiftId = row.getString("shiftId"), assignmentEpoch = row.getString("assignmentEpoch"),
            observedAt = Instant.parse(row.getString("observedAt")), latitude = row.getDouble("latitude"), longitude = row.getDouble("longitude"),
            accuracyM = row.getDouble("accuracyM"), speedMps = row.optDouble("speedMps").takeIf { !it.isNaN() },
            bearingDegrees = row.optDouble("bearingDegrees").takeIf { !it.isNaN() }, source = row.getString("source"),
            sourceSequence = row.getLong("sourceSequence"), expiresAt = Instant.parse(row.getString("expiresAt")),
        )
        if (!linkedPhoneLocationEligible(location, credentials.screenId, Instant.now())) {
            return LinkLocationResult(null, "INVALID_STALE_OR_WRONG_ASSIGNMENT")
        }
        return LinkLocationResult(location, null)
    }
    override suspend fun acknowledgeLayout(credentials: DeviceCredentials, manifest: DeviceManifest, status: String, errorCode: String?) {
        val body = JSONObject(manifest.layoutDelivery ?: return)
        request("/api/device/layout/ack", "POST", credentials.token, JSONObject().put("assignmentId", body.getString("assignmentId")).put("revisionId", body.getString("revisionId")).put("contractHash", body.getString("contractHash")).put("manifestVersion", manifest.version).put("status", status).apply { if (errorCode != null) put("errorCode", errorCode) }.toString())
    }
    override suspend fun health() { request("/api/health", "GET", null) }
    override suspend fun pair(request: PairRequest): PairResponse { val json = request.toJson(); val body = request("/api/device/pair", "POST", null, json); val envelope = JSONObject(body); val obj = envelope.optJSONObject("data") ?: envelope; return PairResponse(DeviceCredentials(request.deviceId, obj.getString("screenId"), obj.optString("workspaceId"), obj.getString("deviceToken"), obj.optString("deviceName", "OORO Screen"))) }
    override suspend fun manifest(credentials: DeviceCredentials, correlationId: String?): DeviceManifest {
        com.ooro.screenplayer.RuntimeDiagnostics.increment(com.ooro.screenplayer.RuntimeDiagnostics.Counter.MANIFEST_REQUEST)
        val clientRequestId = correlationId ?: java.util.UUID.randomUUID().toString()
        var responseStatus: Int? = null
        var responseInstanceId: String? = null
        var responseHeaderRequestId: String? = null
        var responseContentType: String? = null
        val response = request("/api/device/manifest", "GET", credentials.token, correlationId = clientRequestId, onSuccess = { status, connection ->
            responseStatus = status
            responseInstanceId = safeResponseInstanceId(connection)
            responseHeaderRequestId = safeHeaderRequestId(connection)
            responseContentType = safeContentType(connection.contentType)
        })
        val envelope = try { JSONObject(response) } catch (error: Exception) {
            throw DeviceApiException(DeviceFailureKind.MANIFEST_PARSE_FAILED, responseStatus, "/api/device/manifest", error,
                clientRequestId, requestId = responseHeaderRequestId, contentType = responseContentType, serverInstanceId = responseInstanceId)
        }
        val data = envelope.optJSONObject("data") ?: envelope
        val rawServerTime = data.optString("authenticatedServerTime").takeIf { it.isNotBlank() && it != "null" }
        val requestId = safeDiagnosticId(envelope.optString("requestId"))
        val instanceId = data.optString("serverInstanceId").takeIf { it.isNotBlank() && it != "null" } ?: responseInstanceId
        val manifest = try { ManifestCodec.parse(data.toString()) } catch (error: Exception) {
            throw DeviceApiException(DeviceFailureKind.MANIFEST_PARSE_FAILED, responseStatus, "/api/device/manifest", error,
                clientRequestId, requestId, responseContentType, safeDiagnosticId(instanceId))
        }
        Log.i("OoroManifestSync", "manifest response clientRequestId=$clientRequestId requestId=${requestId ?: "unavailable"} status=${responseStatus ?: "unknown"} contentType=${responseContentType ?: "unavailable"} serverInstanceId=${safeDiagnosticId(instanceId) ?: "unavailable"} version=${manifest.version} itemCount=${manifest.items.size}")
        return manifest.copy(technicianAccess = data.optJSONObject("technicianAccess")?.toString(), rawAuthenticatedServerTime = rawServerTime, requestId = requestId, serverInstanceId = safeDiagnosticId(instanceId), manifestHttpStatus = responseStatus, clientRequestId = clientRequestId, manifestContentType = responseContentType)
    }
    override suspend fun heartbeat(credentials: DeviceCredentials, status: PlayerStatus, manifestVersion: Long, telemetry: HeartbeatTelemetry) { com.ooro.screenplayer.RuntimeDiagnostics.increment(com.ooro.screenplayer.RuntimeDiagnostics.Counter.HEARTBEAT_REQUEST); val location = telemetry.location; val metrics = android.content.res.Resources.getSystem().displayMetrics; val supportsSponsoredSlot = maxOf(metrics.widthPixels, metrics.heightPixels) >= 1280 && minOf(metrics.widthPixels, metrics.heightPixels) >= 720; request("/api/device/heartbeat", "POST", credentials.token, JSONObject().put("screenId", credentials.screenId).put("deviceId", credentials.deviceId).put("status", status.name).put("screenState", status.name).put("playbackState", telemetry.playbackState).put("manifestVersion", manifestVersion).put("appVersion", BuildConfig.VERSION_NAME).put("androidVersion", android.os.Build.VERSION.RELEASE).put("manufacturer", android.os.Build.MANUFACTURER).put("model", android.os.Build.MODEL).put("networkType", telemetry.networkType).put("networkConnected", telemetry.networkConnected).put("storageFree", telemetry.storageFree).put("storageTotal", telemetry.storageTotal).put("currentCampaignId", telemetry.campaignId).put("currentCreativeId", telemetry.creativeId).put("currentAssetId", telemetry.assetId).put("playbackStartedAt", telemetry.playbackStartedAt?.toString()).put("playbackPositionMs", telemetry.playbackPositionMs).put("expectedDurationMs", telemetry.expectedDurationMs).put("supportedCommands", telemetry.supportedCommands?.let { JSONArray(it) }).put("supportsDeliveryQuota", true).put("supportsLiveLayout", true).put("supportsSponsoredSlot", supportsSponsoredSlot).put("latitude", location?.latitude).put("longitude", location?.longitude).put("accuracyMeters", location?.accuracyMeters).put("speedMps", location?.speedMps).put("headingDegrees", location?.headingDegrees).put("locationOccurredAt", location?.occurredAt?.let { Instant.ofEpochMilli(it).toString() }).put("timestamp", Instant.now().toString()).toString()) }
    override suspend fun uploadProof(credentials: DeviceCredentials, events: List<ProofOfPlay>): ProofUploadResult {
        val payload = JSONArray().apply { events.forEach { put(proofEventPayload(it)) } }
        return parseProofUploadResult(request("/api/device/proof-of-play", "POST", credentials.token, JSONObject().put("events", payload).toString()))
    }
    override suspend fun pendingCommands(credentials: DeviceCredentials): List<DeviceCommand> { val root = JSONObject(request("/api/device/commands", "GET", credentials.token)); val values = root.optJSONArray("data") ?: root.optJSONArray("commands") ?: org.json.JSONArray(); return (0 until values.length()).map { val j = values.getJSONObject(it); val expiresAt = j.optString("expiresAt").takeIf { value -> value.isNotBlank() && value != "null" }?.let(Instant::parse); DeviceCommand(j.getString("id"), j.getString("commandType"), j.optJSONObject("payload"), expiresAt) } }
    override suspend fun acknowledgeCommand(credentials: DeviceCredentials, result: CommandResult) { request("/api/device/commands/${result.commandId}/ack", "POST", credentials.token, JSONObject().put("status", result.status).put("receivedAt", result.receivedAt.toString()).put("startedAt", result.startedAt?.toString()).put("completedAt", result.completedAt?.toString()).put("errorCode", result.errorCode).put("errorMessage", result.errorMessage).put("result", result.result).toString()) }
    override suspend fun reportCommandProgress(credentials: DeviceCredentials, commandId: String, status: String): String? = commandStatusOf(request("/api/device/commands/$commandId/ack", "POST", credentials.token, JSONObject().put("status", status).toString(), timeoutMillis = 3_000))
    override suspend fun renewCredential(credentials: DeviceCredentials): String = JSONObject(request("/api/device/rotate-credential", "POST", credentials.token)).getJSONObject("data").getString("deviceToken")
    override suspend fun unpair(credentials: DeviceCredentials) { request("/api/device/unpair", "POST", credentials.token) }
    override suspend fun reportPairingFailure(credentials: DeviceCredentials, failureStage: String, exceptionClass: String?, sqliteCode: Int?) {
        require(failureStage.matches(Regex("[A-Z_]{1,48}")))
        val payload = JSONObject().put("failureStage", failureStage)
        exceptionClass?.takeIf { it.matches(Regex("[A-Za-z][A-Za-z0-9]{0,79}")) }?.let { payload.put("exceptionClass", it) }
        sqliteCode?.takeIf { it in 0..255 }?.let { payload.put("sqliteCode", it) }
        request("/api/device/pairing-failed", "POST", credentials.token, payload.toString())
    }
    private fun PairRequest.toJson() = JSONObject().put("pairingCode", pairingCode).put("deviceId", deviceId).put("manufacturer", manufacturer).put("model", model).put("androidVersion", androidVersion).put("appVersion", BuildConfig.VERSION_NAME).toString()
}

internal fun commandStatusOf(body: String): String? = runCatching { JSONObject(body).optJSONObject("data")?.optString("status")?.takeIf { it.isNotBlank() && it != "null" } }.getOrNull()

private fun responseRequestId(connection: HttpURLConnection, errorBody: String): String? =
    safeHeaderRequestId(connection)
        ?: runCatching { safeDiagnosticId(JSONObject(errorBody).optString("requestId")) }.getOrNull()

private fun safeHeaderRequestId(connection: HttpURLConnection): String? =
    safeDiagnosticId(connection.getHeaderField("x-request-id") ?: connection.getHeaderField("x-correlation-id") ?: connection.getHeaderField("cf-ray"))

private fun safeResponseInstanceId(connection: HttpURLConnection): String? =
    safeDiagnosticId(connection.getHeaderField("x-server-instance-id"))

internal fun safeContentType(value: String?): String? = value?.take(120)?.takeIf {
    it.matches(Regex("[A-Za-z0-9!#$&^_.+-]+/[A-Za-z0-9!#$&^_.+-]+(?:\\s*;\\s*[A-Za-z0-9!#$&^_.+-]+=[A-Za-z0-9!#$&^_.+\\-]+)?"))
}

internal fun safeDiagnosticId(value: String?): String? = value?.takeIf {
    it.length in 1..96 && it.matches(Regex("[A-Za-z0-9._:-]+"))
}

private fun java.io.InputStream.readBoundedUtf8(maxBytes: Int): String {
    val output = java.io.ByteArrayOutputStream()
    val buffer = ByteArray(1024)
    var remaining = maxBytes
    while (remaining > 0) {
        val count = read(buffer, 0, minOf(buffer.size, remaining))
        if (count <= 0) break
        output.write(buffer, 0, count)
        remaining -= count
    }
    return output.toString(Charsets.UTF_8.name())
}

object ManifestCodec {
    fun parse(body: String): DeviceManifest {
        val root = JSONObject(body)
        val items = buildList {
            val values = root.optJSONArray("items") ?: org.json.JSONArray()
            for (index in 0 until values.length()) {
                val item = values.getJSONObject(index)
                val offerJson = item.optJSONObject("offer") ?: JSONObject()
                val cta = runCatching { CtaType.valueOf(offerJson.optString("ctaType").uppercase()) }.getOrNull()
                val optional = { key: String -> offerJson.optString(key).takeIf { it.isNotBlank() && it != "null" } }
                val offer = OfferMetadata(brandName = optional("brandName"), promotionalText = optional("promotionalText"), offerTitle = optional("offerTitle"), offerSubtitle = optional("offerSubtitle"), offerValue = optional("offerValue"), ctaType = cta, ctaLabel = optional("ctaLabel"), ctaUrl = optional("ctaUrl"), qrUrl = optional("qrUrl"), qrEnabled = item.takeIf { it.has("qrEnabled") }?.optBoolean("qrEnabled"), secondaryCtaLabel = optional("secondaryCtaLabel"), secondaryCtaUrl = optional("secondaryCtaUrl"), contactPhone = optional("contactPhone"), contactUrl = optional("contactUrl"), scanCount = offerJson.optInt("scanCount", -1).takeIf { it >= 0 }, scanCountDisplayEnabled = offerJson.optBoolean("scanCountDisplayEnabled", false), accentColor = optional("accentColor"), authorizedDestinationId = optional("authorizedDestinationId"))
                val fitMode = runCatching { FitMode.valueOf(item.optString("fitMode", "FIT").uppercase()) }.getOrDefault(FitMode.FIT)
                val type = CreativeType.valueOf(item.getString("type").uppercase())
                val quotaJson = item.optJSONObject("deliveryQuota")
                val quota = quotaJson?.let { DeliveryQuota(it.optString("id"), it.optInt("revision", 0), if (it.isNull("remainingPlays")) null else it.optInt("remainingPlays"), it.optBoolean("unlimited", false)) }
                add(ManifestItem(item.getString("id"), item.getString("campaignId"), item.getString("creativeId"), type, item.getString("url"), item.optString("checksum").takeIf { it.isNotBlank() && it != "null" }, item.optInt("durationSeconds", 10).coerceAtLeast(1), item.optInt("priority", 0), item.optString("startAt").takeIf { it.isNotBlank() && it != "null" }?.let(Instant::parse), item.optString("endAt").takeIf { it.isNotBlank() && it != "null" }?.let(Instant::parse), emptySet(), null, null, item.optString("assetId").takeIf { it.isNotBlank() && it != "null" }, fitMode, offer, sequence = item.optInt("sequence", index), deliveryQuota = quota, deliverySlot = item.optString("deliverySlot").takeIf { it.isNotBlank() && it != "null" }))
            }
        }
        val layoutJson = root.optJSONObject("layout")
        val layoutName = layoutJson?.optString("type") ?: root.optString("layout", "FULLSCREEN_AD")
        val layout = runCatching { DisplayLayout.valueOf(layoutName.uppercase()) }.getOrDefault(DisplayLayout.FULLSCREEN_AD)
        val config = LayoutConfig(layoutJson?.optInt("primaryWidthPercent", 67) ?: 67, layoutJson?.optInt("adHeightPercent", 89) ?: 89, layoutJson?.optInt("qrHeightPercent", 32) ?: 32, layoutJson?.optInt("newsScrollSpeed", 42) ?: 42, layoutJson?.optInt("sponsoredHeightPercent", 25) ?: 25, layoutJson?.optInt("minWidthPx", 0) ?: 0, layoutJson?.optInt("minHeightPx", 0) ?: 0, layoutJson?.optInt("layoutVersion", 1) ?: 1)
        val newsJson = root.optJSONObject("news") ?: JSONObject()
        val announcements = buildList { newsJson.optJSONArray("announcements")?.let { array -> for (index in 0 until array.length()) { val item = array.getJSONObject(index); add(NewsAnnouncement(item.optString("id"), item.optString("text"), item.optInt("priority", 0))) } } }
        val sponsored = root.optJSONObject("sponsoredItem")?.let { sponsor ->
            val sponsoredRoot = JSONObject(root.toString()).put("sponsoredItem", JSONObject.NULL).put("items", org.json.JSONArray().put(sponsor))
            parse(sponsoredRoot.toString()).items.firstOrNull()?.takeIf { it.type == CreativeType.IMAGE }
        }
        val reasons = root.optJSONArray("deliveryReasons")?.let { values -> buildList { for (index in 0 until values.length()) add(values.optString(index)) } }.orEmpty()
        val rawTrustedServerTime = root.optString("authenticatedServerTime").takeIf { it.isNotBlank() && it != "null" }
        val trustedServerTime = rawTrustedServerTime?.let { raw -> runCatching { Instant.parse(raw) }.getOrNull() }
        return DeviceManifest(root.optLong("version"), root.optString("screenId"), root.optString("timezone", BuildConfig.DEFAULT_TIMEZONE), items, root.optString("validUntil").takeIf { it.isNotBlank() && it != "null" }?.let(Instant::parse), layout, config, NewsConfig(newsJson.optInt("scrollSpeed", 42), announcements), layoutJson?.optInt("contractVersion", 1)?.coerceAtLeast(1) ?: 1, sponsored, root.optJSONObject("layoutStudioContract")?.toString(), root.optString("generatedAt").takeIf { it.isNotBlank() && it != "null" }?.let(Instant::parse), reasons, trustedServerTime, rawAuthenticatedServerTime = rawTrustedServerTime, layoutDelivery = root.optJSONObject("layoutDelivery")?.toString(), layoutVersion = root.optInt("layoutVersion", if ((layoutJson?.optInt("contractVersion", 1) ?: 1) >= 3) 3 else 1), radiusPolicy = root.optJSONObject("radius")?.takeIf { it.optInt("version") == 1 && it.optBoolean("onlineOnly") && it.optString("allocation") == "EMPTY_PRIMARY_ONLY" }?.optInt("policyVersion")?.takeIf { it > 0 }, sponsorSlot = root.optJSONObject("sponsorSlot")?.let { slot -> com.ooro.screenplayer.model.V3SponsorSlotContract(slot.optInt("contractVersion"), slot.optString("slotId"), slot.optJSONObject("creative")?.let { ref -> com.ooro.screenplayer.model.SponsorCreativeReference(ref.optString("campaignId"), ref.optString("creativeId"), ref.optString("assetId")) }) }, widgets = root.optJSONArray("widgets")?.toString())
    }
    fun encode(manifest: DeviceManifest): String = JSONObject().putOpt("widgets", manifest.widgets?.let { org.json.JSONArray(it) }).put("version", manifest.version).put("screenId", manifest.screenId).put("timezone", manifest.timezone).put("generatedAt", manifest.generatedAt?.toString()).put("authenticatedServerTime", manifest.authenticatedServerTime?.toString()).put("deliveryReasons", org.json.JSONArray(manifest.deliveryReasons)).put("layout", JSONObject().put("type", manifest.layout.name).put("contractVersion", manifest.layoutContractVersion).put("layoutVersion", manifest.layoutConfig.layoutVersion).put("primaryWidthPercent", manifest.layoutConfig.primaryWidthPercent).put("adHeightPercent", manifest.layoutConfig.adHeightPercent).put("qrHeightPercent", manifest.layoutConfig.qrHeightPercent).put("newsScrollSpeed", manifest.layoutConfig.newsScrollSpeed).put("sponsoredHeightPercent", manifest.layoutConfig.sponsoredHeightPercent).put("minWidthPx", manifest.layoutConfig.minWidthPx).put("minHeightPx", manifest.layoutConfig.minHeightPx)).put("news", JSONObject().put("scrollSpeed", manifest.news.scrollSpeed).put("announcements", org.json.JSONArray(manifest.news.announcements.map { JSONObject().put("id", it.id).put("text", it.text).put("priority", it.priority) }))).put("validUntil", manifest.validUntil?.toString()).put("items", org.json.JSONArray(manifest.items.map(::itemJson))).put("sponsoredItem", manifest.sponsoredItem?.let(::itemJson)).put("layoutVersion", manifest.layoutVersion).put("sponsorSlot", manifest.sponsorSlot?.let { slot -> JSONObject().put("contractVersion", slot.contractVersion).put("slotId", slot.slotId).put("creative", slot.creative?.let { ref -> JSONObject().put("campaignId", ref.campaignId).put("creativeId", ref.creativeId).put("assetId", ref.assetId) }) }).put("layoutDelivery", manifest.layoutDelivery?.let { JSONObject(it) }).put("layoutStudioContract", manifest.layoutStudioContract?.let { runCatching { JSONObject(it) }.getOrNull() }).toString()

    private fun itemJson(item: ManifestItem) = JSONObject().put("id", item.id).put("campaignId", item.campaignId).put("creativeId", item.creativeId).put("assetId", item.assetId).put("type", item.type.name.lowercase()).put("url", item.url).put("checksum", item.checksum).put("durationSeconds", item.durationSeconds).put("priority", item.priority).put("startAt", item.startAt?.toString()).put("endAt", item.endAt?.toString()).put("playsPerLoop", item.playsPerLoop).put("exclusive", item.exclusive).put("sequence", item.sequence).put("deliverySlot", item.deliverySlot).put("deliveryQuota", item.deliveryQuota?.let { JSONObject().put("id", it.id).put("revision", it.revision).put("remainingPlays", it.remainingPlays).put("unlimited", it.unlimited) }).put("fitMode", item.fitMode.name).put("qrEnabled", item.qrEnabled).put("offer", JSONObject().put("brandName", item.offer.brandName).put("promotionalText", item.offer.promotionalText).put("offerTitle", item.offer.offerTitle).put("offerSubtitle", item.offer.offerSubtitle).put("offerValue", item.offer.offerValue).put("ctaType", item.offer.ctaType?.name).put("ctaLabel", item.offer.ctaLabel).put("ctaUrl", item.offer.ctaUrl).put("qrUrl", item.offer.qrUrl).put("authorizedDestinationId", item.offer.authorizedDestinationId).put("secondaryCtaLabel", item.offer.secondaryCtaLabel).put("secondaryCtaUrl", item.offer.secondaryCtaUrl).put("contactPhone", item.offer.contactPhone).put("contactUrl", item.offer.contactUrl).put("scanCount", item.offer.scanCount).put("scanCountDisplayEnabled", item.offer.scanCountDisplayEnabled).put("accentColor", item.offer.accentColor))
}

class ApiProvider(private val store: DeviceStore) { val api: DeviceApi = if (BuildConfig.USE_MOCK_BACKEND) MockDeviceApi() else HttpDeviceApi(BuildConfig.API_BASE_URL) }

/** The API explicitly returns acceptedEventIds; an accepted count alone is not a deletion acknowledgement. */
internal fun parseProofUploadResult(response: String): ProofUploadResult {
    val root = JSONObject(response)
    val data = root.optJSONObject("data") ?: root
    val accepted = data.optInt("accepted", 0).coerceAtLeast(0)
    val ids = data.optJSONArray("acceptedEventIds")?.let { array ->
        buildSet {
            for (index in 0 until array.length()) {
                val id = array.optString(index).trim()
                if (id.isNotEmpty() && id != "null") add(id)
            }
        }
    }.orEmpty()
    val rejected = data.optJSONArray("rejected")
    val refused = (0 until (rejected?.length() ?: 0)).mapNotNull { rejected!!.optJSONObject(it)?.optString("eventId")?.takeIf { id -> id.isNotBlank() && id != "null" } }.toSet()
    return ProofUploadResult(accepted, ids, refused)
}

internal fun proofEventPayload(event: ProofOfPlay): JSONObject = JSONObject()
    .put("eventId", event.eventId)
    .put("proofId", event.eventId)
    .put("screenId", event.screenId)
    .put("deviceId", event.deviceId)
    .put("campaignId", event.campaignId)
    .put("creativeId", event.creativeId)
    .put("assetId", event.assetId)
    .put("scheduleItemId", event.scheduleItemId)
    .put("startedAt", event.startedAt.toString())
    .put("endedAt", event.endedAt.toString())
    .put("expectedDuration", event.expectedDurationMs / 1000)
    .put("actualDuration", event.actualPlayedMs / 1000)
    .put("playbackCompleted", event.success)
    .put("success", event.success)
    .put("failureReason", event.failureReason)
    .put("appVersion", event.appVersion)
    .put("slot", event.slot)
    .put("deliveryGrantId", event.deliveryGrantId)
    .put("deliveryQuotaRevision", event.deliveryQuotaRevision)
    .put("manifestVersion", event.manifestVersion).put("timingVerified", event.timingVerified)


internal fun validateManifest(manifest: DeviceManifest, expectedScreenId: String, now: Instant = Instant.now()) {
    require(manifest.screenId == expectedScreenId) { "manifest screen does not match paired screen" }
    require(manifest.version >= 0L) { "manifest version is invalid" }
    require(manifest.timezone.isNotBlank()) { "manifest timezone is missing" }
    require(manifest.layoutVersion == 1 || manifest.layoutVersion == 3) { "manifest layout version is unsupported" }
    java.time.ZoneId.of(manifest.timezone)
    require((manifest.items + listOfNotNull(manifest.sponsoredItem)).all { item -> item.durationSeconds in 1..86_400 && item.url.isNotBlank() && (item.url.startsWith("https://") || (BuildConfig.DEBUG && item.url.startsWith("http://"))) && (item.checksum == null || item.checksum.matches(Regex("[0-9a-fA-F]{64}"))) }) { "manifest contains an invalid asset" }
    // The sponsor authorization is optional. Invalid or unsupported references
    // fail closed in v3SponsorItem() without withholding the primary playlist.
    require(manifest.validUntil?.isAfter(now) == true) { "manifest authorization window is missing or expired" }
    // An absent or malformed sponsor reference disables only that placement. It
    // never promotes an unreferenced item into a sponsored rendering lane.
    manifest.v3SponsorItem(now)
}
