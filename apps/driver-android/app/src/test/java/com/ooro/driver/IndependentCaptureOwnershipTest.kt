package com.ooro.driver

import android.app.Application
import android.content.Context
import android.os.Looper
import androidx.room.Room
import androidx.room.withTransaction
import androidx.lifecycle.ViewModelStore
import androidx.test.core.app.ApplicationProvider
import com.ooro.driver.data.DriverDatabase
import com.ooro.driver.data.SecureSessionStore
import com.ooro.driver.data.Session
import com.ooro.driver.domain.DutySessionSummary
import com.ooro.driver.domain.NormalizedRideEvent
import com.ooro.driver.domain.RideEventType
import com.ooro.driver.network.MockDriverApi
import com.ooro.driver.network.SessionRenewal
import java.time.Instant
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements

/** Only the keystore persistence boundary is replaced; ViewModel capture and Room writes are real. */
@Implements(value = SecureSessionStore::class, isInAndroidSdk = false)
class IndependentCaptureSessionShadow {
    companion object { var current: Session? = null }
    @Implementation fun get(): Session? = current
    @Implementation fun save(session: Session) { current = session }
    @Implementation fun clear() { current = null }
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class, shadows = [IndependentCaptureSessionShadow::class], instrumentedPackages = ["com.ooro.driver.data"])
class IndependentCaptureOwnershipTest {
    @Test fun driverAtCaptureOwnsEventEvenIfSessionChangesWhileRoomSaveWaits() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val db = Room.inMemoryDatabaseBuilder(context, DriverDatabase::class.java).allowMainThreadQueries().build()
        IndependentCaptureSessionShadow.current = null
        val store = SecureSessionStore(context)
        SessionRenewal.install(store)
        val vm = DriverAppViewModel(db, store, MockDriverApi(), context)
        val viewModels = ViewModelStore().apply { put("capture", vm) }
        shadowOf(Looper.getMainLooper()).idle()
        val entered = CountDownLatch(1)
        val release = CompletableDeferred<Unit>()
        val held = async(Dispatchers.IO) { db.withTransaction { entered.countDown(); release.await() } }
        assertTrue(entered.await(5, TimeUnit.SECONDS))
        try {
            SessionRenewal.signIn(Session("alice-access", "alice-refresh", "alice"))
            assertEquals("alice", store.get()!!.driverId)
            val dashboardField = DriverAppViewModel::class.java.getDeclaredField("_dashboard").apply { isAccessible = true }
            @Suppress("UNCHECKED_CAST")
            val dashboard = dashboardField.get(vm) as kotlinx.coroutines.flow.MutableStateFlow<DashboardState>
            dashboard.value = dashboard.value.copy(dutySession = DutySessionSummary("duty-alice", "ACTIVE", Instant.parse("2026-12-29T00:00:00Z")))
            val event = NormalizedRideEvent(eventId = "captured-by-alice", provider = "RAPIDO", eventType = RideEventType.RIDE_ACCEPTED, timestamp = Instant.parse("2026-12-29T00:00:00Z"), confidence = 1.0)
            val capture = DriverAppViewModel::class.java.getDeclaredMethod("handleRideEvent", NormalizedRideEvent::class.java).apply { isAccessible = true }
            capture.invoke(vm, event)
            assertNotNull(vm.dashboard.value.activeRide)
            shadowOf(Looper.getMainLooper()).idle()
            assertEquals("alice", SessionRenewal.signOut()!!.driverId)
            SessionRenewal.signIn(Session("bob-access", "bob-refresh", "bob"))
            release.complete(Unit)
            held.await()
            val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5)
            while (System.nanoTime() < deadline) {
                shadowOf(Looper.getMainLooper()).idle()
                val count = db.openHelper.readableDatabase.query("SELECT COUNT(*) FROM ride_events WHERE eventId='captured-by-alice'").use { cursor -> cursor.moveToFirst(); cursor.getInt(0) }
                if (count == 1) break
                Thread.sleep(10)
            }
            db.openHelper.readableDatabase.query("SELECT driverId FROM ride_events WHERE eventId='captured-by-alice'").use { cursor ->
                assertTrue("captured event must eventually be saved", cursor.moveToFirst())
                assertEquals("the identity at capture must survive a suspended DB write", "alice", cursor.getString(0))
            }
        } finally { release.complete(Unit); held.await(); viewModels.clear(); shadowOf(Looper.getMainLooper()).idle(); db.close(); IndependentCaptureSessionShadow.current = null }
    }
}
