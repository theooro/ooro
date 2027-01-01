package com.ooro.screenplayer.manage

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import com.ooro.screenplayer.data.CredentialCipherPort
import com.ooro.screenplayer.data.DeviceStore.Companion.TOKEN_RENEW_AFTER_MILLIS
import com.ooro.screenplayer.data.DeviceStore.Companion.TOKEN_RENEW_RETRY_MILLIS
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ManagementCredentialRenewalTest {
    private var readable = true
    private val cipher = object : CredentialCipherPort {
        override fun encrypt(value: String) = value.reversed()
        override fun decrypt(value: String) = if (readable) value.reversed() else error("keystore lost the key")
    }
    private val context = ApplicationProvider.getApplicationContext<Application>()
    private val store = ManagementStore(context, cipher)
    private val enrolled = ManagementCredentials("device", "display", "first-id", "first")
    private val next = enrolled.copy(credentialId = "second-id", token = "second")
    private val day = 86_400_000L
    private val now = System.currentTimeMillis()
    private fun savedAgo(millis: Long) { store.save(enrolled); context.getSharedPreferences("deviceos_secure", 0).edit().putLong("credentials_saved_at", now - millis).commit() }

    @Test fun aCredentialIsRenewedAfterThirtyDaysAndAFailureWaitsSixHours() {
        store.save(enrolled)
        assertFalse(store.renewalDue(now))
        savedAgo(TOKEN_RENEW_AFTER_MILLIS + day)
        var asked = 0
        renewManagementCredential(store, enrolled) { asked++; throw TransportException(java.io.IOException("response lost")) }
        assertEquals("the present credential stays", enrolled, store.credentials())
        renewManagementCredential(store, enrolled) { asked++; next }
        assertEquals("not asked again at once", 1, asked)
        assertTrue(store.renewalDue(System.currentTimeMillis() + TOKEN_RENEW_RETRY_MILLIS))
        store.recordRenewalAttempt(now - TOKEN_RENEW_RETRY_MILLIS - 1)
        renewManagementCredential(store, enrolled) { asked++; next }
        assertEquals(next, ManagementStore(context, cipher).credentials())
        assertFalse(store.renewalDue())
        assertTrue("a clock that went back makes it due", store.renewalDue(now - 400 * day))
    }

    @Test fun anEnrolmentFromBeforeRenewalIsDue() {
        store.save(enrolled)
        context.getSharedPreferences("deviceos_secure", 0).edit().remove("credentials_saved_at").commit()
        assertTrue(store.renewalDue())
    }

    @Test fun nothingIsReplacedByATokenThatIsBlankForeignOutdatedOrUnreadable() {
        store.save(enrolled)
        assertFalse(store.renew(enrolled, next.copy(token = "")))
        assertFalse(store.renew(enrolled, next.copy(managedDeviceId = "other")))
        assertFalse(store.renew(enrolled.copy(token = "older"), next))
        readable = false
        assertFalse(store.renew(enrolled, next))
        readable = true
        assertEquals(enrolled, store.credentials())
        store.clear()
        assertFalse("a revoked enrolment is not revived", store.renew(enrolled, next))
        assertNull(store.credentials())
    }

    @Test fun aRevokedCredentialIsReportedAsSuch() {
        savedAgo(TOKEN_RENEW_AFTER_MILLIS + day)
        assertTrue(runCatching { renewManagementCredential(store, enrolled) { error("API_401 UNAUTHORIZED") } }.exceptionOrNull()?.let(::isCredentialTerminal) == true)
    }
}
