package com.ooro.driver

import com.ooro.driver.data.Session
import com.ooro.driver.data.SessionHolder
import com.ooro.driver.network.SessionRenewal
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import org.junit.Assert.*
import org.junit.Test

class IndependentSessionOrderingTest {
    @Test fun logoutDuringTokenRotationLeavesNoSessionAndReturnsRotatedToken() = runBlocking {
        var saved: Session? = Session("old-access", "old-refresh", "alice")
        val holder = object : SessionHolder {
            override fun get() = saved
            override fun save(session: Session) { saved = session }
            override fun clear() { saved = null }
        }
        SessionRenewal.install(holder)
        val onWire = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        val refresh = async { SessionRenewal.renew("old-access") { onWire.complete(Unit); release.await(); Session("new-access", "new-refresh", "alice") } }
        onWire.await()
        val logout = async { SessionRenewal.signOut() }
        yield()
        assertFalse(logout.isCompleted)
        release.complete(Unit)
        assertEquals(SessionRenewal.Outcome.RENEWED, refresh.await())
        assertEquals("new-refresh", logout.await()!!.refreshToken)
        assertNull(saved)
        var attemptedRefresh = false
        assertEquals(SessionRenewal.Outcome.OVER, SessionRenewal.renew("old-access") { attemptedRefresh = true; it })
        assertFalse(attemptedRefresh)
    }
}
