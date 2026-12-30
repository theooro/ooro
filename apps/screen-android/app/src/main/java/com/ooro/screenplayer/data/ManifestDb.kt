package com.ooro.screenplayer.data

import android.content.Context
import androidx.room.*
import androidx.sqlite.db.SupportSQLiteDatabase
import androidx.room.migration.Migration

@Entity(tableName = "campaign_manifest") data class ManifestEntity(@PrimaryKey val id: String = "active", val version: Long, val timezone: String, val validUntil: String?, val json: String)
@Entity(tableName = "proof_of_play") data class ProofEntity(@PrimaryKey val eventId: String, val payload: String, val synced: Boolean = false, val createdAt: Long = System.currentTimeMillis())
@Entity(tableName = "app_error") data class ErrorEntity(@PrimaryKey(autoGenerate = true) val id: Long = 0, val message: String, val createdAt: Long = System.currentTimeMillis())
@Entity(tableName = "trusted_time_anchor") data class TrustedTimeAnchorEntity(
    @PrimaryKey val id: String = "active",
    val serverUtcMillis: Long,
    val elapsedRealtimeMillis: Long,
    val bootIdentity: String,
    val deviceId: String,
    val screenId: String,
    val createdAtUtcMillis: Long,
    val formatVersion: Int,
    val integritySha256: String,
)

@Dao interface ManifestDao { @Query("SELECT * FROM campaign_manifest WHERE id = 'active' LIMIT 1") suspend fun active(): ManifestEntity?; @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun put(entity: ManifestEntity) }
@Dao interface ProofDao { @Query("SELECT * FROM proof_of_play WHERE synced = 0 ORDER BY createdAt LIMIT :limit") suspend fun pending(limit: Int): List<ProofEntity>; @Insert(onConflict = OnConflictStrategy.IGNORE) suspend fun add(entity: ProofEntity); @Query("DELETE FROM proof_of_play WHERE eventId IN (:ids)") suspend fun delete(ids: List<String>); @Query("SELECT COUNT(*) FROM proof_of_play WHERE synced = 0") suspend fun pendingCount(): Int }
@Dao interface ErrorDao {
    @Insert suspend fun add(entity: ErrorEntity)
    @Query("SELECT message FROM app_error ORDER BY createdAt DESC LIMIT :limit") suspend fun recent(limit: Int): List<String>
    @Query("DELETE FROM app_error WHERE id NOT IN (SELECT id FROM app_error ORDER BY createdAt DESC LIMIT 20)") suspend fun prune()
}
@Dao interface TrustedTimeDao {
    @Query("SELECT * FROM trusted_time_anchor WHERE id = 'active' LIMIT 1") suspend fun active(): TrustedTimeAnchorEntity?
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun put(entity: TrustedTimeAnchorEntity)
}
@Database(entities = [ManifestEntity::class, ProofEntity::class, ErrorEntity::class, TrustedTimeAnchorEntity::class], version = 2, exportSchema = false)
abstract class OoroDatabase : RoomDatabase() {
    abstract fun manifestDao(): ManifestDao
    abstract fun proofDao(): ProofDao
    abstract fun errorDao(): ErrorDao
    abstract fun trustedTimeDao(): TrustedTimeDao
    companion object {
        val MIGRATION_1_2 = object : Migration(1, 2) {
            override fun migrate(database: SupportSQLiteDatabase) {
                database.execSQL("CREATE TABLE IF NOT EXISTS trusted_time_anchor (id TEXT NOT NULL, serverUtcMillis INTEGER NOT NULL, elapsedRealtimeMillis INTEGER NOT NULL, bootIdentity TEXT NOT NULL, deviceId TEXT NOT NULL, screenId TEXT NOT NULL, createdAtUtcMillis INTEGER NOT NULL, formatVersion INTEGER NOT NULL, integritySha256 TEXT NOT NULL, PRIMARY KEY(id))")
            }
        }
        @Volatile private var instance: OoroDatabase? = null
        fun get(context: Context) = instance ?: synchronized(this) {
            instance ?: Room.databaseBuilder(context, OoroDatabase::class.java, "ooro.db")
                .addMigrations(MIGRATION_1_2)
                .build().also { instance = it }
        }
    }
}

/** A newly accepted manifest and its authenticated time basis must survive as one commit. */
internal suspend fun OoroDatabase.commitAcceptedManifest(
    manifest: ManifestEntity,
    trustedTimeAnchor: TrustedTimeAnchorEntity,
) = withTransaction {
    manifestDao().put(manifest)
    trustedTimeDao().put(trustedTimeAnchor)
}
