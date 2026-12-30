package com.ooro.driver

import android.content.Context
import androidx.test.platform.app.InstrumentationRegistry
import com.ooro.driver.data.DriverDatabase
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Test

/** Points queued by the installed app (database version 3) must still be there to send after the upgrade. */
class QueuedRecordsUpgradeTest {
    @Test fun unsentPointsSurviveTheUpgrade() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        context.deleteDatabase("ooro-driver.db")
        // The version 3 schema, as the released migrations and entities create it.
        context.openOrCreateDatabase("ooro-driver.db", Context.MODE_PRIVATE, null).use { db ->
            listOf(
                "CREATE TABLE driver_state (id TEXT NOT NULL, driverId TEXT, phone TEXT, onboardingStep TEXT NOT NULL, kycStatus TEXT NOT NULL, driverType TEXT, PRIMARY KEY(id))",
                "CREATE TABLE vehicles (id TEXT NOT NULL, driverId TEXT NOT NULL, type TEXT NOT NULL, registrationNumber TEXT NOT NULL, manufacturer TEXT NOT NULL, model TEXT NOT NULL, verificationStatus TEXT NOT NULL, PRIMARY KEY(id))",
                "CREATE TABLE display_bindings (displayId TEXT NOT NULL, vehicleId TEXT NOT NULL, name TEXT NOT NULL, state TEXT NOT NULL, lastSeen TEXT, appVersion TEXT, manifestVersion INTEGER, networkType TEXT NOT NULL, PRIMARY KEY(displayId))",
                "CREATE TABLE ride_candidates (id TEXT NOT NULL, provider TEXT NOT NULL, state TEXT NOT NULL, createdAt TEXT NOT NULL, pickupAt TEXT, completedAt TEXT, verificationScore INTEGER, verificationStatus TEXT, verifiedAdSeconds INTEGER NOT NULL, PRIMARY KEY(id))",
                "CREATE TABLE ride_events (eventId TEXT NOT NULL, rideId TEXT, provider TEXT NOT NULL, type TEXT NOT NULL, timestamp TEXT NOT NULL, confidence REAL NOT NULL, sourcePackage TEXT, evidence TEXT NOT NULL, diagnosticCode TEXT, synced INTEGER NOT NULL, PRIMARY KEY(eventId))",
                "CREATE TABLE ride_locations (id TEXT NOT NULL, rideId TEXT NOT NULL, timestamp TEXT NOT NULL, latitude REAL NOT NULL, longitude REAL NOT NULL, accuracyMeters REAL NOT NULL, speedMps REAL, bearing REAL, synced INTEGER NOT NULL, PRIMARY KEY(id))",
                "CREATE TABLE proof_of_play (proofId TEXT NOT NULL, rideId TEXT NOT NULL, payload TEXT NOT NULL, synced INTEGER NOT NULL, PRIMARY KEY(proofId))",
                "CREATE TABLE earning_entries (id TEXT NOT NULL, driverId TEXT NOT NULL, rideId TEXT, type TEXT NOT NULL, amountMinor INTEGER NOT NULL, currency TEXT NOT NULL, status TEXT NOT NULL, createdAt TEXT NOT NULL, PRIMARY KEY(id))",
                "CREATE TABLE duty_locations (id TEXT NOT NULL, dutySessionId TEXT NOT NULL, timestamp TEXT NOT NULL, latitude REAL NOT NULL, longitude REAL NOT NULL, accuracyMeters REAL NOT NULL, speedMps REAL, bearing REAL, synced INTEGER NOT NULL, PRIMARY KEY(id))",
                "INSERT INTO duty_locations VALUES ('queued', 'session', '2026-01-01T00:00:00Z', 12.9, 77.5, 8.0, NULL, NULL, 0)",
            ).forEach(db::execSQL)
            db.version = 3
        }
        val queued = runBlocking { DriverDatabase.get(context).dutyLocations().pending(10) }
        assertEquals(listOf("queued"), queued.map { it.id })
    }
}
