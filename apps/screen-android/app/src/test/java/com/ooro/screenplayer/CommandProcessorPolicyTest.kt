package com.ooro.screenplayer

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.ooro.screenplayer.api.CommandResult
import com.ooro.screenplayer.sync.CommandReceiptAction
import com.ooro.screenplayer.sync.CommandReceiptStore
import com.ooro.screenplayer.sync.commandReceiptAction
import com.ooro.screenplayer.sync.deviceCommandExpired
import com.ooro.screenplayer.sync.playerResumeMayAcknowledge
import com.ooro.screenplayer.sync.validDeviceCommandId
import com.ooro.screenplayer.sync.validDeviceCommandPayload
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.time.Instant

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [29])
class CommandProcessorPolicyTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val now = Instant.parse("2026-11-16T10:00:00Z")

    @Test fun commandIdExpiryAndPayloadAreValidatedBeforeExecution() {
        assertTrue(validDeviceCommandId("123e4567-e89b-12d3-a456-426614174000"))
        assertFalse(validDeviceCommandId("bad/id"))
        assertTrue(deviceCommandExpired(now, now))
        assertFalse(deviceCommandExpired(now.plusSeconds(1), now))
        assertFalse(deviceCommandExpired(null, now)) // UNPAIR has no expiry in the API contract.
        assertTrue(validDeviceCommandPayload("REFRESH_MANIFEST", JSONObject().put("manifestVersion", 42)))
        assertFalse(validDeviceCommandPayload("REFRESH_MANIFEST", JSONObject().put("manifestVersion", -1)))
        assertFalse(validDeviceCommandPayload("RESTART_PLAYER", JSONObject().put("shell", "not supported")))
        assertTrue(validDeviceCommandPayload("REBOOT", JSONObject().put("confirmation", true)))
        assertFalse(validDeviceCommandPayload("REBOOT", JSONObject()))
    }

    @Test fun terminalAcknowledgementSurvivesReceiptStoreRecreationAndDuplicateDeliveryOnlyRetriesAck() {
        val id = "command-fixture-1"
        val received = now.minusSeconds(5)
        val started = now.minusSeconds(4)
        val original = CommandResult(id, "device-fixture", "SUCCEEDED", received, started, now)
        val firstProcess = CommandReceiptStore(context)
        assertTrue(firstProcess.markStarted(id, "REFRESH_MANIFEST", received, started))
        assertTrue(firstProcess.saveResult(original))

        val afterProcessRestart = CommandReceiptStore(context)
        val receipt = afterProcessRestart.get(id)
        assertEquals(original, receipt?.result)
        assertEquals(CommandReceiptAction.RETRY_ACKNOWLEDGEMENT, commandReceiptAction(receipt))
        assertEquals(listOf(id), afterProcessRestart.pendingAcknowledgements().map { it.commandId })

        // A repeated command after the server accepted the result is acknowledged locally;
        // a still later duplicate must not execute the side effect again.
        assertTrue(afterProcessRestart.markAcknowledged(id))
        assertEquals(CommandReceiptAction.SKIP_ACKNOWLEDGED, commandReceiptAction(afterProcessRestart.get(id)))
        assertTrue(afterProcessRestart.pendingAcknowledgements().isEmpty())
        context.getSharedPreferences("ooro_commands", Context.MODE_PRIVATE).edit().clear().commit()
    }

    @Test fun processInterruptionIsReportedInsteadOfRepeatingAnUncertainSideEffect() {
        val store = CommandReceiptStore(context)
        val id = "command-interrupted-fixture"
        assertTrue(store.markStarted(id, "RESTART_PLAYER", now.minusSeconds(2), now.minusSeconds(1)))
        assertEquals(CommandReceiptAction.REPORT_INTERRUPTED, commandReceiptAction(store.get(id)))
        val afterProcessRestart = CommandReceiptStore(context)
        assertEquals(listOf(id), afterProcessRestart.startedReceipts().map { it.commandId })
        assertEquals(CommandReceiptAction.REPORT_INTERRUPTED, commandReceiptAction(afterProcessRestart.get(id)))
        assertEquals(CommandReceiptAction.WAIT_FOR_PLAYER_RESUME, commandReceiptAction(
            store.get(id)?.copy(phase = CommandReceiptStore.PHASE_WAITING_FOR_RESUME),
        ))
        val waiting = store.get(id)!!.copy(phase = CommandReceiptStore.PHASE_WAITING_FOR_RESUME)
        assertFalse(playerResumeMayAcknowledge("another-command", waiting))
        assertFalse(playerResumeMayAcknowledge(id, store.get(id)))
        assertTrue(playerResumeMayAcknowledge(id, waiting))
        context.getSharedPreferences("ooro_commands", Context.MODE_PRIVATE).edit().clear().commit()
    }
}
