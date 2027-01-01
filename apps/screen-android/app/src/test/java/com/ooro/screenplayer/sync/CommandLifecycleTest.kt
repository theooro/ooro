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
import com.ooro.screenplayer.PlaybackControl
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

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

    private class Api(private vararg val commands: DeviceCommand, private val closed: Boolean = false, var answer: () -> String? = { "PROCESSING" }) : DeviceApi by unused() {
        val results = mutableListOf<CommandResult>()
        val events = java.util.Collections.synchronizedList(mutableListOf<String>())
        override suspend fun pendingCommands(credentials: DeviceCredentials) = commands.toList()
        override suspend fun reportCommandProgress(credentials: DeviceCredentials, commandId: String, status: String): String? {
            events += "$commandId $status"
            if (closed) throw refused(409, "COMMAND_CLOSED")
            return if (status == "PROCESSING") answer() else status
        }
        override suspend fun acknowledgeCommand(credentials: DeviceCredentials, result: CommandResult) { results += result }
    }
    private fun command(type: String, payload: JSONObject? = null) = DeviceCommand(UUID.randomUUID().toString(), type, payload, Instant.now().plusSeconds(600))
    private class Device(var boots: Int? = 7, var owner: Boolean = true, var updates: Int? = null) : DeviceControl {
        var reboots = 0
        override fun canReboot() = owner
        override fun bootCount() = boots
        override fun reboot() { reboots++ }
        override fun canCheckUpdates() = updates != null
        override suspend fun updatesAvailable() = updates
    }
    private fun run(command: DeviceCommand, device: Device = Device()): CommandResult? = runBlocking {
        Api(command).also { CommandProcessor(context, it, store, device).poll() }.results.lastOrNull()
    }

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

    @Test fun aCommandThatExpiresWhileThePermissionIsOnItsWayIsNotCarriedOut() = runBlocking {
        val late = command("HEALTH_CHECK").copy(expiresAt = Instant.now().plusMillis(300))
        val api = Api(late, answer = { Thread.sleep(400); "PROCESSING" })
        var ran = 0
        CommandProcessor(context, api, store) { ran++ }.poll()
        assertEquals(0, ran)
        assertEquals(listOf("FAILED" to "COMMAND_EXPIRED"), api.results.map { it.status to it.errorCode })
    }

    /** Nothing may run on an old answer: the command waits and runs once when the server confirms it. */
    @Test fun aCommandTheServerDidNotAuthorizeWaits() = runBlocking {
        val unanswered: List<() -> String?> = listOf({ throw refused(null, null) }, { throw refused(503, null) }, { throw refused(401, "DEVICE_UNAUTHORIZED") }, { null }, { "QUEUED" })
        for (type in listOf("RESTART_PLAYER", "HEALTH_CHECK", "UNPAIR")) for (answer in unanswered) {
            val waiting = command(type)
            val api = Api(waiting, answer = answer)
            var ran = 0
            CommandProcessor(context, api, store) { ran++ }.poll()
            assertNull(type, shadowOf(context).nextStartedActivity)
            assertEquals(type, 0, ran)
            assertTrue("$type claims nothing", api.results.isEmpty())
            // Commands still waiting from the rounds before are asked about too.
            assertEquals("asked once in a poll", 1, api.events.count { it == "${waiting.id} PROCESSING" })
        }
    }

    @Test fun aWaitingCommandRunsOnceWhenTheServerConfirmsIt() = runBlocking {
        val check = command("HEALTH_CHECK")
        val api = Api(check, answer = { throw refused(null, null) })
        var ran = 0
        CommandProcessor(context, api, store) { ran++ }.poll()
        api.answer = { "PROCESSING" }
        repeat(2) { CommandProcessor(context, api, store) { ran++ }.poll() }
        assertEquals(1, ran)
        assertEquals("SUCCEEDED", api.results.last { it.commandId == check.id }.status)
    }

    @Test fun aCommandTheServerAlreadySettledIsNeverCarriedOut() = runBlocking {
        for (type in listOf("RESTART_PLAYER", "HEALTH_CHECK", "UNPAIR")) for (settled in listOf("ACKNOWLEDGED", "FAILED", "CANCELLED", "EXPIRED")) {
            val api = Api(command(type), answer = { settled })
            var ran = 0
            repeat(2) { CommandProcessor(context, api, store) { ran++ }.poll() }
            assertNull(shadowOf(context).nextStartedActivity)
            assertEquals("$type $settled", 0, ran)
            assertEquals("$type $settled asked once", 1, api.events.size)
            assertTrue("still paired", store.credentials() != null)
        }
    }

    @Test fun aCancelledUnpairDoesNotUnpairTheScreen() = runBlocking {
        val api = Api(command("UNPAIR"), closed = true)
        CommandProcessor(context, api, store).poll()
        assertTrue(api.results.isEmpty())
        assertTrue(store.credentials() != null)
    }

    /** One broken command must not hold up the others, but a dead connection ends the batch. */
    @Test fun onlyALostConnectionStopsTheRestOfTheBatch() = runBlocking {
        for ((status, ran) in listOf(500 to 1, null to 0)) {
            val broken = command("HEALTH_CHECK"); val good = command("HEALTH_CHECK")
            var asked = 0; var reports = 0
            val api = Api(broken, good, answer = { if (asked++ == 0) throw refused(status, null) else "PROCESSING" })
            CommandProcessor(context, api, store) { reports++ }.poll()
            assertEquals(ran, reports)
        }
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

    @Test fun rebootSucceedsOnlyAfterTheDeviceHasStartedAgain() = runBlocking {
        val device = Device(); val reboot = command("REBOOT_DEVICE"); val api = Api(reboot)
        repeat(3) { CommandProcessor(context, api, store, device).poll() }
        assertEquals("asked for once, however often it is offered", 1, device.reboots)
        assertTrue("nothing claimed yet", api.results.isEmpty())
        device.boots = 8
        CommandProcessor(context, api, store, device).poll()
        assertEquals(listOf("SUCCEEDED"), api.results.map { it.status })
        assertEquals(1, device.reboots)
    }

    @Test fun aRebootThatNeverHappenedIsAFailure() {
        assertEquals(RebootOutcome.WAIT, rebootOutcome(7, 7, 1_000, 1_000 + REBOOT_CONFIRM_MILLIS - 1))
        assertEquals(RebootOutcome.NOT_RESTARTED, rebootOutcome(7, 7, 1_000, 1_000 + REBOOT_CONFIRM_MILLIS))
        assertEquals(RebootOutcome.RESTARTED, rebootOutcome(7, 8, 1_000, 500))
    }

    @Test fun whatTheDeviceCannotDoIsReportedUnsupportedAndNotOffered() {
        val plain = Device(owner = false)
        for (type in listOf("REBOOT_DEVICE", "CHECK_UPDATES")) {
            assertEquals(type, "UNSUPPORTED", run(command(type), plain)?.status)
            assertTrue(type, type !in supportedCommands(plain))
        }
        assertEquals(0, plain.reboots)
        assertTrue(supportedCommands(Device(updates = 0)).containsAll(listOf("REBOOT_DEVICE", "CHECK_UPDATES")))
        assertTrue("everything offered is accepted", supportedCommands(Device(updates = 0)).all(::supportedDeviceCommand))
        assertEquals(2, run(command("CHECK_UPDATES"), Device(updates = 2))?.result?.getInt("updatesAvailable"))
    }

    @Test fun pauseSucceedsOnlyOnceTheItemHasStoppedAndSurvivesARestart() = runBlocking {
        PlaybackControl.showing.value = true
        val api = Api(command("PAUSE_PLAYBACK"))
        val pausing = launch { CommandProcessor(context, api, store).poll() }
        PlaybackControl.pausedScreen.first { it == "screen-1" }
        repeat(20) { yield() }
        assertTrue("still playing", api.results.isEmpty())
        PlaybackControl.showing.value = false
        pausing.join()
        assertEquals("SUCCEEDED", api.results.single().status)
        PlaybackControl.load(context)
        assertTrue(PlaybackControl.isPaused(context, "screen-1"))
        assertEquals("SUCCEEDED", run(command("RESUME_PLAYBACK"))?.status)
        assertTrue(!PlaybackControl.isPaused(context, "screen-1"))
    }

    @Test fun aPauseThatDidNotStopPlaybackFailsAndIsNotLeftBehind() {
        PlaybackControl.showing.value = true
        try {
            assertEquals("FAILED", run(command("PAUSE_PLAYBACK"))?.status)
            assertTrue(!PlaybackControl.isPaused(context, "screen-1"))
        } finally { PlaybackControl.showing.value = false }
    }

    @Test fun aPauseEndsWithThePairing() {
        run(command("PAUSE_PLAYBACK"))
        store.clear()
        assertTrue(!PlaybackControl.isPaused(context, "screen-1"))
        assertNull(PlaybackControl.pausedScreen.value)
    }

    @Test fun sessionsFollowTheirRide() {
        val ride = { id: String -> JSONObject().put("rideId", id) }
        assertEquals("FAILED", run(command("START_SESSION"))?.status)
        assertEquals("SUCCEEDED", run(command("START_SESSION", ride("a")))?.status)
        run(command("START_SESSION", ride("b")))
        run(command("STOP_SESSION", ride("a")))
        assertEquals("an old ride ending leaves the new one open", "b", PlaybackControl.session(context, "screen-1")?.getString("rideId"))
        run(command("STOP_SESSION", ride("b")))
        assertNull(PlaybackControl.session(context, "screen-1"))
    }

    @Config(sdk = [34]) // the reads need an Android version the player supports
    @Test fun diagnosticsReportFactsAndNoSecrets() {
        val report = checkNotNull(run(command("RETRIEVE_DIAGNOSTICS"))?.result)
        assertEquals(0, report.getInt("pendingProofs"))
        assertEquals(false, report.getBoolean("playbackAuthorized"))
        assertTrue(listOf("token", "screen-1", "device-1").none { it in report.toString() })
        assertTrue("never measured here", !report.has("temperature"))
        val stored = CommandReceiptStore(context).forDevice("device-1").single { it.commandType == "RETRIEVE_DIAGNOSTICS" }
        assertEquals("kept for a retried acknowledgement", report.toString(), stored.result?.result.toString())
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
                    socket.getOutputStream().write("HTTP/1.1 200 OK\r\nContent-Length: 32\r\nConnection: close\r\n\r\n{\"data\":{\"status\":\"PROCESSING\"}}".toByteArray())
                }
            }
            assertEquals("PROCESSING", runBlocking { HttpDeviceApi("http://127.0.0.1:${server.localPort}").reportCommandProgress(store.credentials()!!, "abc", "PROCESSING") })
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
        fun refused(status: Int?, code: String?) = DeviceApiException(DeviceFailureKind.NETWORK_UNAVAILABLE, status, "commands", code = code)
        fun unused(): DeviceApi = Proxy.newProxyInstance(DeviceApi::class.java.classLoader, arrayOf(DeviceApi::class.java)) { _, method, _ -> error("unexpected ${method.name}") } as DeviceApi
    }
}
