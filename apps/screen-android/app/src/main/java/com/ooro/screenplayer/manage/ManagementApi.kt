package com.ooro.screenplayer.manage

import android.os.Build
import com.ooro.screenplayer.BuildConfig
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.RandomAccessFile
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

class ManagementApi {
    private val base = BuildConfig.API_BASE_URL.trimEnd('/')
    fun enroll(code: String, capabilities: JSONObject): ManagementCredentials {
        val response = request("/api/deviceos/enroll", "POST", null, JSONObject().put("pairingCode", code).put("agentVersionName", BuildConfig.VERSION_NAME).put("agentVersionCode", BuildConfig.VERSION_CODE).put("androidVersion", Build.VERSION.RELEASE).put("manufacturer", Build.MANUFACTURER).put("model", Build.MODEL).put("capabilities", capabilities))
        val data = response.getJSONObject("data")
        return ManagementCredentials(data.getString("managedDeviceId"), data.getString("displayId"), data.getString("credentialId"), data.getString("deviceToken"))
    }
    fun rotateCredential(credentials: ManagementCredentials): ManagementCredentials {
        val data = request("/api/deviceos/rotate-credential", "POST", credentials.token, JSONObject().put("requestId", java.util.UUID.randomUUID().toString())).getJSONObject("data")
        return ManagementCredentials(data.getString("managedDeviceId"), data.getString("displayId"), data.getString("credentialId"), data.getString("deviceToken"))
    }
    fun state(credentials: ManagementCredentials): List<DeploymentTarget> {
        val data = request("/api/deviceos/state", "GET", credentials.token, null).getJSONObject("data")
        val targets = data.optJSONArray("targets") ?: JSONArray()
        return (0 until targets.length()).map { index ->
            val item = targets.getJSONObject(index); val campaign = item.getJSONObject("campaign"); val releaseJson = campaign.getJSONObject("release")
            DeploymentTarget(item.getString("id"), item.getString("state"), campaign.optString("state", "ACTIVE"), item.optInt("attemptCount", 0) + 1, item.optString("nextAttemptAt").takeIf { it.isNotBlank() }, campaign.textOrNull("maintenanceWindowStart"), campaign.textOrNull("maintenanceWindowEnd"), Release(releaseJson.getString("id"), releaseJson.getString("packageName"), releaseJson.getString("versionCode").toLong(), releaseJson.getString("versionName"), releaseJson.getInt("minSdk"), releaseJson.getInt("targetSdk"), releaseJson.getString("sha256"), releaseJson.getString("certificateSha256"), releaseJson.getString("sizeBytes").toLong()))
        }
    }
    fun heartbeat(credentials: ManagementCredentials, inventory: JSONArray, capabilities: JSONObject) { request("/api/deviceos/heartbeat", "POST", credentials.token, JSONObject().put("requestId", java.util.UUID.randomUUID().toString()).put("agentVersionName", BuildConfig.VERSION_NAME).put("agentVersionCode", BuildConfig.VERSION_CODE).put("androidVersion", Build.VERSION.RELEASE).put("manufacturer", Build.MANUFACTURER).put("model", Build.MODEL).put("capabilities", capabilities).put("inventory", inventory)) }
    fun commands(credentials: ManagementCredentials): List<DeviceOsCommand> {
        val commands = request("/api/deviceos/commands", "GET", credentials.token, null).optJSONArray("data") ?: JSONArray()
        return (0 until commands.length()).map { index ->
            parseDeviceOsCommand(commands.getJSONObject(index))
        }
    }
    fun acknowledgeCommand(credentials: ManagementCredentials, commandId: String, status: String, errorCode: String? = null, errorMessage: String? = null, metadata: JSONObject? = null) {
        val body = JSONObject().put("status", status)
        if (errorCode != null) body.put("errorCode", errorCode)
        if (errorMessage != null) body.put("errorMessage", errorMessage)
        if (metadata != null) body.put("metadata", metadata)
        request("/api/deviceos/commands/$commandId/ack", "POST", credentials.token, body)
    }
    fun startCommand(credentials: ManagementCredentials, commandId: String): String? =
        request("/api/deviceos/commands/$commandId/ack", "POST", credentials.token, JSONObject().put("status", "PROCESSING")).optJSONObject("data")?.optString("status")
    fun report(credentials: ManagementCredentials, targetId: String, state: String, idempotencyKey: String, fields: JSONObject = JSONObject()) { request("/api/deviceos/targets/$targetId/events", "POST", credentials.token, fields.put("state", state).put("idempotencyKey", idempotencyKey)) }
    fun download(credentials: ManagementCredentials, releaseId: String, destination: File, expectedBytes: Long): Long = transport { fetch(credentials, releaseId, destination, expectedBytes) }
    private fun fetch(credentials: ManagementCredentials, releaseId: String, destination: File, expectedBytes: Long): Long {
        require(releaseId.matches(Regex("^[0-9a-fA-F-]{36}$"))) { "RELEASE_ID_INVALID" }
        var existing = if (destination.exists()) destination.length() else 0L
        if (existing > expectedBytes) { destination.delete(); existing = 0L }
        if (existing == expectedBytes) return existing
        val downloadUrl = request("/api/deviceos/releases/$releaseId/download-url", "GET", credentials.token, null).getJSONObject("data").getString("url")
        val connection = openAbsolute(downloadUrl, existing)

        val status = connection.responseCode
        if (status !in 200..299 && status != 206) error("DOWNLOAD_HTTP_$status")
        if (existing > 0 && status == 200) { destination.delete(); existing = 0L }
        if (status == 206 && !resumeRangeStartsAt(connection.getHeaderField("Content-Range"), existing)) error("DOWNLOAD_RANGE_MISMATCH")
        val mode = if (existing > 0) "rw" else "rw"
        RandomAccessFile(destination, mode).use { file -> file.seek(existing); connection.inputStream.use { input -> val buffer = ByteArray(64 * 1024); var total = existing; while (true) { val read = input.read(buffer); if (read < 0) break; file.write(buffer, 0, read); total += read }; if (total != expectedBytes) error("DOWNLOAD_SIZE_MISMATCH"); return total } }
    }
    private fun request(path: String, method: String, token: String?, body: JSONObject?): JSONObject = transport { exchange(path, method, token, body) }
    private fun exchange(path: String, method: String, token: String?, body: JSONObject?): JSONObject { val connection = open(path, method, token); if (body != null) { connection.doOutput = true; connection.outputStream.use { it.write(body.toString().toByteArray()) } }; val status = connection.responseCode; val text = (if (status in 200..299) connection.inputStream else connection.errorStream).bufferedReader().use { it.readText() }; if (status !in 200..299) error("API_$status:${runCatching { JSONObject(text).optJSONObject("error")?.optString("code") }.getOrNull()}"); return JSONObject(text) }
    private fun open(path: String, method: String, token: String?): HttpURLConnection = (URL(base + path).openConnection() as HttpURLConnection).apply { requestMethod = method; connectTimeout = 15_000; readTimeout = 30_000; setRequestProperty("Accept", "application/json"); if (bodyMethod(method)) setRequestProperty("Content-Type", "application/json"); if (token != null) setRequestProperty("Authorization", "Bearer $token") }
    private fun openAbsolute(url: String, rangeStart: Long): HttpURLConnection {
        var current = secureReleaseDownloadUrl(url)
        repeat(6) {
            val connection = (current.openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                requestMethod = "GET"
                connectTimeout = 15_000
                readTimeout = 60_000
                setRequestProperty("Accept", "application/vnd.android.package-archive")
                if (rangeStart > 0) setRequestProperty("Range", "bytes=$rangeStart-")
            }
            val status = connection.responseCode
            if (status in setOf(301, 302, 303, 307, 308)) {
                val location = connection.getHeaderField("Location") ?: run { connection.disconnect(); error("DOWNLOAD_REDIRECT_INVALID") }
                val redirected = URL(current, location)
                connection.disconnect()
                current = secureReleaseDownloadUrl(redirected.toString())
            } else return connection
        }
        error("DOWNLOAD_REDIRECT_LIMIT")
    }

    private fun bodyMethod(method: String) = method == "POST" || method == "PUT"
}

internal fun isSecureReleaseDownloadUrl(value: String): Boolean = runCatching {
    val uri = java.net.URI(value)
    uri.scheme.equals("https", ignoreCase = true) && !uri.host.isNullOrBlank() && uri.userInfo == null && uri.fragment == null
}.getOrDefault(false)

private fun secureReleaseDownloadUrl(value: String): URL {
    if (!isSecureReleaseDownloadUrl(value)) error("RELEASE_URL_HTTPS_REQUIRED")
    return URL(value)
}

/** Parses the fields returned by GET /api/deviceos/commands and rejects unsafe records. */
internal fun parseDeviceOsCommand(item: JSONObject): DeviceOsCommand {
    fun requiredString(key: String): String = item.opt(key).let { value ->
        (value as? String)?.takeIf { it.isNotBlank() } ?: error("DEVICEOS_COMMAND_${key.uppercase()}_INVALID")
    }

    val id = requiredString("id")
    require(runCatching { java.util.UUID.fromString(id) }.isSuccess) { "DEVICEOS_COMMAND_ID_INVALID" }
    val commandType = requiredString("commandType")
    require(commandType in setOf("RESTART_APP", "UNINSTALL_APP")) { "DEVICEOS_COMMAND_TYPE_INVALID" }
    val packageName = requiredString("packageName")
    require(packageName.matches(Regex("^[a-zA-Z][a-zA-Z0-9_]*(?:\\.[a-zA-Z0-9_]+)+$"))) { "DEVICEOS_COMMAND_PACKAGE_INVALID" }
    val payload = when (val value = item.opt("payload")) {
        null, JSONObject.NULL -> null
        is JSONObject -> value
        else -> error("DEVICEOS_COMMAND_PAYLOAD_INVALID")
    }
    val expiresAt = when (val value = item.opt("expiresAt")) {
        null, JSONObject.NULL -> null
        is String -> value.also { require(runCatching { java.time.Instant.parse(it) }.isSuccess) { "DEVICEOS_COMMAND_EXPIRY_INVALID" } }
        else -> error("DEVICEOS_COMMAND_EXPIRY_INVALID")
    }
    return DeviceOsCommand(id, commandType, packageName, payload, expiresAt)
}


fun resumeRangeStartsAt(contentRange: String?, expectedStart: Long): Boolean {
    val match = contentRange?.trim()?.let { Regex("bytes (\\d+)-\\d+/(?:\\d+|\\*)").matchEntire(it) } ?: return false
    val start = match.groupValues.drop(1).firstOrNull { it.isNotEmpty() }?.toLongOrNull() ?: return false
    return start == expectedStart
}

fun requireValidHttpsDownloadUrl(value: String) {
    val uri = runCatching { java.net.URI(value) }.getOrElse { error("DOWNLOAD_URL_INVALID") }
    if (!uri.scheme.equals("https", ignoreCase = true) || uri.host.isNullOrBlank() || uri.rawUserInfo != null || uri.rawFragment != null) {
        error("DOWNLOAD_URL_NOT_APPROVED_HTTPS")
    }
}

fun sha256(file: File): String { val digest = MessageDigest.getInstance("SHA-256"); file.inputStream().use { input -> val buffer = ByteArray(64 * 1024); while (true) { val read = input.read(buffer); if (read < 0) break; digest.update(buffer, 0, read) } }; return digest.digest().joinToString("") { "%02x".format(it) } }

fun validateDownloadedArtifact(file: File, expectedBytes: Long, expectedSha256: String) {
    if (!file.exists() || file.length() != expectedBytes) error("APK_SIZE_MISMATCH")
    if (!expectedSha256.matches(Regex("^[0-9a-fA-F]{64}$"))) error("RELEASE_SHA256_INVALID")
    if (!sha256(file).equals(expectedSha256, ignoreCase = true)) error("APK_SHA256_MISMATCH")
}

/** The server or the network could not be reached. Says nothing about the release being installed. */
class TransportException(cause: java.io.IOException) : java.io.IOException(cause.message, cause)
private inline fun <T> transport(call: () -> T): T = try { call() } catch (failure: java.io.IOException) { throw TransportException(failure) }

/** Android's optString turns a JSON null into the text "null". */
private fun JSONObject.textOrNull(key: String): String? = if (isNull(key)) null else optString(key).takeIf { it.isNotBlank() }
