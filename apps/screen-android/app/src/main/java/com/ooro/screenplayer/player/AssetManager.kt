package com.ooro.screenplayer.player

import android.content.Context
import com.ooro.screenplayer.model.ManifestItem
import com.ooro.screenplayer.safeCacheName
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.MessageDigest
import java.io.FileOutputStream
import android.util.Log

class AssetManager(private val context: Context) {
    private val root get() = File(context.filesDir, "creative-cache").also { it.mkdirs() }
    suspend fun ensure(item: ManifestItem): File? = withContext(Dispatchers.IO) {
        if (item.url.isBlank()) return@withContext null
        val safeId = item.id.replace(Regex("[^A-Za-z0-9._-]"), "_").take(120)
        val target = File(root, safeId)
        val digestRecord = File(root, digestRecordName(safeId))
        findVerifiedCachedFile(item)?.let { cached ->
            Log.i("OoroScreen", "asset ready source=${if (cached == target) "item-id-cache" else "legacy-content-addressed-cache"} checksumMatch=true")
            return@withContext cached
        }
        val temp = File(root, partialName(safeId, item.checksum))
        // Leftovers of other revisions are cleared after a successful sync, which a full disk prevents.
        if (root.usableSpace < 2 * STORAGE_RESERVE_BYTES) root.listFiles()?.filter { it.name.endsWith(".part") && it != temp }?.forEach { it.delete() }
        runCatching {
            val downloaded = downloadVerifiedAsset(item.url, temp, target, item.checksum)
            val digest = sha256(downloaded)
            writeDigestRecord(digestRecord, digest)
            downloaded
        }.onFailure { error -> Log.e("OoroScreen", "asset download failed assetId=${item.id} tempExists=${temp.exists()} tempBytes=${temp.length()} targetExists=${target.exists()} error=${error.message}", error) }.getOrNull()
    }
    fun cleanup(keepIds: Set<String>, keepChecksums: Set<String> = emptySet()) {
        val safe = keepIds.map { it.replace(Regex("[^A-Za-z0-9._-]"), "_").take(120) }
        val contentAddressed = keepChecksums.mapNotNull(::contentAddressedCacheName)
        val keep = safe.flatMap { listOf(it, digestRecordName(it)) }.toSet() + contentAddressed
        val wantedParts = keepChecksums.map { "${it.take(16).lowercase()}.part" }
        root.listFiles()?.filter { file -> file.isFile && file.name !in keep && wantedParts.none { file.name.endsWith(it) } }
            ?.sortedBy { it.lastModified() }?.forEach { it.delete() }
    }
    fun clear() { root.listFiles()?.forEach { it.deleteRecursively() } }
    suspend fun verifiedItemIds(items: List<ManifestItem>): Set<String> = withContext(Dispatchers.IO) {
        items.asSequence().filter { it.url.isNotBlank() }
            .filter { item -> findVerifiedCachedFile(item) != null }
            .map { it.id }.toSet()
    }
    suspend fun verify(items: List<ManifestItem>): Pair<Int, Int> = withContext(Dispatchers.IO) {
        val required = items.count { it.url.isNotBlank() }
        val valid = verifiedItemIds(items).size
        valid to (required - valid)
    }
    fun cachedVerifiedFile(item: ManifestItem): File? = findVerifiedCachedFile(item)
    fun storageBytes(): Long = root.walkTopDown().filter { it.isFile }.sumOf { it.length() }

    /** Reuse a valid legacy content-addressed file without copying or trusting its filename alone. */
    private fun findVerifiedCachedFile(item: ManifestItem): File? {
        val idName = item.safeCacheName()
        val itemIdFile = File(root, idName)
        if (isVerifiedOrRecordLegacyCache(itemIdFile, item.checksum, File(root, digestRecordName(idName)))) return itemIdFile

        val checksum = item.checksum?.takeIf { it.matches(SHA256_PATTERN) } ?: return null
        val contentFile = File(root, contentAddressedCacheName(checksum) ?: return null)
        return contentFile.takeIf { isVerifiedCachedAsset(it, checksum) }
    }
}

private val SHA256_PATTERN = Regex("[0-9a-fA-F]{64}")
/** Kept free for the proof and command databases. */
private const val STORAGE_RESERVE_BYTES = 64L * 1024 * 1024
private fun contentAddressedCacheName(checksum: String): String? =
    checksum.takeIf { it.matches(SHA256_PATTERN) }?.lowercase()?.let { "sha256-$it" }

private fun digestRecordName(safeId: String) = ".$safeId.sha256"
private fun partialName(safeId: String, checksum: String?) = if (checksum == null) "$safeId.part" else "$safeId.${checksum.take(16).lowercase()}.part"

private fun readDigestRecord(file: File): String? =
    runCatching { file.takeIf(File::isFile)?.readText()?.trim() }.getOrNull()

private fun isVerifiedOrRecordLegacyCache(file: File, expectedChecksum: String?, digestRecord: File): Boolean {
    val record = readDigestRecord(digestRecord)
    if (isVerifiedCachedAsset(file, expectedChecksum, record)) return true
    // Older releases had no local digest record when the API omitted a checksum.
    // Fingerprint a non-empty legacy file once so later reads detect disk corruption.
    if (expectedChecksum == null && record == null && file.isFile && file.length() > 0) {
        val digest = sha256(file)
        runCatching { writeDigestRecord(digestRecord, digest) }.getOrElse { return false }
        return isVerifiedCachedAsset(file, null, digest)
    }
    return false
}

internal fun writeDigestRecord(target: File, digest: String) {
    val temp = File(target.parentFile, "${target.name}.part")
    try {
        FileOutputStream(temp).use { stream ->
            stream.write(digest.toByteArray(Charsets.US_ASCII))
            stream.fd.sync()
        }
        try {
            Files.move(temp.toPath(), target.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
        } catch (_: AtomicMoveNotSupportedException) {
            Files.move(temp.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING)
        }
    } finally { temp.delete() }
}

internal fun sha256(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    file.inputStream().use { input ->
        val buffer = ByteArray(8192)
        var read = input.read(buffer)
        while (read >= 0) {
            if (read > 0) digest.update(buffer, 0, read)
            read = input.read(buffer)
        }
    }
    return digest.digest().joinToString("") { "%02x".format(it) }
}

internal fun isVerifiedCachedAsset(file: File, expectedChecksum: String?, recordedChecksum: String? = null): Boolean {
    if (!file.isFile || file.length() <= 0) return false
    val actual = sha256(file)
    val expected = expectedChecksum ?: recordedChecksum ?: return false
    return actual.equals(expected, ignoreCase = true)
}

/**
 * Fetches [url] into [temp] and moves it to [target] once it is whole and matches its checksum.
 * With a checksum, an interrupted [temp] is kept and the next call asks only for the rest; the final
 * check covers every byte, so content from a changed file cannot survive. Without one, nothing
 * partial is kept.
 */
@Synchronized
internal fun downloadVerifiedAsset(
    url: String, temp: File, target: File, expectedChecksum: String?, maxBytes: Long = Long.MAX_VALUE,
    freeBytes: () -> Long = { temp.parentFile?.usableSpace ?: Long.MAX_VALUE },
    reserveBytes: Long = STORAGE_RESERVE_BYTES,
    maxMillis: Long = 120_000,
): File {
    if (expectedChecksum == null) temp.delete()
    var resumeFrom = if (temp.isFile) temp.length() else 0L
    if (expectedChecksum != null && resumeFrom > 0 && sha256(temp).equals(expectedChecksum, true)) return publish(temp, target)
    val connection = URL(url).openConnection() as HttpURLConnection
    connection.connectTimeout = 10_000
    connection.readTimeout = 30_000
    connection.instanceFollowRedirects = maxBytes == Long.MAX_VALUE
    connection.useCaches = false
    if (resumeFrom > 0) connection.setRequestProperty("Range", "bytes=$resumeFrom-")
    var keepPartial = expectedChecksum != null
    val startedAt = System.nanoTime()
    try {
        val responseCode = connection.responseCode
        val continues = responseCode == HttpURLConnection.HTTP_PARTIAL && connection.getHeaderField("Content-Range")?.startsWith("bytes $resumeFrom-") == true
        // A refused or misplaced range means the partial file is of no use.
        if (responseCode == 416 || (responseCode == HttpURLConnection.HTTP_PARTIAL && !continues)) { keepPartial = false; error("HTTP $responseCode") }
        if (responseCode !in 200..299) error("HTTP $responseCode")
        if (!continues) resumeFrom = 0
        val expectedLength = connection.contentLengthLong
        if (freeBytes() - expectedLength.coerceAtLeast(0) < reserveBytes) error("not enough free storage")
        connection.inputStream.use { input ->
            FileOutputStream(temp, continues).use { output ->
                val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
                var total = resumeFrom
                try {
                    while (true) {
                        val count = input.read(buffer)
                        if (count < 0) break
                        total += count
                        if (total > maxBytes) { keepPartial = false; error("asset exceeds cache limit") }
                        // Check the space required by this whole chunk before writing it;
                        // unknown-length responses cannot reserve their remaining size up front.
                        if (freeBytes() - count < reserveBytes) error("not enough free storage")
                        output.write(buffer, 0, count)
                        // A trickling file must not hold back the next playlist; a resumable one continues later.
                        if (keepPartial && (System.nanoTime() - startedAt) / 1_000_000 > maxMillis) error("download deadline reached")
                    }
                } finally { output.fd.sync() }
            }
        }
        if (expectedLength >= 0 && temp.length() != resumeFrom + expectedLength) error("incomplete asset download")
        if (expectedChecksum != null && !sha256(temp).equals(expectedChecksum, true)) { keepPartial = false; error("checksum mismatch") }
        return publish(temp, target)
    } finally { connection.disconnect(); if (!keepPartial && temp.exists()) temp.delete() }
}

private fun publish(temp: File, target: File): File {
    try {
        Files.move(temp.toPath(), target.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
    } catch (_: AtomicMoveNotSupportedException) {
        Files.move(temp.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING)
    }
    return target
}
