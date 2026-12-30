package com.ooro.screenplayer

import com.ooro.screenplayer.player.downloadVerifiedAsset
import java.io.File
import java.net.ServerSocket
import kotlin.concurrent.thread
import org.junit.Assert.assertTrue
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class IndependentAssetLimitsTest {
    @get:Rule val folder = TemporaryFolder()
    @Test fun unknownLengthAssetMustNotCrossProofReserve() {
        val server = ServerSocket(0)
        val worker = thread(isDaemon = true) {
            server.accept().use { socket ->
                val reader = socket.getInputStream().bufferedReader()
                while (!reader.readLine().isNullOrEmpty()) Unit
                socket.getOutputStream().write("HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n".toByteArray() + ByteArray(16384))
            }
        }
        try {
            val part = File(folder.root, "a.part")
            val reserve = 1_000_000L
            runCatching { downloadVerifiedAsset("http://127.0.0.1:${server.localPort}/asset", part, File(folder.root, "target"), java.security.MessageDigest.getInstance("SHA-256").digest(ByteArray(16384)).joinToString("") { "%02x".format(it) }, freeBytes = { reserve + 1 - part.length() }, reserveBytes = reserve) }
            assertTrue("every write must preserve the proof reserve", part.length() <= 1)
        } finally { server.close(); worker.join(1000) }
    }

    @Test fun lowSpaceRejectsKnownLengthWithoutCreatingAnUnverifiedAsset() {
        val server = ServerSocket(0)
        val worker = thread(isDaemon = true) {
            server.accept().use { socket ->
                val reader = socket.getInputStream().bufferedReader()
                while (!reader.readLine().isNullOrEmpty()) Unit
                runCatching { socket.getOutputStream().write("HTTP/1.1 200 OK\r\nContent-Length: 16\r\nConnection: close\r\n\r\n".toByteArray() + ByteArray(16)) }
            }
        }
        try {
            val part = File(folder.root, "low.part")
            val target = File(folder.root, "low.target")
            val result = runCatching { downloadVerifiedAsset("http://127.0.0.1:${server.localPort}/asset", part, target, "00", freeBytes = { 1000 }, reserveBytes = 1000) }
            assertTrue(result.isFailure)
            assertFalse(target.exists())
            assertEquals(0L, part.length())
        } finally { server.close(); worker.join(1000) }
    }

    @Test fun deadlineKeepsChecksummedPartialAndNextAttemptResumesToExactBytes() {
        val body = ByteArray(32768) { (it % 211).toByte() }
        val checksum = java.security.MessageDigest.getInstance("SHA-256").digest(body).joinToString("") { "%02x".format(it) }
        val server = ServerSocket(0)
        val ranges = java.util.Collections.synchronizedList(mutableListOf<Long>())
        val worker = thread(isDaemon = true) {
            repeat(2) {
                server.accept().use { socket ->
                    val reader = socket.getInputStream().bufferedReader()
                    var from = 0L
                    var line = reader.readLine()
                    while (!line.isNullOrEmpty()) {
                        if (line.startsWith("Range:", true)) from = line.substringAfter("bytes=").substringBefore("-").toLong()
                        line = reader.readLine()
                    }
                    ranges += from
                    val response = if (from > 0) "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes $from-${body.lastIndex}/${body.size}\r\n" else "HTTP/1.1 200 OK\r\n"
                    runCatching { socket.getOutputStream().write((response + "Content-Length: ${body.size - from}\r\nConnection: close\r\n\r\n").toByteArray() + body.copyOfRange(from.toInt(), body.size)) }
                }
            }
        }
        try {
            val part = File(folder.root, "resume.part")
            val target = File(folder.root, "resume.target")
            val url = "http://127.0.0.1:${server.localPort}/asset"
            assertTrue(runCatching { downloadVerifiedAsset(url, part, target, checksum, freeBytes = { Long.MAX_VALUE }, reserveBytes = 0, maxMillis = -1) }.isFailure)
            val saved = part.length()
            assertTrue(saved > 0 && saved < body.size)
            assertFalse(target.exists())
            downloadVerifiedAsset(url, part, target, checksum, freeBytes = { Long.MAX_VALUE }, reserveBytes = 0)
            assertTrue(body.contentEquals(target.readBytes()))
            assertFalse(part.exists())
            assertEquals(listOf(0L, saved), ranges)
        } finally { server.close(); worker.join(1000) }
    }
}
