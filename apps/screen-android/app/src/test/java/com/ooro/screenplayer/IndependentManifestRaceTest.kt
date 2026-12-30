package com.ooro.screenplayer

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.ooro.screenplayer.api.ManifestCodec
import com.ooro.screenplayer.data.ManifestEntity
import com.ooro.screenplayer.data.OoroDatabase
import com.ooro.screenplayer.model.CreativeType
import com.ooro.screenplayer.model.DeviceManifest
import com.ooro.screenplayer.model.ManifestItem
import java.time.Instant
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class)
class IndependentManifestRaceTest {
    private val db = Room.inMemoryDatabaseBuilder(ApplicationProvider.getApplicationContext<Context>(), OoroDatabase::class.java).allowMainThreadQueries().build()
    @After fun close() = db.close()
    private fun item(id: String) = ManifestItem(id, "campaign", "creative", CreativeType.IMAGE, "https://assets.invalid/$id", null, 10, 0, null, null, emptySet(), null, null)
    private fun manifest(time: Long, vararg ids: String) = DeviceManifest(time, "screen", "Asia/Kolkata", ids.map(::item), null, authenticatedServerTime = Instant.ofEpochMilli(time))
    private fun entity(manifest: DeviceManifest) = ManifestEntity(version = manifest.version, timezone = manifest.timezone, validUntil = null, json = ManifestCodec.encode(manifest), authorizationReceivedElapsedMillis = 5, authorizationBootCount = 2, authorizationDurationMillis = 900, authorizationScreenId = "screen", authorizationServerTimeUtcMillis = manifest.authenticatedServerTime!!.toEpochMilli())

    @Test fun withdrawalCannotBeUndoneByEarlierFetchWhileNewAssetsAreStaged() = runBlocking {
        val original = entity(manifest(1000, "keep", "withdrawn"))
        db.manifestDao().put(original)
        val olderInFlight = entity(manifest(2000, "keep", "withdrawn"))
        val withdrawal = manifest(3000, "keep", "new-slow-asset")
        revokeThenStage(db, original, null, withdrawal, {}) {
            assertEquals(listOf("keep"), ManifestCodec.parse(db.manifestDao().active()!!.json).items.map { it.id })
            assertFalse("older fetch must not revive a withdrawn ad", commitIfNewest(db, olderInFlight))
        }
    }
}
