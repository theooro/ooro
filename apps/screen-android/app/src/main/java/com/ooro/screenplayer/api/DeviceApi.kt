package com.ooro.screenplayer.api

import com.ooro.screenplayer.BuildConfig
import com.ooro.screenplayer.data.DeviceStore
import com.ooro.screenplayer.model.*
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
import java.time.DayOfWeek
import java.time.LocalTime

data class DeviceCommand(val id: String, val type: String, val payload: JSONObject?, val expiresAt: Instant?)
data class CommandResult(val commandId: String, val deviceId: String, val status: String, val receivedAt: Instant, val startedAt: Instant?, val completedAt: Instant?, val errorCode: String? = null, val errorMessage: String? = null)
data class ProofUploadResult(val accepted: Int, val acceptedEventIds: Set<String> = emptySet())
enum class DeviceFailureKind { DNS_ERROR, CONNECTION_REFUSED, TIMEOUT, TLS_ERROR, NETWORK_UNAVAILABLE, AUTH_EXPIRED, AUTH_INVALID, AUTH_REVOKED, DEVICE_NOT_FOUND, PAIRING_REQUIRED, SERVER_UNAVAILABLE, REQUEST_FAILED }

class DeviceApiException(val kind: DeviceFailureKind, val status: Int? = null, val endpoint: String, cause: Throwable? = null) : IOException(kind.name, cause)

internal fun classifyDeviceFailure(status: Int, code: String?): DeviceFailureKind = when {
    status >= 500 -> DeviceFailureKind.SERVER_UNAVAILABLE
    status == 401 && code in setOf("DEVICE_AUTH_EXPIRED", "TOKEN_EXPIRED", "AUTH_EXPIRED") -> DeviceFailureKind.AUTH_EXPIRED
    status == 401 && code in setOf("DEVICE_REVOKED", "AUTH_REVOKED") -> DeviceFailureKind.AUTH_REVOKED
    status == 401 -> DeviceFailureKind.AUTH_INVALID
    status == 404 && code == "DEVICE_NOT_FOUND" -> DeviceFailureKind.DEVICE_NOT_FOUND
    status == 404 -> DeviceFailureKind.PAIRING_REQUIRED
    else -> DeviceFailureKind.REQUEST_FAILED
}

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
    return ProofUploadResult(accepted, ids)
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

interface DeviceApi { suspend fun health(); suspend fun pair(request: PairRequest): PairResponse; suspend fun manifest(credentials: DeviceCredentials): DeviceManifest; suspend fun heartbeat(credentials: DeviceCredentials, status: PlayerStatus, manifestVersion: Long, telemetry: HeartbeatTelemetry = HeartbeatTelemetry()); suspend fun uploadProof(credentials: DeviceCredentials, events: List<ProofOfPlay>): ProofUploadResult; suspend fun pendingCommands(credentials: DeviceCredentials): List<DeviceCommand> = emptyList(); suspend fun acknowledgeCommand(credentials: DeviceCredentials, result: CommandResult) {}; suspend fun unpair(credentials: DeviceCredentials) }

class MockDeviceApi : DeviceApi {
    override suspend fun health() = Unit
    override suspend fun pair(request: PairRequest) = PairResponse(DeviceCredentials(request.deviceId, "demo-screen", "demo-workspace", "demo-token-${request.deviceId}", "Demo Screen"))
    override suspend fun manifest(credentials: DeviceCredentials) = DeviceManifest(1, credentials.screenId, BuildConfig.DEFAULT_TIMEZONE, listOf(ManifestItem("demo-image", "demo-campaign", "demo-creative", CreativeType.IMAGE, "", null, 8, 1, null, null, emptySet(), null, null, "demo-asset")), null)
    override suspend fun heartbeat(credentials: DeviceCredentials, status: PlayerStatus, manifestVersion: Long, telemetry: HeartbeatTelemetry) = Unit
    override suspend fun uploadProof(credentials: DeviceCredentials, events: List<ProofOfPlay>) = ProofUploadResult(events.size, events.map { it.eventId }.toSet())
    override suspend fun unpair(credentials: DeviceCredentials) = Unit
}

class HttpDeviceApi(private val baseUrl: String) : DeviceApi {
    init { require(BuildConfig.DEBUG || baseUrl.startsWith("https://")) { "Release screen builds require HTTPS" } }
    private suspend fun request(path: String, method: String, token: String?, body: String? = null): String = withContext(Dispatchers.IO) {
        val connection = try { (URL(baseUrl.trimEnd('/') + path).openConnection() as HttpURLConnection).apply { requestMethod = method; connectTimeout = 10_000; readTimeout = 15_000; setRequestProperty("Accept", "application/json"); token?.let { setRequestProperty("Authorization", "Bearer $it") }; if (body != null) { doOutput = true; setRequestProperty("Content-Type", "application/json"); outputStream.use { it.write(body.toByteArray()) } } } } catch (error: IOException) { throw DeviceApiException(classifyNetworkFailure(error), endpoint = path, cause = error) }
        val status = try { connection.responseCode } catch (error: IOException) { throw DeviceApiException(classifyNetworkFailure(error), endpoint = path, cause = error) }
        if (status !in 200..299) {
            val errorBody = runCatching { (connection.errorStream ?: connection.inputStream).bufferedReader().use { it.readText() } }.getOrDefault("")
            val detail = runCatching { JSONObject(errorBody).optJSONObject("error")?.optString("code") }.getOrNull().orEmpty()
            throw DeviceApiException(classifyDeviceFailure(status, detail.takeIf { it.isNotBlank() }), status, path)
        }
        return@withContext connection.inputStream.bufferedReader().use { it.readText() }
    }
    override suspend fun health() { request("/api/health", "GET", null) }
    override suspend fun pair(request: PairRequest): PairResponse { val json = request.toJson(); val body = request("/api/device/pair", "POST", null, json); val envelope = JSONObject(body); val obj = envelope.optJSONObject("data") ?: envelope; return PairResponse(DeviceCredentials(request.deviceId, obj.getString("screenId"), obj.optString("workspaceId"), obj.getString("deviceToken"), obj.optString("deviceName", "OORO Screen"))) }
    override suspend fun manifest(credentials: DeviceCredentials): DeviceManifest { com.ooro.screenplayer.RuntimeDiagnostics.increment(com.ooro.screenplayer.RuntimeDiagnostics.Counter.MANIFEST_REQUEST); val envelope = JSONObject(request("/api/device/manifest", "GET", credentials.token)); return ManifestCodec.parse((envelope.optJSONObject("data") ?: envelope).toString()).also { validateManifest(it, credentials.screenId) } }
    override suspend fun heartbeat(credentials: DeviceCredentials, status: PlayerStatus, manifestVersion: Long, telemetry: HeartbeatTelemetry) { com.ooro.screenplayer.RuntimeDiagnostics.increment(com.ooro.screenplayer.RuntimeDiagnostics.Counter.HEARTBEAT_REQUEST); val location = telemetry.location; request("/api/device/heartbeat", "POST", credentials.token, JSONObject().put("screenId", credentials.screenId).put("deviceId", credentials.deviceId).put("status", status.name).put("screenState", status.name).put("playbackState", telemetry.playbackState).put("manifestVersion", manifestVersion).put("appVersion", BuildConfig.VERSION_NAME).put("androidVersion", android.os.Build.VERSION.RELEASE).put("manufacturer", android.os.Build.MANUFACTURER).put("model", android.os.Build.MODEL).put("currentCampaignId", telemetry.campaignId).put("currentCreativeId", telemetry.creativeId).put("currentAssetId", telemetry.assetId).put("playbackStartedAt", telemetry.playbackStartedAt?.toString()).put("playbackPositionMs", telemetry.playbackPositionMs).put("expectedDurationMs", telemetry.expectedDurationMs).put("latitude", location?.latitude).put("longitude", location?.longitude).put("accuracyMeters", location?.accuracyMeters).put("speedMps", location?.speedMps).put("headingDegrees", location?.headingDegrees).put("locationOccurredAt", location?.occurredAt?.let { Instant.ofEpochMilli(it).toString() }).put("timestamp", Instant.now().toString()).toString()) }
    override suspend fun uploadProof(credentials: DeviceCredentials, events: List<ProofOfPlay>): ProofUploadResult {
        val payload = JSONArray().apply { events.forEach { put(proofEventPayload(it)) } }
        val response = request("/api/device/proof-of-play", "POST", credentials.token, JSONObject().put("events", payload).toString())
        return parseProofUploadResult(response)
    }
    override suspend fun pendingCommands(credentials: DeviceCredentials): List<DeviceCommand> { val root = JSONObject(request("/api/device/commands", "GET", credentials.token)); val values = root.optJSONArray("data") ?: root.optJSONArray("commands") ?: org.json.JSONArray(); return (0 until values.length()).map { val j = values.getJSONObject(it); val expiresAt = j.optString("expiresAt").takeIf { value -> value.isNotBlank() && value != "null" }?.let(Instant::parse); DeviceCommand(j.getString("id"), j.getString("commandType"), j.optJSONObject("payload"), expiresAt) } }
    override suspend fun acknowledgeCommand(credentials: DeviceCredentials, result: CommandResult) { request("/api/device/commands/${result.commandId}/ack", "POST", credentials.token, JSONObject().put("status", result.status).put("receivedAt", result.receivedAt.toString()).put("startedAt", result.startedAt?.toString()).put("completedAt", result.completedAt?.toString()).put("errorCode", result.errorCode).put("errorMessage", result.errorMessage).toString()) }
    override suspend fun unpair(credentials: DeviceCredentials) { request("/api/device/unpair", "POST", credentials.token) }
    private fun PairRequest.toJson() = JSONObject().put("pairingCode", pairingCode).put("deviceId", deviceId).put("manufacturer", manufacturer).put("model", model).put("androidVersion", androidVersion).put("appVersion", BuildConfig.VERSION_NAME).toString()
}

object ManifestCodec {
    fun parse(body: String): DeviceManifest {
        val root = JSONObject(body)
        val items = buildList {
            val values = root.optJSONArray("items") ?: org.json.JSONArray()
            for (index in 0 until values.length()) {
                val item = values.getJSONObject(index)
                val days = buildSet { item.optJSONArray("daysOfWeek")?.let { array -> for (day in 0 until array.length()) add(DayOfWeek.of(array.getInt(day))) } }
                val offerJson = item.optJSONObject("offer") ?: JSONObject()
                val cta = runCatching { CtaType.valueOf(offerJson.optString("ctaType").uppercase()) }.getOrNull()
                val optional = { key: String -> offerJson.optString(key).takeIf { it.isNotBlank() && it != "null" } }
                val offer = OfferMetadata(brandName = optional("brandName"), promotionalText = optional("promotionalText"), offerTitle = optional("offerTitle"), offerSubtitle = optional("offerSubtitle"), offerValue = optional("offerValue"), ctaType = cta, ctaLabel = optional("ctaLabel"), ctaUrl = optional("ctaUrl"), qrUrl = optional("qrUrl"), secondaryCtaLabel = optional("secondaryCtaLabel"), secondaryCtaUrl = optional("secondaryCtaUrl"), contactPhone = optional("contactPhone"), contactUrl = optional("contactUrl"), scanCount = offerJson.optInt("scanCount", -1).takeIf { it >= 0 }, scanCountDisplayEnabled = offerJson.optBoolean("scanCountDisplayEnabled", false), accentColor = optional("accentColor"), authorizedDestinationId = optional("authorizedDestinationId"))
                val fitMode = runCatching { FitMode.valueOf(item.optString("fitMode", "FIT").uppercase()) }.getOrDefault(FitMode.FIT)
                val type = CreativeType.valueOf(item.getString("type").uppercase())
                add(ManifestItem(item.getString("id"), item.getString("campaignId"), item.getString("creativeId"), type, item.getString("url"), item.optString("checksum").takeIf { it.isNotBlank() && it != "null" }, item.optInt("durationSeconds", 10).coerceAtLeast(1), item.optInt("priority", 0), item.optString("startAt").takeIf { it.isNotBlank() && it != "null" }?.let(Instant::parse), item.optString("endAt").takeIf { it.isNotBlank() && it != "null" }?.let(Instant::parse), days, item.optString("startTime").takeIf { it.isNotBlank() && it != "null" }?.let(LocalTime::parse), item.optString("endTime").takeIf { it.isNotBlank() && it != "null" }?.let(LocalTime::parse), item.optString("assetId").takeIf { it.isNotBlank() && it != "null" }, fitMode, offer, item.optInt("playsPerLoop", 1).coerceIn(1, 28), item.optBoolean("exclusive", false), item.optInt("sequence", 0), item.optDouble("intervalSeconds", 0.0), item.optString("scheduleId").takeIf { it.isNotBlank() && it != "null" }))
            }
        }
        val layoutJson = root.optJSONObject("layout")
        val layoutName = layoutJson?.optString("type") ?: root.optString("layout", "FULLSCREEN_AD")
        val layout = runCatching { DisplayLayout.valueOf(layoutName.uppercase()) }.getOrDefault(DisplayLayout.FULLSCREEN_AD)
        val config = LayoutConfig(layoutJson?.optInt("primaryWidthPercent", 67) ?: 67, layoutJson?.optInt("adHeightPercent", 89) ?: 89, layoutJson?.optInt("qrHeightPercent", 32) ?: 32, layoutJson?.optInt("newsScrollSpeed", 42) ?: 42)
        val newsJson = root.optJSONObject("news") ?: JSONObject()
        val announcements = buildList { newsJson.optJSONArray("announcements")?.let { array -> for (index in 0 until array.length()) { val item = array.getJSONObject(index); add(NewsAnnouncement(item.optString("id"), item.optString("text"), item.optInt("priority", 0))) } } }
        val sponsored = root.optJSONObject("sponsoredItem")?.let { sponsor ->
            val sponsoredRoot = JSONObject(root.toString()).put("sponsoredItem", JSONObject.NULL).put("items", org.json.JSONArray().put(sponsor))
            parse(sponsoredRoot.toString()).items.firstOrNull()?.takeIf { it.type == CreativeType.IMAGE }
        }
        val layoutContractVersion = layoutJson?.optInt("contractVersion", 1)?.coerceAtLeast(1) ?: 1
        val layoutVersion = root.optInt("layoutVersion", if (layoutContractVersion >= 3) 3 else 1)
        val sponsorSlot = root.optJSONObject("sponsorSlot")?.let { slot -> runCatching {
            val creativeJson = slot.optJSONObject("creative")
            val reference = creativeJson?.let { SponsorCreativeReference(it.getString("campaignId"), it.getString("creativeId"), it.getString("assetId")) }
            V3SponsorSlotContract(slot.optInt("contractVersion", -1), slot.optString("slotId"), reference)
        }.getOrNull() }
        return DeviceManifest(root.optLong("version"), root.optString("screenId"), root.optString("timezone", BuildConfig.DEFAULT_TIMEZONE), items, root.optString("validUntil").takeIf { it.isNotBlank() && it != "null" }?.let(Instant::parse), layout, config, NewsConfig(newsJson.optInt("scrollSpeed", 42), announcements), layoutContractVersion, sponsored, root.optJSONObject("layoutStudioContract")?.toString(), layoutVersion, sponsorSlot)
    }
    fun encode(manifest: DeviceManifest): String = JSONObject().put("version", manifest.version).put("screenId", manifest.screenId).put("timezone", manifest.timezone).put("layout", JSONObject().put("type", manifest.layout.name).put("contractVersion", manifest.layoutContractVersion).put("primaryWidthPercent", manifest.layoutConfig.primaryWidthPercent).put("adHeightPercent", manifest.layoutConfig.adHeightPercent).put("qrHeightPercent", manifest.layoutConfig.qrHeightPercent).put("newsScrollSpeed", manifest.layoutConfig.newsScrollSpeed)).put("news", JSONObject().put("scrollSpeed", manifest.news.scrollSpeed).put("announcements", org.json.JSONArray(manifest.news.announcements.map { JSONObject().put("id", it.id).put("text", it.text).put("priority", it.priority) }))).put("layoutVersion", manifest.layoutVersion).also { root -> manifest.sponsorSlot?.let { slot -> root.put("sponsorSlot", JSONObject().put("contractVersion", slot.contractVersion).put("slotId", slot.slotId).put("creative", slot.creative?.let { JSONObject().put("campaignId", it.campaignId).put("creativeId", it.creativeId).put("assetId", it.assetId) } ?: JSONObject.NULL)) } }.put("validUntil", manifest.validUntil?.toString()).put("items", org.json.JSONArray(manifest.items.map(::itemJson))).put("sponsoredItem", manifest.sponsoredItem?.let(::itemJson)).put("layoutStudioContract", manifest.layoutStudioContract?.let { runCatching { JSONObject(it) }.getOrNull() }).toString()

    private fun itemJson(item: ManifestItem) = JSONObject().put("id", item.id).put("campaignId", item.campaignId).put("creativeId", item.creativeId).put("assetId", item.assetId).put("type", item.type.name.lowercase()).put("url", item.url).put("checksum", item.checksum).put("durationSeconds", item.durationSeconds).put("priority", item.priority).put("playsPerLoop", item.playsPerLoop).put("exclusive", item.exclusive).put("sequence", item.sequence).put("intervalSeconds", item.intervalSeconds).put("scheduleId", item.scheduleId).put("startAt", item.startAt?.toString()).put("endAt", item.endAt?.toString()).put("daysOfWeek", org.json.JSONArray(item.daysOfWeek.map { it.value })).put("startTime", item.startTime?.toString()).put("endTime", item.endTime?.toString()).put("fitMode", item.fitMode.name).put("offer", JSONObject().put("brandName", item.offer.brandName).put("promotionalText", item.offer.promotionalText).put("offerTitle", item.offer.offerTitle).put("offerSubtitle", item.offer.offerSubtitle).put("offerValue", item.offer.offerValue).put("ctaType", item.offer.ctaType?.name).put("ctaLabel", item.offer.ctaLabel).put("ctaUrl", item.offer.ctaUrl).put("qrUrl", item.offer.qrUrl).put("authorizedDestinationId", item.offer.authorizedDestinationId).put("secondaryCtaLabel", item.offer.secondaryCtaLabel).put("secondaryCtaUrl", item.offer.secondaryCtaUrl).put("contactPhone", item.offer.contactPhone).put("contactUrl", item.offer.contactUrl).put("scanCount", item.offer.scanCount).put("scanCountDisplayEnabled", item.offer.scanCountDisplayEnabled).put("accentColor", item.offer.accentColor))
}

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

class ApiProvider(private val store: DeviceStore) { val api: DeviceApi = if (BuildConfig.USE_MOCK_BACKEND) MockDeviceApi() else HttpDeviceApi(BuildConfig.API_BASE_URL) }
