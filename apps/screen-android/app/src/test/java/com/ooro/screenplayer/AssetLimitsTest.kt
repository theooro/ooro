package com.ooro.screenplayer

import com.ooro.screenplayer.player.downloadVerifiedAsset
import java.io.File
import java.net.ServerSocket
import java.security.MessageDigest
import kotlin.concurrent.thread
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Downloads must not fill the disk that proofs of play need, or hold up the next playlist for ever. */
class AssetLimitsTest {
    @get:Rule val folder = TemporaryFolder()
    private val body = ByteArray(100_000) { (it % 251).toByte() }
    private val checksum = MessageDigest.getInstance("SHA-256").digest(body).joinToString("") { "%02x".format(it) }
    private val server = ServerSocket(0).also { server ->
        thread(isDaemon = true) {
            while (!server.isClosed) runCatching {
                server.accept().use { socket ->
                    val reader = socket.getInputStream().bufferedReader()
                    val range = generateSequence { reader.readLine() }.takeWhile { it.isNotEmpty() }.toList()
                        .firstOrNull { it.startsWith("Range:", true) }?.substringAfter("bytes=")?.removeSuffix("-")?.trim()?.toInt() ?: 0
                    val status = if (range > 0) "206 Partial Content\r\nContent-Range: bytes $range-${body.size - 1}/${body.size}" else "200 OK"
                    val out = socket.getOutputStream()
                    out.write("HTTP/1.1 $status\r\nContent-Length: ${body.size - range}\r\nConnection: close\r\n\r\n".toByteArray())
                    out.write(body, range, body.size - range); out.flush()
                }
            }
        }
    }
    @After fun stop() = server.close()
    private val url get() = "http://127.0.0.1:${server.localPort}/a"

    @Test fun nothingIsWrittenWhenItWouldEatTheReserve() {
        val part = File(folder.root, "a.part"); val target = File(folder.root, "a")
        assertTrue(runCatching { downloadVerifiedAsset(url, part, target, checksum, freeBytes = { 1_000_000 }, reserveBytes = 950_000) }.isFailure)
        assertFalse(part.exists()); assertFalse(target.exists())
    }

    @Test fun aSlowAttemptGivesUpAndTheNextOneContinues() {
        val part = File(folder.root, "a.part"); val target = File(folder.root, "a")
        assertTrue(runCatching { downloadVerifiedAsset(url, part, target, checksum, maxMillis = -1) }.isFailure)
        assertTrue("what arrived is kept", part.length() in 1 until body.size)
        assertTrue(runCatching { downloadVerifiedAsset(url, part, target, checksum) }.isSuccess)
        assertArrayEquals(body, target.readBytes())
    }
}
