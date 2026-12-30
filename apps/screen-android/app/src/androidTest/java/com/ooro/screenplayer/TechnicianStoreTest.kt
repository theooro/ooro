package com.ooro.screenplayer

import android.content.Context
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.ooro.screenplayer.technician.TechnicianState
import com.ooro.screenplayer.technician.TechnicianStore
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class TechnicianStoreTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val secret = "01234567890123456789012345678901"
    private fun encoded() = android.util.Base64.encodeToString(secret.toByteArray(), android.util.Base64.NO_WRAP)

    @Test fun aProvisionedGrantIsStoredEncryptedSurvivesAndCanBeWithdrawn() {
        val store = TechnicianStore(context)
        store.clear()
        assertNull(store.grant())
        store.provision("""{"secret":"${encoded()}","recovery":["salt:hash"]}""")
        assertArrayEquals(secret.toByteArray(), TechnicianStore(context).grant()!!.secret)
        assertEquals(listOf("salt:hash"), store.grant()!!.recovery)
        assertFalse(context.getSharedPreferences("technician_access_v1", Context.MODE_PRIVATE).all.values.any { encoded() in it.toString() })
        store.provision("""{"secret":"c2hvcnQ="}""")
        assertArrayEquals("a weak secret must not replace a good one", secret.toByteArray(), store.grant()!!.secret)
        store.provision("""{"secret":""}""")
        assertNull(store.grant())
    }

    @Test fun lockoutStateAndAuditSurviveARestart() {
        TechnicianStore(context).save(TechnicianState(failures = 3, lockouts = 1, lockedUntilTick = 9, lockMillis = 8, bootCount = 2, usedRecovery = setOf("a:b")))
        TechnicianStore(context).audit("ACCESS_REFUSED", 0)
        assertEquals(TechnicianState(3, 1, 9, 8, 2, setOf("a:b")), TechnicianStore(context).state())
        assertEquals("1970-01-01T00:00:00Z ACCESS_REFUSED", TechnicianStore(context).recentAudit(1).single())
        TechnicianStore(context).save(TechnicianState())
    }
}
