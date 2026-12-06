package com.ooro.screenplayer

import androidx.test.core.app.ApplicationProvider
import com.ooro.screenplayer.model.CreativeType
import com.ooro.screenplayer.model.ManifestItem
import com.ooro.screenplayer.player.AssetManager
import com.ooro.screenplayer.player.sha256
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.File

@RunWith(RobolectricTestRunner::class)
class CachedAssetStartupTest {
    @Test fun validCachedAssetResolvesOfflineWithoutEnteringDownloadPath() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        val payload = "verified offline creative".toByteArray()
        val temporary = kotlin.io.path.createTempFile("ooro-cache-fixture", ".bin").toFile().apply { writeBytes(payload) }
        val checksum = sha256(temporary)
        temporary.delete()
        val item = ManifestItem(
            id = "item-offline", campaignId = "campaign-fixture", creativeId = "creative-fixture",
            type = CreativeType.VIDEO, url = "https://offline.invalid/asset.mp4", checksum = checksum,
            durationSeconds = 15, priority = 0, startAt = null, endAt = null, daysOfWeek = emptySet(),
            startTime = null, endTime = null, assetId = "asset-fixture",
        )
        val cached = File(context.filesDir, "creative-cache/${item.contentCacheName()}").apply {
            parentFile?.mkdirs()
            writeBytes(payload)
        }
        try {
            val manager = AssetManager(context)
            assertEquals(cached.absolutePath, manager.cachedVerifiedFile(item)?.absolutePath)
            assertTrue(manager.verifiedItemIds(listOf(item)).contains(item.id))
            assertNull(manager.cachedVerifiedFile(item.copy(checksum = "0".repeat(64))))
        } finally {
            cached.delete()
            File(context.filesDir, "creative-cache/.${item.contentCacheName()}.sha256").delete()
        }
    }
}
