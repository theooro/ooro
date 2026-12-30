package com.ooro.screenplayer

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.ooro.screenplayer.data.CredentialCipherPort
import com.ooro.screenplayer.data.DeviceStore
import com.ooro.screenplayer.model.*
import java.time.Instant
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class)
class ReviewGuardsTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private fun item(id: String, endAt: Instant? = null, remaining: Int? = null) = ManifestItem(id, "c", "cr", CreativeType.IMAGE, "https://assets.test/a.png", null, 10, 0, null, endAt, emptySet(), null, null,
        deliveryQuota = DeliveryQuota("q", 1, remaining, remaining == null))
    private fun manifest(vararg items: ManifestItem, sponsor: ManifestItem? = null) =
        DeviceManifest(1, "screen", "Asia/Kolkata", items.toList(), null, sponsoredItem = sponsor)

    @Test fun removingOrNarrowingAnyActivePlayIsARevocation() {
        val end = Instant.parse("2026-12-29T00:00:00Z")
        assertTrue("sponsor withdrawn", revokesContent(manifest(item("a"), sponsor = item("s")), manifest(item("a"), item("b"))))
        assertTrue("end brought forward", revokesContent(manifest(item("a")), manifest(item("a", endAt = end))))
        assertTrue("plays used up", revokesContent(manifest(item("a")), manifest(item("a", remaining = 0))))
        assertFalse(revokesContent(manifest(item("a", endAt = end), sponsor = item("s")), manifest(item("a", endAt = end), item("b"), sponsor = item("s"))))
        assertFalse(revokesContent(null, manifest(item("a"))))
    }

    @Test fun losingThePairingAlsoWithdrawsTechnicianAccess() {
        val grant = context.getSharedPreferences("technician_access_v1", Context.MODE_PRIVATE)
        grant.edit().putString("grant", "stored").commit()
        val cipher = object : CredentialCipherPort { override fun encrypt(value: String) = value; override fun decrypt(value: String) = value }
        DeviceStore(context, "review_guards_device", cipher).clear()
        assertEquals(emptyMap<String, Any>(), grant.all)
    }

    @Test fun aDebugBuildIsNotOpenUnlessSomeoneAsksForThat() {
        assertFalse(BuildConfig.TECHNICIAN_UNGATED)
    }
}
