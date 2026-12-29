package com.ooro.driver

import android.content.Context
import androidx.room.Room
import androidx.sqlite.db.SupportSQLiteDatabase
import androidx.sqlite.db.SupportSQLiteOpenHelper
import androidx.sqlite.db.framework.FrameworkSQLiteOpenHelperFactory
import androidx.test.core.app.ApplicationProvider
import com.ooro.driver.data.DriverDatabase
import com.ooro.driver.data.LocationEntity
import com.ooro.driver.data.MIGRATION_4_5
import com.ooro.driver.data.MIGRATION_5_6
import com.ooro.driver.data.RideEventEntity
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class)
class RideOwnershipTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val db = Room.inMemoryDatabaseBuilder(context, DriverDatabase::class.java).allowMainThreadQueries().build()
    @After fun close() = db.close()

    private fun event(id: String, driver: String?) = RideEventEntity(id, "ride", "RAPIDO", "RIDE_COMPLETED", "2026-12-29T00:00:00Z", 1.0, driverId = driver)
    private fun point(id: String, driver: String?) = LocationEntity(id, "ride", "2026-12-29T00:00:00Z", 12.9, 77.5, 8f, null, null, driverId = driver)

    @Test fun theNextDriverOnThePhoneNeverUploadsThePreviousDriversRides() = runBlocking {
        db.rides().addEvent(event("a1", "driver-a")); db.rides().addEvent(event("b1", "driver-b")); db.rides().addEvent(event("unknown", null))
        db.locations().add(point("pa", "driver-a")); db.locations().add(point("pb", "driver-b")); db.locations().add(point("px", null))

        assertEquals(listOf("b1"), db.rides().pendingEvents("driver-b", 50).map { it.eventId })
        assertEquals(listOf("pb"), db.locations().pending("driver-b", 50).map { it.id })
        assertEquals("kept for when that driver signs in again", listOf("a1"), db.rides().pendingEvents("driver-a", 50).map { it.eventId })
    }

    @Test fun quarantinedRowsAreRetainedAndNeverReturnedForUpload() = runBlocking {
        db.rides().addEvent(event("legacy", null).copy(quarantineReason = "LEGACY_OWNER_UNKNOWN"))
        db.rides().addEvent(event("refused", "driver-a").copy(quarantineReason = "REFUSED"))
        db.locations().add(point("legacy-point", null).copy(quarantineReason = "LEGACY_OWNER_UNKNOWN"))
        assertEquals(setOf("legacy", "refused"), db.rides().quarantinedEvents().map { it.eventId }.toSet())
        db.locations().discardUnsent()
        assertEquals(listOf("legacy-point"), db.locations().quarantined().map { it.id })
        assertEquals(emptyList<RideEventEntity>(), db.rides().pendingEvents("driver-a", 50))
    }

    @Test fun rowsQueuedBeforeTheUpgradeAreKeptButCreditedToNobody() {
        // The profile on the phone is written during onboarding only, so it need not be who captured these.
        for (driver in listOf("driver-a", null)) {
            val helper = FrameworkSQLiteOpenHelperFactory().create(SupportSQLiteOpenHelper.Configuration.builder(context).name(null).callback(object : SupportSQLiteOpenHelper.Callback(4) {
                override fun onCreate(db: SupportSQLiteDatabase) {
                    db.execSQL("CREATE TABLE driver_state (id TEXT PRIMARY KEY NOT NULL, driverId TEXT)")
                    db.execSQL("CREATE TABLE ride_events (eventId TEXT PRIMARY KEY NOT NULL, synced INTEGER NOT NULL)")
                    db.execSQL("CREATE TABLE ride_locations (id TEXT PRIMARY KEY NOT NULL, synced INTEGER NOT NULL)")
                }
                override fun onUpgrade(db: SupportSQLiteDatabase, oldVersion: Int, newVersion: Int) = Unit
            }).build())
            val raw = helper.writableDatabase
            if (driver != null) raw.execSQL("INSERT INTO driver_state VALUES ('current', '$driver')")
            raw.execSQL("INSERT INTO ride_events VALUES ('e', 0)"); raw.execSQL("INSERT INTO ride_locations VALUES ('p', 0)")
            MIGRATION_4_5.migrate(raw)
            MIGRATION_5_6.migrate(raw)
            for (table in listOf("ride_events", "ride_locations")) raw.query("SELECT driverId, quarantineReason FROM $table").use {
                assertEquals("the row is kept", true, it.moveToFirst())
                assertNull(it.getString(0))
                assertEquals("LEGACY_OWNER_UNKNOWN", it.getString(1))
            }
            helper.close()
        }
    }
}
