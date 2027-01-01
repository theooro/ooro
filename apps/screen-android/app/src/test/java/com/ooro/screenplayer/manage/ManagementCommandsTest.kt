package com.ooro.screenplayer.manage

import org.junit.Assert.*
import org.junit.Test
import java.time.Instant

class ManagementCommandsTest {
    private val command = DeviceOsCommand("command", "RESTART_APP", "com.ooro.screenplayer", null, "2030-01-01T00:00:00Z")
    private class Journal(private val unordered: Boolean = false) : CommandJournal {
        val records = mutableMapOf<Pair<String, String>, CommandReceipt>()
        override fun all(deviceId: String) = records.filterKeys { it.first == deviceId }.values.toList().let { if (unordered) it.reversed() else it }
        override fun put(deviceId: String, receipt: CommandReceipt) { records[deviceId to receipt.command.id] = receipt }
    }
    private fun agent(journal: CommandJournal, fetch: () -> List<DeviceOsCommand>, acknowledge: (String, CommandResult) -> Unit,
        execute: (DeviceOsCommand) -> CommandResult, now: () -> Instant = Instant::now, requestStart: (String) -> String? = { "PROCESSING" }) =
        CommandProcessor(journal, fetch, acknowledge, requestStart, execute, now)

    /** A command saved before the connection was lost may have been cancelled since. */
    @Test fun aSavedCommandRunsOnlyOnceTheServerConfirmsIt() {
        val journal = Journal(); var actions = 0
        val act: (DeviceOsCommand) -> CommandResult = { actions++; CommandResult("SUCCEEDED") }
        journal.put("device", CommandReceipt(command))
        for (answer in listOf<(String) -> String?>({ throw TransportException(java.io.IOException("offline")) }, { error("API_503:null") }, { error("API_409:COMMAND_STATE_CONFLICT") }, { null })) {
            runCatching { agent(journal, { emptyList() }, { _, _ -> }, act, requestStart = answer).poll("device") }
            assertEquals(0, actions); assertFalse(journal.all("device").single().acknowledged)
        }
        repeat(2) { agent(journal, { emptyList() }, { _, _ -> }, act).poll("device") }
        assertEquals(1, actions)
    }
    @Test fun aCancelledExpiredOrFinishedCommandIsNeverRun() {
        for (answer in listOf<(String) -> String?>({ "CANCELLED" }, { "FAILED" }, { "ACKNOWLEDGED" }, { "SUCCEEDED" }, { error("API_404:NOT_FOUND") }, { error("API_409:COMMAND_EXPIRED") })) {
            val journal = Journal()
            agent(journal, { listOf(command) }, { _, _ -> error("nothing to report") }, { error("must not execute") }, requestStart = answer).poll("device")
            assertTrue(journal.all("device").single().acknowledged)
        }
    }
    @Test fun pollsAndAcknowledgesOnlyAfterPersistingTheResult() {
        val journal = Journal(); var actions = 0; var acknowledgements = 0
        val processor = agent(journal, { listOf(command) }, { _, result ->
            assertEquals(result, journal.all("device").single().result); acknowledgements++
        }, { actions++; CommandResult("SUCCEEDED") })
        processor.poll("device"); processor.poll("device")
        assertEquals(1, actions); assertEquals(1, acknowledgements)
    }
    @Test fun acknowledgementRetryAfterRestartDoesNotRepeatTheAction() {
        val journal = Journal(); var actions = 0
        try { agent(journal, { listOf(command) }, { _, _ -> error("network") }, { actions++; CommandResult("SUCCEEDED") }).poll("device") }
        catch (_: IllegalStateException) { }
        var result: CommandResult? = null
        agent(journal, { emptyList() }, { _, value -> result = value }, { error("must not execute") }).poll("device")
        assertEquals(1, actions); assertEquals("SUCCEEDED", result?.status)
    }
    @Test fun interruptedActionIsFailedWithoutRepeatingIt() {
        val journal = Journal(); journal.put("device", CommandReceipt(command, started = true))
        var result: CommandResult? = null
        agent(journal, { emptyList() }, { _, value -> result = value }, { error("must not repeat") }).poll("device")
        assertEquals("COMMAND_INTERRUPTED", result?.errorCode)
    }
    @Test fun expiredCommandNeverExecutes() {
        val journal = Journal(); var result: CommandResult? = null
        agent(journal, { listOf(command) }, { _, value -> result = value }, { error("expired") }, { Instant.parse("2031-01-01T00:00:00Z") }).poll("device")
        assertEquals("COMMAND_EXPIRED", result?.errorCode)
    }
    @Test fun aCommandThatExpiresWhileThePermissionIsOnItsWayNeverExecutes() {
        val journal = Journal(); var result: CommandResult? = null; var clock = Instant.parse("2029-12-31T23:59:59Z")
        agent(journal, { listOf(command) }, { _, value -> result = value }, { error("expired") }, { clock }) { clock = clock.plusSeconds(30); "PROCESSING" }.poll("device")
        assertEquals("COMMAND_EXPIRED", result?.errorCode)
    }
    @Test fun receiptsAreScopedToTheEnrolledDevice() {
        val journal = Journal(); journal.put("other", CommandReceipt(command, started = true))
        var actions = 0
        agent(journal, { listOf(command) }, { _, _ -> }, { actions++; CommandResult("SUCCEEDED") }).poll("device")
        assertEquals(1, actions); assertFalse(journal.all("other").single().acknowledged)
    }
    @Test fun entireBatchIsJournaledBeforeFirstAcknowledgement() {
        val journal = Journal()
        val second = command.copy(id = "second")
        try { agent(journal, { listOf(command, second) }, { _, _ -> error("network") }, { CommandResult("UNSUPPORTED", "DEVICE_OWNER_REQUIRED") }).poll("device") }
        catch (_: IllegalStateException) { }
        assertEquals(setOf("command", "second"), journal.all("device").map { it.command.id }.toSet())
        assertFalse(journal.all("device").single { it.command.id == "second" }.started)
    }
    @Test fun aCommandTheServerNoLongerHasDoesNotBlockLaterOnes() {
        val journal = Journal(); val sent = mutableListOf<String>()
        val second = command.copy(id = "second")
        agent(journal, { listOf(command, second) }, { id, _ ->
            if (id == "command") error("API_404:NOT_FOUND") else sent += id
        }, { CommandResult("UNSUPPORTED", "DEVICE_OWNER_REQUIRED") }).poll("device")
        assertEquals(listOf("second"), sent)
        assertTrue(journal.all("device").all { it.acknowledged })
    }
    @Test fun concurrentPollsCannotRecoverAnActionAnotherPollIsExecuting() {
        val journal = Journal()
        val entered = java.util.concurrent.CountDownLatch(1)
        val release = java.util.concurrent.CountDownLatch(1)
        val errors = java.util.concurrent.ConcurrentLinkedQueue<Throwable>()
        val actions = java.util.concurrent.atomic.AtomicInteger()
        val processor = agent(journal, { listOf(command) }, { _, _ -> }, {
            actions.incrementAndGet(); entered.countDown()
            check(release.await(5, java.util.concurrent.TimeUnit.SECONDS))
            CommandResult("SUCCEEDED")
        })
        val first = Thread { try { processor.poll("device") } catch (error: Throwable) { errors.add(error) } }
        val second = Thread { try { processor.poll("device") } catch (error: Throwable) { errors.add(error) } }
        first.start()
        try {
            assertTrue(entered.await(5, java.util.concurrent.TimeUnit.SECONDS))
            second.start()
        } finally { release.countDown() }
        first.join(5000); second.join(5000)
        assertFalse(first.isAlive); assertFalse(second.isAlive)
        assertTrue(errors.toString(), errors.isEmpty())
        assertEquals(1, actions.get())
        assertEquals("SUCCEEDED", journal.all("device").single().result?.status)
    }

    @Test fun persistsServerOrderEvenWhenPreferencesEnumerateInAnotherOrder() {
        val journal = Journal(unordered = true); val executed = mutableListOf<String>()
        val first = command.copy(id = "first"); val second = command.copy(id = "second")
        agent(journal, { listOf(first, second) }, { _, _ -> }, {
            executed.add(it.id); CommandResult("SUCCEEDED")
        }).poll("device")
        assertEquals(listOf("first", "second"), executed)
    }

}
