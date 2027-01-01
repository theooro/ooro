package com.ooro.screenplayer.sync

import android.content.ComponentName
import android.content.Intent
import android.content.IntentFilter
import com.ooro.screenplayer.MainActivity
import com.ooro.screenplayer.api.CommandResult
import com.ooro.screenplayer.api.DeviceApi
import com.ooro.screenplayer.api.DeviceApiException
import com.ooro.screenplayer.api.DeviceCommand
import com.ooro.screenplayer.api.DeviceFailureKind
import com.ooro.screenplayer.api.HttpDeviceApi
import com.ooro.screenplayer.data.CredentialCipherPort
import com.ooro.screenplayer.data.DeviceStore
import com.ooro.screenplayer.model.DeviceCredentials
import java.lang.reflect.Proxy
import java.time.Instant
import java.util.UUID
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf

@RunWith(RobolectricTestRunner::class)
class CommandLifecycleTest {
    private val context = RuntimeEnvironment.getApplication()
    private val store = DeviceStore(context, "command_lifecycle", object : CredentialCipherPort {
        override fun encrypt(value: String) = value
        override fun decrypt(value: String) = value
    }).apply { save(DeviceCredentials("device-1", "screen-1", "workspace-1", "token", "Bench")) }

    init {
        // Unit tests run without the merged manifest, so the launcher entry has to be declared here.
        val launcher = ComponentName(context, MainActivity::class.java)
        val filter = IntentFilter(Intent.ACTION_MAIN).apply { addCategory(Intent.CATEGORY_LAUNCHER) }
        shadowOf(context.packageManager).apply { addActivityIfNotPresent(launcher); addIntentFilterForActivity(launcher, filter) }
    }

    private class Api(private vararg val commands: DeviceCommand, private val closed: Boolean = false) : DeviceApi by unused() {
        val results = mutableListOf<CommandResult>()
        val events = java.util.Collections.synchronizedList(mutableListOf<String>())
        override suspend fun pendingCommands(credentials: DeviceCredentials) = commands.toList()
        override suspend fun reportCommandProgress(credentials: DeviceCredentials, commandId: String, status: String) {
            events += "$commandId $status"
            if (closed) throw DeviceApiException(DeviceFailureKind.NETWORK_UNAVAILABLE, 409, "commands", code = "COMMAND_CLOSED")
        }
        override suspend fun acknowledgeCommand(credentials: DeviceCredentials, result: CommandResult) { results += result }
    }
    private fun command(type: String) = DeviceCommand(UUID.randomUUID().toString(), type, null, Instant.now().plusSeconds(600))

    /** The player is singleTask: without CLEAR_TASK the running instance is only brought forward. */
    @Test fun restartReplacesTheRunningPlayerAndClaimsNothingYet() = runBlocking {
        val api = Api(command("RESTART_PLAYER"))
        CommandProcessor(context, api, store).poll()
        val launched = checkNotNull(shadowOf(context).nextStartedActivity) { "the player was not launched" }
        assertTrue(launched.flags and Intent.FLAG_ACTIVITY_CLEAR_TASK != 0)
        assertTrue(api.results.isEmpty())
    }

    @Test fun healthCheckFailsWhenNoHealthReportReachedTheServer() = runBlocking {
        val api = Api(command("HEALTH_CHECK"))
        CommandProcessor(context, api, store) { throw java.io.IOException("offline") }.poll()
        assertEquals(listOf("FAILED"), api.results.map { it.status })
    }

    @Test fun healthCheckSucceedsOnlyAfterTheReportWasAccepted() = runBlocking {
        val check = command("HEALTH_CHECK")
        val api = Api(check)
        CommandProcessor(context, api, store) { api.events += "health sent" }.poll()
        assertEquals(listOf("${check.id} PROCESSING", "health sent"), api.events)
        assertEquals(listOf("SUCCEEDED"), api.results.map { it.status })
    }

    @Test fun restartSucceedsOnlyFromAnInstanceTheCommandCreated() = runBlocking {
        for ((restarted, status) in listOf(false to "FAILED", true to "SUCCEEDED")) {
            val restart = command("RESTART_PLAYER")
            val api = Api(restart)
            val processor = CommandProcessor(context, api, store)
            processor.poll()
            processor.confirmRestartResumed(restart.id, restarted)
            assertEquals(listOf(status), api.results.map { it.status })
        }
    }

    @Test fun aCommandClosedOnTheServerIsNotCarriedOut() = runBlocking {
        val api = Api(command("RESTART_PLAYER"), closed = true)
        val processor = CommandProcessor(context, api, store)
        processor.poll(); processor.poll()
        assertNull(shadowOf(context).nextStartedActivity)
        assertEquals("asked once, never run", 1, api.events.size)
    }

    @Test fun commandsWaitingBehindAnotherAreReportedReceived() = runBlocking {
        val first = command("HEALTH_CHECK"); val second = command("HEALTH_CHECK")
        val api = Api(first, second)
        CommandProcessor(context, api, store) { kotlinx.coroutines.yield(); kotlinx.coroutines.yield() }.poll()
        assertTrue(api.events.containsAll(listOf("${first.id} PROCESSING", "${second.id} RECEIVED", "${second.id} PROCESSING")))
        assertEquals(listOf("SUCCEEDED", "SUCCEEDED"), api.results.map { it.status })
    }

    /** Anything started now would be cut off with the old player and reported as interrupted. */
    @Test fun commandsBehindARestartWaitForTheNewPlayer() = runBlocking {
        val restart = command("RESTART_PLAYER"); val check = command("HEALTH_CHECK")
        val api = Api(restart, check)
        CommandProcessor(context, api, store) { api.events += "health sent" }.poll()
        assertTrue(api.results.isEmpty())
        val next = CommandProcessor(context, api, store) { api.events += "health sent" }
        next.confirmRestartResumed(restart.id, restarted = true)
        next.poll()
        assertEquals(1, api.events.count { it == "health sent" })
        assertEquals("SUCCEEDED", api.results.last { it.commandId == check.id }.status)
    }

    @Test fun progressIsSentToTheAcknowledgementEndpointWithOnlyItsStatus() {
        val received = java.util.concurrent.LinkedBlockingQueue<String>()
        java.net.ServerSocket(0, 1, java.net.InetAddress.getByName("127.0.0.1")).use { server ->
            kotlin.concurrent.thread(isDaemon = true) {
                server.accept().use { socket ->
                    val reader = socket.getInputStream().bufferedReader()
                    val head = generateSequence { reader.readLine() }.takeWhile { it.isNotEmpty() }.toList()
                    val body = CharArray(head.first { it.startsWith("Content-Length:", true) }.substringAfter(':').trim().toInt())
                    var read = 0
                    while (read < body.size) read += reader.read(body, read, body.size - read)
                    received += head.first(); received += String(body)
                    socket.getOutputStream().write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}".toByteArray())
                }
            }
            runBlocking { HttpDeviceApi("http://127.0.0.1:${server.localPort}").reportCommandProgress(store.credentials()!!, "abc", "PROCESSING") }
        }
        assertEquals("POST /api/device/commands/abc/ack HTTP/1.1", received.poll())
        assertEquals("""{"status":"PROCESSING"}""", received.poll())
    }

    @Test fun aReceivedCommandKeepsItsPayloadAcrossARestart() {
        val id = UUID.randomUUID().toString()
        CommandReceiptStore(context).put(CommandReceipt(id, "WINDOW_SCHEDULE", "device-1", CommandReceiptPhase.RECEIVED, null, payload = """{"day":70}"""))
        assertEquals("""{"day":70}""", CommandReceiptStore(context).get(id)?.payload)
    }

    private companion object {
        fun unused(): DeviceApi = Proxy.newProxyInstance(DeviceApi::class.java.classLoader, arrayOf(DeviceApi::class.java)) { _, method, _ -> error("unexpected ${method.name}") } as DeviceApi
    }
}
