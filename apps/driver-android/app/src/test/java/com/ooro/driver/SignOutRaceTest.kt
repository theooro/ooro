package com.ooro.driver

import com.ooro.driver.data.Session
import com.ooro.driver.data.SessionHolder
import com.ooro.driver.network.SessionRenewal
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** A token renewal already on the wire must not bring a signed-out driver's session back. */
class SignOutRaceTest {
    private var held: Session? = Session("access-a", "refresh-a", "driver-a")
    private val store = object : SessionHolder {
        override fun get() = held
        override fun save(session: Session) { held = session }
        override fun clear() { held = null }
    }

    private fun duringARenewal(action: suspend () -> Unit) = runBlocking {
        SessionRenewal.install(store)
        val answer = CompletableDeferred<Session>()
        val renewal = launch { SessionRenewal.renew("access-a") { answer.await() } }
        yield()
        val other = launch { action() }
        yield()
        answer.complete(Session("access-a2", "refresh-a2", "driver-a"))
        renewal.join(); other.join()
    }

    @Test fun signingOutWaitsForTheRenewalAndRevokesTheNewToken() {
        var revoked: String? = null
        duringARenewal { revoked = SessionRenewal.signOut()?.refreshToken }
        assertNull(held)
        assertEquals("refresh-a2", revoked)
    }

    @Test fun theNextDriversSignInIsNotOverwritten() {
        duringARenewal { SessionRenewal.signIn(Session("access-b", "refresh-b", "driver-b")) }
        assertEquals("driver-b", held?.driverId)
    }
}
