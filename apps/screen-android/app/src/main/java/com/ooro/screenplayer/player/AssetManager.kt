package com.ooro.screenplayer.player

import android.content.Context
import com.ooro.screenplayer.model.ManifestItem
import com.ooro.screenplayer.safeCacheName
import com.ooro.screenplayer.contentCacheName
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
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
import java.util.concurrent.ConcurrentHashMap

class AssetManager(private val context: Context) {
    private val root get() = File(context.filesDir, "creative-cache").also { it.mkdirs() }
    private data class VerifiedFile(val path: String, val size: Long, val modified: Long, val expected: String?)
    private val verifiedFiles = ConcurrentHashMap<String, VerifiedFile>()

    /** Resolves a verified local asset without waiting for a concurrent manifest download. */
    suspend fun cachedVerifiedFile(item: ManifestItem): File? = withContext(Dispatchers.IO) { verifiedCachedFile(item) }

    private fun verifiedCachedFile(item: ManifestItem): File? {
        if (item.url.isBlank()) return null
        val expected = item.checksum?.takeIf { it.matches(Regex("[0-9a-fA-F]{64}")) }
        if (item.checksum != null && expected == null) return null
        val names = listOfNotNull(item.contentCacheName(), item.safeCacheName()).distinct()
        for (name in names) {
            val file = File(root, name)
            val key = file.absolutePath
            val memo = verifiedFiles[key]
            if (memo != null && memo.path == key && memo.size == file.length() && memo.modified == file.lastModified() && memo.expected.equals(expected, true) && file.isFile && file.length() > 0L) return file
            if (isVerifiedOrRecordLegacyCache(file, expected, File(root, digestRecordName(name)))) {
                verifiedFiles[key] = VerifiedFile(key, file.length(), file.lastModified(), expected)
                return file
            }
        }
        return null
    }

    suspend fun ensure(item: ManifestItem): File? = ensureMutex.withLock { withContext(Dispatchers.IO) {
        if (item.url.isBlank()) return@withContext null
        val safeId = item.id.replace(Regex("[^A-Za-z0-9._-]"), "_").take(120)
        val expected = item.checksum?.takeIf { it.matches(Regex("[0-9a-fA-F]{64}")) }
        if (item.checksum != null && expected == null) return@withContext null
        val contentName = item.contentCacheName()
        val targetName = contentName ?: safeId
        val target = File(root, targetName)
        val digestRecord = File(root, digestRecordName(targetName))
        if (verifiedCachedFile(item) != null) {
            Log.i("OoroScreen", "asset ready assetId=${item.id} source=cache checksumMatch=true")
            return@withContext verifiedCachedFile(item)
        }
        val temp = File(root, "$safeId.part")
        val remainingBudget = (MAX_CACHE_BYTES - storageBytes()).coerceAtLeast(0)
        runCatching {
            val downloaded = downloadVerifiedAsset(item.url, temp, target, expected, remainingBudget)
            val digest = sha256(downloaded)
            writeDigestRecord(digestRecord, digest)
            verifiedFiles[target.absolutePath] = VerifiedFile(target.absolutePath, target.length(), target.lastModified(), expected)
            downloaded
        }.onFailure { error -> Log.e("OoroScreen", "asset download failed assetId=${item.id} tempExists=${temp.exists()} tempBytes=${temp.length()} targetExists=${target.exists()} error=${error.message}", error) }.getOrNull()
    } }
    fun cleanup(keepIds: Set<String>) {
        val safe = keepIds.map { it.replace(Regex("[^A-Za-z0-9._-]"), "_").take(120) }
        val keep = safe.flatMap { listOf(it, digestRecordName(it)) }.toSet()
        root.listFiles()?.filter { it.isFile && it.name !in keep && !it.name.endsWith(".part") }
            ?.sortedBy { it.lastModified() }?.forEach { it.delete() }
    }
    fun cleanup(keepItems: Collection<ManifestItem>): Boolean {
        val keep = keepItems.flatMap { item ->
            val id = item.safeCacheName()
            listOfNotNull(id, digestRecordName(id), item.contentCacheName()?.let { it }, item.contentCacheName()?.let(::digestRecordName))
        }.toSet()
        root.listFiles()?.filter { it.isFile && it.name !in keep }?.sortedBy { it.lastModified() }?.forEach { it.delete() }
        return storageBytes() <= MAX_CACHE_BYTES
    }
    fun clear() { root.listFiles()?.forEach { it.deleteRecursively() } }
    suspend fun verifiedItemIds(items: List<ManifestItem>): Set<String> = withContext(Dispatchers.IO) {
        items.filter { verifiedCachedFile(it) != null }.map { it.id }.toSet()
    }
    suspend fun verify(items: List<ManifestItem>): Pair<Int, Int> = withContext(Dispatchers.IO) {
        val required = items.count { it.url.isNotBlank() }
        val valid = verifiedItemIds(items).size
        valid to (required - valid)
    }
    fun storageBytes(): Long = root.walkTopDown().filter { it.isFile }.sumOf { it.length() }
    companion object {
        private val ensureMutex = Mutex()
        const val MAX_CACHE_BYTES = 2L * 1024 * 1024 * 1024
    }
}

private fun digestRecordName(safeId: String) = ".$safeId.sha256"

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

@Synchronized
internal fun downloadVerifiedAsset(url: String, temp: File, target: File, expectedChecksum: String?, maxBytes: Long = AssetManager.MAX_CACHE_BYTES): File {
    temp.delete()
    require(maxBytes > 0) { "creative cache limit reached" }
    val connection = URL(url).openConnection() as HttpURLConnection
    connection.connectTimeout = 10_000
    connection.readTimeout = 30_000
    connection.instanceFollowRedirects = true
    connection.useCaches = false
    try {
        val responseCode = connection.responseCode
        if (responseCode !in 200..299) error("HTTP $responseCode")
        val expectedLength = connection.contentLengthLong
        connection.inputStream.use { input ->
            temp.outputStream().use { output ->
                input.copyTo(output)
                output.fd.sync()
            }
        }
        if (expectedLength > maxBytes) error("asset exceeds remaining cache limit")
        if (expectedLength >= 0 && temp.length() != expectedLength) error("incomplete asset download")
        if (temp.length() > maxBytes) error("asset exceeds remaining cache limit")
        if (expectedChecksum != null && !sha256(temp).equals(expectedChecksum, true)) error("checksum mismatch")
        try {
            Files.move(temp.toPath(), target.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
        } catch (_: AtomicMoveNotSupportedException) {
            Files.move(temp.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING)
        }
        return target
    } finally { connection.disconnect(); if (temp.exists()) temp.delete() }
}
