package com.ooro.screenplayer

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.ooro.screenplayer.api.ManifestCodec
import com.ooro.screenplayer.data.ManifestEntity
import com.ooro.screenplayer.data.OoroDatabase
import com.ooro.screenplayer.model.*
import java.time.Instant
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
class RevocationTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val db = Room.inMemoryDatabaseBuilder(context, OoroDatabase::class.java).allowMainThreadQueries().build()
    @After fun close() = db.close()

    private val end = Instant.parse("2026-12-29T00:00:00Z")
    private fun item(id: String, endAt: Instant? = null, remaining: Int? = null) = ManifestItem(id, "c", "cr", CreativeType.IMAGE, "https://assets.test/$id.png", null, 10, 0, null, endAt, emptySet(), null, null,
        deliveryQuota = DeliveryQuota("q-$id", 1, remaining, remaining == null))
    private fun manifest(vararg items: ManifestItem, sponsor: ManifestItem? = null, version: Long = 1) =
        DeviceManifest(version, "screen", "Asia/Kolkata", items.toList(), null, sponsoredItem = sponsor)
    private suspend fun stored(manifest: DeviceManifest) = ManifestEntity(version = manifest.version, timezone = manifest.timezone, validUntil = null, json = ManifestCodec.encode(manifest),
        authorizationReceivedElapsedMillis = 5, authorizationBootCount = 2, authorizationDurationMillis = 900, authorizationScreenId = "screen", authorizationServerTimeUtcMillis = 7).also { db.manifestDao().put(it) }
    private suspend fun storedIds() = ManifestCodec.parse(db.manifestDao().active()!!.json).let { m -> m.items.map { it.id } + listOfNotNull(m.sponsoredItem?.id) }

    @Test fun nothingWithdrawnLeavesThePlaylistAlone() {
        assertNull(withoutRevoked(manifest(item("a")), manifest(item("a"), item("b"), version = 2)))
    }

    @Test fun onlyWhatTheServerWithdrewOrNarrowedChanges() {
        val active = manifest(item("keep"), item("gone"), item("ends"), item("spent"), sponsor = item("sponsor"))
        val reduced = withoutRevoked(active, manifest(item("keep"), item("ends", endAt = end), item("spent", remaining = 0), item("new"), version = 2))!!
        assertEquals(listOf("keep", "ends"), reduced.items.map { it.id })
        assertEquals(end, reduced.items.last().endAt)
        assertNull(reduced.sponsoredItem)
        assertEquals("the screen has not applied the new revision yet", 1L, reduced.version)
    }

    @Test fun aWithdrawalIsStoredBeforeAnythingDownloadsAndSurvivesADeadDownload() = runBlocking {
        val previous = stored(manifest(item("keep"), item("gone")))
        var published: List<String>? = null
        var storedDuringDownload: List<String>? = null
        runCatching {
            revokeThenStage(db, previous, null, manifest(item("keep"), item("new"), version = 2), { published = it.items.map(ManifestItem::id) }) {
                storedDuringDownload = storedIds()
                error("process died mid-download")
            }
        }
        assertEquals(listOf("keep"), storedDuringDownload)
        assertEquals(listOf("keep"), published)
        assertEquals(listOf("keep"), storedIds())
        val after = db.manifestDao().active()!!
        assertEquals("the old authorization is neither lost nor extended", 900L, after.authorizationDurationMillis)
    }

    @Test fun aScreenStillShowingContentAnotherPathAlreadyRemovedFromStorageIsUpdated() = runBlocking {
        val previous = stored(manifest(item("keep")))
        var published: List<String>? = null
        revokeThenStage(db, previous, manifest(item("keep"), item("gone")), manifest(item("keep"), version = 2), { published = it.items.map(ManifestItem::id) }) {}
        assertEquals(listOf("keep"), published)
    }

    private suspend fun entity(manifest: DeviceManifest, serverTime: Long) = stored(manifest).copy(authorizationServerTimeUtcMillis = serverTime)

    /** A command refresh that fetched before a withdrawal can finish after it was applied. */
    @Test fun anOlderFetchNeverReplacesANewerPlaylist() = runBlocking {
        val stale = entity(manifest(item("keep"), item("withdrawn")), serverTime = 5)
        db.manifestDao().put(entity(manifest(item("keep"), version = 2), serverTime = 9))
        assertEquals(false, commitIfNewest(db, stale))
        assertEquals(listOf("keep"), storedIds())
        assertEquals(true, commitIfNewest(db, entity(manifest(item("next"), version = 3), serverTime = 9).also { db.manifestDao().put(it.copy(json = ManifestCodec.encode(manifest(item("keep"))))) }))
        assertEquals(listOf("next"), storedIds())
    }

    /** The copy read before a long download must not be written back over what arrived meanwhile. */
    @Test fun reducingThePlaylistStartsFromWhatIsStoredNow() = runBlocking {
        val readEarlier = stored(manifest(item("keep"), item("gone")))
        db.manifestDao().put(readEarlier.copy(json = ManifestCodec.encode(manifest(item("keep"), item("added"), version = 2)), authorizationServerTimeUtcMillis = 8))
        revokeThenStage(db, readEarlier, null, manifest(item("keep"), item("added"), version = 3), {}) {}
        assertEquals(listOf("keep", "added"), storedIds())
    }
}
