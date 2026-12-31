package com.ooro.driver.data

import android.content.Context
import androidx.room.*
import androidx.room.migration.Migration

@Entity(tableName = "driver_state") data class DriverStateEntity(@PrimaryKey val id: String = "current", val driverId: String? = null, val phone: String? = null, val onboardingStep: String = "AUTH", val kycStatus: String = "NOT_STARTED", val driverType: String? = null)
@Entity(tableName = "vehicles") data class VehicleEntity(@PrimaryKey val id: String, val driverId: String, val type: String, val registrationNumber: String, val manufacturer: String, val model: String, val verificationStatus: String)
@Entity(tableName = "display_bindings") data class DisplayBindingEntity(@PrimaryKey val displayId: String, val vehicleId: String, val name: String, val state: String, val lastSeen: String? = null, val appVersion: String? = null, val manifestVersion: Long? = null, val networkType: String = "UNKNOWN")
@Entity(tableName = "ride_candidates") data class RideEntity(@PrimaryKey val id: String, val provider: String, val state: String, val createdAt: String, val pickupAt: String? = null, val completedAt: String? = null, val verificationScore: Int? = null, val verificationStatus: String? = null, val verifiedAdSeconds: Long = 0)
@Entity(tableName = "ride_events") data class RideEventEntity(@PrimaryKey val eventId: String, val rideId: String?, val provider: String, val type: String, val timestamp: String, val confidence: Double, val sourcePackage: String? = null, val evidence: String = "UNKNOWN", val diagnosticCode: String? = null, val synced: Boolean = false, val driverId: String? = null, val quarantineReason: String? = null, val dutySessionId: String? = null, val assignmentEpoch: String? = null)
@Entity(tableName = "ride_locations") data class LocationEntity(@PrimaryKey val id: String, val rideId: String, val timestamp: String, val latitude: Double, val longitude: Double, val accuracyMeters: Float, val speedMps: Float?, val bearing: Float?, val synced: Boolean = false, val driverId: String? = null, val quarantineReason: String? = null)
@Entity(tableName = "proof_of_play") data class ProofEntity(@PrimaryKey val proofId: String, val rideId: String, val payload: String, val synced: Boolean = false)
@Entity(tableName = "earning_entries") data class LedgerEntity(@PrimaryKey val id: String, val driverId: String, val rideId: String?, val type: String, val amountMinor: Long, val currency: String, val status: String, val createdAt: String)
@Entity(tableName = "duty_locations") data class DutyLocationEntity(@PrimaryKey val id: String, val dutySessionId: String, val timestamp: String, val latitude: Double, val longitude: Double, val accuracyMeters: Float, val speedMps: Float?, val bearing: Float?, val synced: Boolean = false, val rejectedReason: String? = null, val assignmentEpoch: String? = null, val source: String = "UNKNOWN")

/** Optional Pulse data stays separate from financial and legacy evidence. */
@Entity(tableName = "pulse_queue") data class PulseQueueEntity(@PrimaryKey val batchId: String, val eventId: String, val driverId: String, val payload: String, val createdAt: Long, val quarantineReason: String? = null)
@Dao interface PulseDao {
    @Insert(onConflict = OnConflictStrategy.IGNORE) suspend fun add(batch: PulseQueueEntity)
    @Query("SELECT DISTINCT driverId FROM pulse_queue WHERE createdAt < :before") suspend fun expiredOwners(before: Long): List<String>
    @Query("SELECT COUNT(*) FROM pulse_queue") suspend fun count(): Int
    @Query("SELECT COUNT(*) FROM pulse_queue WHERE driverId = :driverId") suspend fun countFor(driverId: String): Int
    @Query("SELECT * FROM pulse_queue WHERE driverId = :driverId AND quarantineReason IS NULL ORDER BY createdAt, batchId LIMIT :limit") suspend fun pending(driverId: String, limit: Int): List<PulseQueueEntity>
    @Query("DELETE FROM pulse_queue WHERE batchId = :batchId AND driverId = :driverId") suspend fun acknowledge(batchId: String, driverId: String)
    @Query("UPDATE pulse_queue SET quarantineReason = :reason WHERE batchId = :batchId AND driverId = :driverId") suspend fun quarantine(batchId: String, driverId: String, reason: String)
    @Query("DELETE FROM pulse_queue WHERE driverId = :driverId") suspend fun deleteFor(driverId: String)
    @Query("DELETE FROM pulse_queue WHERE driverId = :driverId AND createdAt < :before") suspend fun expire(driverId: String, before: Long): Int
}

@Dao interface DriverStateDao { @Query("SELECT * FROM driver_state WHERE id = 'current'") suspend fun current(): DriverStateEntity?; @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun save(state: DriverStateEntity) }
@Dao interface RideDao { @Query("SELECT * FROM ride_candidates ORDER BY createdAt DESC") suspend fun all(): List<RideEntity>; @Query("SELECT * FROM ride_candidates WHERE id = :id") suspend fun get(id: String): RideEntity?; @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun save(ride: RideEntity); @Insert(onConflict = OnConflictStrategy.IGNORE) suspend fun addEvent(event: RideEventEntity); @Query("SELECT * FROM ride_events WHERE synced = 0 AND driverId = :driverId AND quarantineReason IS NULL LIMIT :limit") suspend fun pendingEvents(driverId: String, limit: Int): List<RideEventEntity>; @Query("UPDATE ride_events SET synced = 1 WHERE eventId IN (:ids)") suspend fun markEventsSynced(ids: List<String>); @Query("UPDATE ride_events SET quarantineReason = :reason WHERE eventId IN (:ids) AND synced = 0") suspend fun quarantineEvents(ids: List<String>, reason: String); @Query("SELECT * FROM ride_events WHERE quarantineReason IS NOT NULL ORDER BY timestamp") suspend fun quarantinedEvents(): List<RideEventEntity> }
@Dao interface LocationDao { @Insert(onConflict = OnConflictStrategy.IGNORE) suspend fun add(sample: LocationEntity); @Query("SELECT * FROM ride_locations WHERE synced = 0 AND driverId = :driverId AND quarantineReason IS NULL LIMIT :limit") suspend fun pending(driverId: String, limit: Int): List<LocationEntity>; @Query("UPDATE ride_locations SET synced = 1 WHERE id IN (:ids)") suspend fun markSynced(ids: List<String>); @Query("DELETE FROM ride_locations WHERE synced = 0 AND driverId IS NOT NULL AND quarantineReason IS NULL") suspend fun discardUnsent(); @Query("SELECT * FROM ride_locations WHERE quarantineReason IS NOT NULL ORDER BY timestamp") suspend fun quarantined(): List<LocationEntity> }
@Dao interface ProofDao { @Insert(onConflict = OnConflictStrategy.IGNORE) suspend fun add(proof: ProofEntity); @Query("SELECT * FROM proof_of_play WHERE synced = 0 LIMIT :limit") suspend fun pending(limit: Int): List<ProofEntity>; @Query("UPDATE proof_of_play SET synced = 1 WHERE proofId IN (:ids)") suspend fun markSynced(ids: List<String>) }
@Dao interface DutyLocationDao { @Insert(onConflict = OnConflictStrategy.IGNORE) suspend fun add(sample: DutyLocationEntity); @Query("SELECT * FROM duty_locations WHERE synced = 0 AND rejectedReason IS NULL ORDER BY timestamp ASC LIMIT :limit") suspend fun pending(limit: Int): List<DutyLocationEntity>; @Query("SELECT dutySessionId FROM duty_locations WHERE synced = 0 AND rejectedReason IS NULL GROUP BY dutySessionId ORDER BY MIN(timestamp)") suspend fun pendingSessions(): List<String>; @Query("SELECT * FROM duty_locations WHERE synced = 0 AND rejectedReason IS NULL AND dutySessionId = :session ORDER BY timestamp ASC LIMIT :limit") suspend fun pendingFor(session: String, limit: Int): List<DutyLocationEntity>; @Query("UPDATE duty_locations SET rejectedReason = :reason WHERE id IN (:ids)") suspend fun reject(ids: List<String>, reason: String); @Query("UPDATE duty_locations SET synced = 1 WHERE id IN (:ids)") suspend fun markSynced(ids: List<String>); @Query("DELETE FROM duty_locations WHERE synced = 0") suspend fun discardUnsent() }
@Dao interface LedgerDao { @Query("SELECT * FROM earning_entries WHERE driverId = :driverId ORDER BY createdAt DESC") suspend fun entries(driverId: String): List<LedgerEntity>; @Insert(onConflict = OnConflictStrategy.IGNORE) suspend fun add(entry: LedgerEntity) }

@Database(entities = [DriverStateEntity::class, VehicleEntity::class, DisplayBindingEntity::class, RideEntity::class, RideEventEntity::class, LocationEntity::class, ProofEntity::class, LedgerEntity::class, DutyLocationEntity::class, PulseQueueEntity::class], version = 9, exportSchema = false)
abstract class DriverDatabase : RoomDatabase() { abstract fun driverState(): DriverStateDao; abstract fun rides(): RideDao; abstract fun locations(): LocationDao; abstract fun proofs(): ProofDao; abstract fun ledger(): LedgerDao; abstract fun dutyLocations(): DutyLocationDao; abstract fun pulse(): PulseDao
    companion object { @Volatile private var instance: DriverDatabase? = null; fun get(context: Context) = instance ?: synchronized(this) { instance ?: Room.databaseBuilder(context, DriverDatabase::class.java, "ooro-driver.db").addMigrations(MIGRATION_1_2, MIGRATION_2_3, MIGRATION_3_4, MIGRATION_4_5, MIGRATION_5_6, MIGRATION_6_7, MIGRATION_7_8, MIGRATION_8_9).build().also { instance = it } }; private val MIGRATION_3_4 = object : Migration(3, 4) { override fun migrate(db: androidx.sqlite.db.SupportSQLiteDatabase) { db.execSQL("ALTER TABLE duty_locations ADD COLUMN rejectedReason TEXT") } }; private val MIGRATION_1_2 = object : Migration(1, 2) { override fun migrate(db: androidx.sqlite.db.SupportSQLiteDatabase) { db.execSQL("ALTER TABLE ride_events ADD COLUMN sourcePackage TEXT"); db.execSQL("ALTER TABLE ride_events ADD COLUMN evidence TEXT NOT NULL DEFAULT 'UNKNOWN'"); db.execSQL("ALTER TABLE ride_events ADD COLUMN diagnosticCode TEXT") } }; private val MIGRATION_2_3 = object : Migration(2, 3) { override fun migrate(db: androidx.sqlite.db.SupportSQLiteDatabase) { db.execSQL("CREATE TABLE IF NOT EXISTS duty_locations (id TEXT NOT NULL, dutySessionId TEXT NOT NULL, timestamp TEXT NOT NULL, latitude REAL NOT NULL, longitude REAL NOT NULL, accuracyMeters REAL NOT NULL, speedMps REAL, bearing REAL, synced INTEGER NOT NULL, PRIMARY KEY(id))") } } }
}

/** Existing observations remain raw duty telemetry; epoch metadata is nullable for legacy rows. */
internal val MIGRATION_8_9 = object : Migration(8, 9) {
    override fun migrate(db: androidx.sqlite.db.SupportSQLiteDatabase) {
        db.execSQL("ALTER TABLE duty_locations ADD COLUMN assignmentEpoch TEXT")
        db.execSQL("ALTER TABLE duty_locations ADD COLUMN source TEXT NOT NULL DEFAULT 'UNKNOWN'")
    }
}

/**
 * Queued ride rows are uploaded only for the driver who captured them. Rows from before this column
 * cannot be attributed (the profile on the phone is written during onboarding only), so they stay on
 * the phone rather than risk paying the wrong person.
 */
internal val MIGRATION_4_5 = object : Migration(4, 5) {
    override fun migrate(db: androidx.sqlite.db.SupportSQLiteDatabase) {
        for (table in listOf("ride_events", "ride_locations")) {
            db.execSQL("ALTER TABLE $table ADD COLUMN driverId TEXT")
        }
    }
}

/** Preserve legacy evidence without guessing an owner from the driver currently using the phone. */
internal val MIGRATION_5_6 = object : Migration(5, 6) {
    override fun migrate(db: androidx.sqlite.db.SupportSQLiteDatabase) {
        for (table in listOf("ride_events", "ride_locations")) {
            db.execSQL("ALTER TABLE $table ADD COLUMN quarantineReason TEXT")
            db.execSQL("UPDATE $table SET quarantineReason = 'LEGACY_OWNER_UNKNOWN' WHERE driverId IS NULL AND synced = 0")
        }
    }
}

/** Additive migration leaves rides and financial evidence untouched. */
internal val MIGRATION_6_7 = object : Migration(6, 7) {
    override fun migrate(db: androidx.sqlite.db.SupportSQLiteDatabase) {
        db.execSQL("CREATE TABLE IF NOT EXISTS pulse_queue (batchId TEXT NOT NULL, eventId TEXT NOT NULL, driverId TEXT NOT NULL, payload TEXT NOT NULL, createdAt INTEGER NOT NULL, quarantineReason TEXT, PRIMARY KEY(batchId))")
    }
}

/** Assignment metadata is nullable for compatibility, but old pending events cannot be reattributed. */
internal val MIGRATION_7_8 = object : Migration(7, 8) {
    override fun migrate(db: androidx.sqlite.db.SupportSQLiteDatabase) {
        db.execSQL("ALTER TABLE ride_events ADD COLUMN dutySessionId TEXT")
        db.execSQL("ALTER TABLE ride_events ADD COLUMN assignmentEpoch TEXT")
        db.execSQL("UPDATE ride_events SET quarantineReason = 'LEGACY_ASSIGNMENT_UNKNOWN' WHERE synced = 0 AND quarantineReason IS NULL")
    }
}
