package com.ooro.screenplayer

import com.ooro.screenplayer.api.CommandResult
import com.ooro.screenplayer.api.DeviceApi
import com.ooro.screenplayer.api.DeviceCommand
import com.ooro.screenplayer.data.CredentialCipherPort
import com.ooro.screenplayer.data.DeviceStore
import com.ooro.screenplayer.model.DeviceCredentials
import com.ooro.screenplayer.model.DeviceManifest
import com.ooro.screenplayer.sync.CommandProcessor
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import java.time.Instant
import java.lang.reflect.Proxy

@RunWith(RobolectricTestRunner::class)
class CommandProcessorConcurrencyTest {
    /** Found on an H616 board: a second poll reported a command that was still running as interrupted. */
    @Test fun aPollDoesNotFailACommandAnotherPollIsStillRunning() = runBlocking {
        val context = RuntimeEnvironment.getApplication()
        val cipher = object : CredentialCipherPort {
            override fun encrypt(value: String) = value
            override fun decrypt(value: String) = value
        }
        val store = DeviceStore(context, "command_concurrency", cipher)
        store.save(DeviceCredentials("device-1", "screen-1", "workspace-1", "token", "Bench"))

        val running = CompletableDeferred<Unit>()
        val finish = CompletableDeferred<Unit>()
        val acknowledged = mutableListOf<CommandResult>()
        var delivered = false
        val api = object : DeviceApi by unused() {
            override suspend fun pendingCommands(credentials: DeviceCredentials): List<DeviceCommand> {
                if (delivered) return emptyList()
                delivered = true
                return listOf(DeviceCommand("00000000-0000-0000-0000-000000000001", "REFRESH_MANIFEST", null, Instant.now().plusSeconds(600)))
            }
            override suspend fun manifest(credentials: DeviceCredentials, correlationId: String?): DeviceManifest {
                running.complete(Unit)
                finish.await()
                throw IllegalStateException("manifest unavailable")
            }
            override suspend fun reportCommandProgress(credentials: DeviceCredentials, commandId: String, status: String): String? = status
            override suspend fun acknowledgeCommand(credentials: DeviceCredentials, result: CommandResult) { acknowledged += result }
        }

        val first = launch { CommandProcessor(context, api, store).poll() }
        running.await()
        val second = launch { CommandProcessor(context, api, store).poll() }
        repeat(20) { yield() }
        finish.complete(Unit)
        first.join()
        second.join()

        assertEquals(listOf("COMMAND_FAILED"), acknowledged.map { it.errorCode })
    }

    private fun unused(): DeviceApi = Proxy.newProxyInstance(DeviceApi::class.java.classLoader, arrayOf(DeviceApi::class.java)) { _, method, _ -> error("unexpected ${method.name}") } as DeviceApi
}
