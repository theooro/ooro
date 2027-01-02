package com.ooro.screenplayer.sync

import com.ooro.screenplayer.api.DeviceApi
import com.ooro.screenplayer.api.DeviceCommand
import com.ooro.screenplayer.api.MockDeviceApi
import com.ooro.screenplayer.data.CredentialCipherPort
import com.ooro.screenplayer.data.DeviceStore
import com.ooro.screenplayer.model.DeviceCredentials
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class CredentialRenewalTest {
    private val context = RuntimeEnvironment.getApplication()
    private val day = 86_400_000L
    private var readable = true
    private val prefs = context.getSharedPreferences("renewal", 0)
    private val paired = DeviceCredentials("device-1", "screen-1", "workspace-1", "first", "Bench")
    private val store = DeviceStore(context, "renewal", object : CredentialCipherPort {
        override fun encrypt(value: String) = value
        override fun decrypt(value: String) = if (readable) value else error("key lost")
    }).apply { save(paired) }
    private fun age(days: Long) = prefs.edit().putLong("credential_saved_at", System.currentTimeMillis() - days * day).commit()

    private class Api(private val answer: () -> String) : DeviceApi by MockDeviceApi() {
        val asked = mutableListOf<String>()
        override suspend fun pendingCommands(credentials: DeviceCredentials) = emptyList<DeviceCommand>()
        override suspend fun renewCredential(credentials: DeviceCredentials): String { asked += credentials.token; return answer() }
    }
    private fun poll(api: Api) = runBlocking { CommandProcessor(context, api, store).poll() }

    @Test fun anOldTokenIsReplacedOnceAndTheScreenStaysTheSame() {
        val api = Api { "second" }
        poll(api)
        assertTrue("a fresh token is left alone", api.asked.isEmpty())
        age(31)
        val pairedAt = store.credentialsSavedAt()
        repeat(3) { poll(api) }
        assertEquals(listOf("first"), api.asked)
        assertEquals(paired.copy(token = "second"), store.credentials())
        assertEquals("still the same pairing", pairedAt, store.credentialsSavedAt())
    }

    @Test fun aFailedRenewalKeepsTheTokenAndIsNotHammered() {
        age(31)
        val api = Api { error("offline") }
        repeat(3) { poll(api) }
        assertEquals(1, api.asked.size)
        assertEquals(paired, store.credentials())
        assertTrue(store.tokenRenewalDue(System.currentTimeMillis() + DeviceStore.TOKEN_RENEW_RETRY_MILLIS))
    }

    @Test fun aNewTokenThatNeverWorkedGivesWayToTheOneItReplacedOnce() {
        val renewed = paired.copy(token = "second")
        assertTrue(store.renewToken(paired, "second"))
        assertFalse("a refusal of the old token says nothing", store.restoreReplacedToken(paired))
        assertTrue(store.restoreReplacedToken(renewed))
        assertEquals(paired, store.credentials())
        assertFalse("a second refusal ends the pairing", store.restoreReplacedToken(paired))
    }

    @Test fun aNewTokenThatHasWorkedIsNotReplacedByTheOld() {
        val renewed = paired.copy(token = "second")
        assertTrue(store.renewToken(paired, "second"))
        poll(Api { error("not asked") })
        assertFalse(store.restoreReplacedToken(renewed))
        assertEquals(renewed, store.credentials())
    }

    @Test fun anotherPairingForgetsTheReplacedToken() {
        store.renewToken(paired, "second")
        val next = paired.copy(screenId = "screen-2", token = "third")
        store.save(next)
        assertFalse(store.restoreReplacedToken(next))
        store.renewToken(next, "fourth"); store.clear()
        assertFalse(prefs.contains("token_replaced"))
    }

    @Test fun aScreenBeingUnpairedDoesNotRenew() {
        age(31)
        store.beginAuthorizationRevocation(forUnpair = true)
        val api = Api { "second" }
        poll(api)
        assertTrue(api.asked.isEmpty())
    }

    @Test fun aTokenForAnotherPairingOrOneThatCannotBeReadBackIsNotStored() {
        assertFalse(store.renewToken(paired.copy(token = "older"), "second"))
        val before = prefs.getString("token", null)
        readable = false
        assertFalse(store.renewToken(paired, "second"))
        assertEquals(before, prefs.getString("token", null))
    }

    @Test fun aClockSetBackMakesRenewalDue() {
        assertFalse(store.tokenRenewalDue())
        assertTrue(store.tokenRenewalDue(now = store.credentialsSavedAt() - day))
    }
}
