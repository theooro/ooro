package com.ooro.driver

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.ooro.driver.data.*
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class)
class IndependentLegacyQueueMigrationTest {
    @Test fun completeOldSchemaUpgradesWithoutAssigningLegacyRowsToProfileOwner() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val name = "independent-legacy-migration.db"
        context.deleteDatabase(name)
        try {
            val seed = Room.databaseBuilder(context, DriverDatabase::class.java, name).allowMainThreadQueries().build()
            seed.driverState().save(DriverStateEntity(driverId = "bob"))
            seed.rides().addEvent(RideEventEntity("legacy-event", "ride", "RAPIDO", "RIDE_COMPLETED", "2026-12-29T00:00:00Z", 1.0))
            seed.locations().add(LocationEntity("legacy-location", "ride", "2026-12-29T00:00:00Z", 12.0, 77.0, 8f, null, null))
            seed.dutyLocations().add(DutyLocationEntity("legacy-duty-location", "duty-legacy", "2026-12-29T00:00:00Z", 12.0, 77.0, 8f, null, null))
            val raw = seed.openHelper.writableDatabase
            // Android's bundled SQLite predates DROP COLUMN. Rebuild the two v4 tables instead.
            raw.execSQL("CREATE TABLE ride_events_v4 (eventId TEXT NOT NULL, rideId TEXT, provider TEXT NOT NULL, type TEXT NOT NULL, timestamp TEXT NOT NULL, confidence REAL NOT NULL, sourcePackage TEXT, evidence TEXT NOT NULL, diagnosticCode TEXT, synced INTEGER NOT NULL, PRIMARY KEY(eventId))")
            raw.execSQL("INSERT INTO ride_events_v4 SELECT eventId,rideId,provider,type,timestamp,confidence,sourcePackage,evidence,diagnosticCode,synced FROM ride_events")
            raw.execSQL("DROP TABLE ride_events")
            raw.execSQL("ALTER TABLE ride_events_v4 RENAME TO ride_events")
            raw.execSQL("CREATE TABLE ride_locations_v4 (id TEXT NOT NULL, rideId TEXT NOT NULL, timestamp TEXT NOT NULL, latitude REAL NOT NULL, longitude REAL NOT NULL, accuracyMeters REAL NOT NULL, speedMps REAL, bearing REAL, synced INTEGER NOT NULL, PRIMARY KEY(id))")
            raw.execSQL("INSERT INTO ride_locations_v4 SELECT id,rideId,timestamp,latitude,longitude,accuracyMeters,speedMps,bearing,synced FROM ride_locations")
            raw.execSQL("DROP TABLE ride_locations")
            raw.execSQL("ALTER TABLE ride_locations_v4 RENAME TO ride_locations")
            raw.execSQL("CREATE TABLE duty_locations_v4 (id TEXT NOT NULL, dutySessionId TEXT NOT NULL, timestamp TEXT NOT NULL, latitude REAL NOT NULL, longitude REAL NOT NULL, accuracyMeters REAL NOT NULL, speedMps REAL, bearing REAL, synced INTEGER NOT NULL, rejectedReason TEXT, PRIMARY KEY(id))")
            raw.execSQL("INSERT INTO duty_locations_v4 SELECT id,dutySessionId,timestamp,latitude,longitude,accuracyMeters,speedMps,bearing,synced,rejectedReason FROM duty_locations")
            raw.execSQL("DROP TABLE duty_locations")
            raw.execSQL("ALTER TABLE duty_locations_v4 RENAME TO duty_locations")
            raw.execSQL("PRAGMA user_version = 4")
            seed.close()
            val migrated = Room.databaseBuilder(context, DriverDatabase::class.java, name).allowMainThreadQueries().addMigrations(MIGRATION_4_5, MIGRATION_5_6, MIGRATION_6_7, MIGRATION_7_8, MIGRATION_8_9).build()
            try {
                // Opening through Room validates the full migrated schema, unlike minimal table stubs.
                assertEquals("bob", migrated.driverState().current()!!.driverId)
                assertTrue(migrated.rides().pendingEvents("bob", 50).isEmpty())
                assertTrue(migrated.locations().pending("bob", 50).isEmpty())
                assertEquals("legacy-duty-location", migrated.dutyLocations().pending(50).single().id)
                assertNull(migrated.dutyLocations().pending(50).single().assignmentEpoch)
                assertEquals("UNKNOWN", migrated.dutyLocations().pending(50).single().source)
                migrated.openHelper.readableDatabase.query("SELECT driverId FROM ride_events WHERE eventId='legacy-event'").use { cursor -> assertTrue(cursor.moveToFirst()); assertTrue(cursor.isNull(0)) }
                migrated.dutyLocations().add(DutyLocationEntity("epoch-duty-location", "duty-current", "2026-12-29T00:00:01Z", 12.0, 77.0, 8f, null, null, assignmentEpoch = "shift-epoch", source = "NATIVE_GNSS"))
                assertEquals("shift-epoch", migrated.dutyLocations().pending(50).first { it.id == "epoch-duty-location" }.assignmentEpoch)
                assertEquals("NATIVE_GNSS", migrated.dutyLocations().pending(50).first { it.id == "epoch-duty-location" }.source)
                migrated.rides().addEvent(RideEventEntity("bob-event", "ride-b", "RAPIDO", "RIDE_COMPLETED", "2026-12-29T00:00:00Z", 1.0, driverId = "bob"))
                assertEquals(listOf("bob-event"), migrated.rides().pendingEvents("bob", 50).map { it.eventId })
                assertTrue(migrated.rides().pendingEvents("alice", 50).isEmpty())
            } finally { migrated.close() }
        } finally { context.deleteDatabase(name) }
    }
}
