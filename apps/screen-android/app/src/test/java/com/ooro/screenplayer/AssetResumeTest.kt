package com.ooro.screenplayer

import com.ooro.screenplayer.player.downloadVerifiedAsset
import java.io.File
import java.net.ServerSocket
import java.security.MessageDigest
import kotlin.concurrent.thread
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** A dropped connection on a metered screen SIM must not cost the whole file again. */
class AssetResumeTest {
    @get:Rule val folder = TemporaryFolder()

    private val body = ByteArray(100_000) { (it % 251).toByte() }
    private val checksum = MessageDigest.getInstance("SHA-256").digest(body).joinToString("") { "%02x".format(it) }
    private val ranges = mutableListOf<String?>()
    private var cutAfter: Int? = null
    private var honoursRange = true
    private val server = ServerSocket(0)

    init {
        thread(isDaemon = true) {
            while (!server.isClosed) runCatching {
                server.accept().use { socket ->
                    val reader = socket.getInputStream().bufferedReader()
                    val headers = generateSequence { reader.readLine() }.takeWhile { it.isNotEmpty() }.toList()
                    val range = headers.firstOrNull { it.startsWith("Range:", true) }?.substringAfter(':')?.trim()
                    ranges += range
                    val from = if (honoursRange) range?.removePrefix("bytes=")?.removeSuffix("-")?.toInt() ?: 0 else 0
                    val status = if (from > 0) "206 Partial Content\r\nContent-Range: bytes $from-${body.size - 1}/${body.size}" else "200 OK"
                    val out = socket.getOutputStream()
                    out.write("HTTP/1.1 $status\r\nContent-Length: ${body.size - from}\r\nConnection: close\r\n\r\n".toByteArray())
                    out.write(body, from, cutAfter?.coerceAtMost(body.size - from) ?: (body.size - from))
                    out.flush()
                }
            }
        }
    }

    @After fun stop() = server.close()

    private val url get() = "http://127.0.0.1:${server.localPort}/a"
    private fun download(part: File, target: File, expected: String? = checksum) = runCatching { downloadVerifiedAsset(url, part, target, expected) }

    @Test fun aCutDownloadContinuesWhereItStopped() {
        val part = File(folder.root, "a.part"); val target = File(folder.root, "a")
        cutAfter = 40_000
        assertTrue(download(part, target).isFailure)
        assertFalse(target.exists())
        assertEquals(40_000L, part.length())

        cutAfter = null
        assertTrue(download(part, target).isSuccess)
        assertEquals(listOf(null, "bytes=40000-"), ranges)
        assertArrayEquals(body, target.readBytes())
        assertFalse(part.exists())
    }

    @Test fun aServerThatIgnoresTheRangeStillGivesAWholeFile() {
        val part = File(folder.root, "a.part").apply { writeBytes(body.copyOf(10)) }; val target = File(folder.root, "a")
        honoursRange = false
        assertTrue(download(part, target).isSuccess)
        assertArrayEquals(body, target.readBytes())
    }

    @Test fun badPartialBytesAreThrownAwayAndTheNextAttemptStartsOver() {
        val part = File(folder.root, "a.part").apply { writeBytes(ByteArray(10) { 7 }) }; val target = File(folder.root, "a")
        assertTrue(download(part, target).isFailure)
        assertFalse(part.exists()); assertFalse(target.exists())
        assertTrue(download(part, target).isSuccess)
    }

    @Test fun withoutAChecksumNothingPartialIsTrusted() {
        val part = File(folder.root, "a.part"); val target = File(folder.root, "a")
        cutAfter = 40_000
        assertTrue(download(part, target, expected = null).isFailure)
        assertFalse(part.exists())
    }

    @Test fun aFileThatFinishedDownloadingBeforeARestartIsNotFetchedAgain() {
        val part = File(folder.root, "a.part").apply { writeBytes(body) }; val target = File(folder.root, "a")
        assertTrue(download(part, target).isSuccess)
        assertEquals(emptyList<String?>(), ranges)
    }
}
