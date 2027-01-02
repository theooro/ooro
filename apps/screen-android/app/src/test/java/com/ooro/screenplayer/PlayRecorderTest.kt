package com.ooro.screenplayer

import android.database.sqlite.SQLiteFullException
import com.ooro.screenplayer.data.PlayRecorder
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class PlayRecorderTest {
    private val waits = mutableListOf<Long>()
    private val kept = mutableListOf<String>()
    private var full = true
    private fun save(id: String): suspend () -> Unit = { if (full) throw SQLiteFullException("disk is full"); kept += id }

    @Test fun aFullDiskHoldsNewPlaysAndReleasesThemAfterEveryRecordIsKeptOnceInOrder() = runBlocking {
        val room = CompletableDeferred<Unit>()
        lateinit var recorder: PlayRecorder
        coroutineScope {
            recorder = PlayRecorder(this, wait = { waits += it; if (waits.size == 10) room.await() })
            assertTrue(recorder.available.value)
            recorder.record(save("main")); recorder.record(save("sponsor"))
            repeat(50) { yield() }
            assertFalse("no further play may start", recorder.available.value)
            assertEquals(2, recorder.pending)
            assertEquals("one worker, slowing to once a minute", listOf(1_000L, 2_000L, 4_000L, 8_000L, 16_000L, 32_000L, 60_000L, 60_000L, 60_000L, 60_000L), waits)
            full = false; room.complete(Unit)
        }
        assertEquals(listOf("main", "sponsor"), kept)
        assertTrue("playback resumes by itself", recorder.available.value)
        assertEquals(0, recorder.pending)
    }

    @Test fun whatWaitsInMemoryIsBounded() = runBlocking {
        val room = CompletableDeferred<Unit>()
        coroutineScope {
            val recorder = PlayRecorder(this, wait = { room.await() })
            repeat(PlayRecorder.MAX_WAITING) { assertTrue(recorder.record(save("$it"))) }
            assertFalse(recorder.record(save("one too many")))
            full = false; room.complete(Unit)
        }
        assertEquals(PlayRecorder.MAX_WAITING, kept.size)
    }

    @Test fun aRefusedStartIsProbedEverMoreSlowlyUntilARealRecordIsKept() = runBlocking {
        var probes = 0
        val recorder = PlayRecorder(this, wait = { waits += it })
        repeat(3) {
            recorder.refused { probes += 1 }
            assertFalse(recorder.available.value)
            while (!recorder.available.value) yield()
        }
        assertEquals("a disk that holds a probe but no play cannot make it spin", listOf(1_000L, 2_000L, 4_000L), waits)
        assertEquals(3, probes)
        full = false
        recorder.record(save("play"))
        while (kept.isEmpty()) yield()
        recorder.refused { }
        while (!recorder.available.value) yield()
        assertEquals(1_000L, waits.last())
    }

    @Test fun aPlayOnScreenWhenTheDiskFillsIsRecordedInTheReservedSpace() = runBlocking {
        val file = java.io.File.createTempFile("reserve", null).apply { delete() }
        val reserve = com.ooro.screenplayer.data.ProofReserve(file, 200_000)
        val room = CompletableDeferred<Unit>()
        val blocked = java.io.File(file.path + "-dir")
        coroutineScope {
            val recorder = PlayRecorder(this, reserve, wait = { waits += it; room.await() })
            recorder.prepare()
            assertFalse("nothing starts before the space is held", recorder.available.value)
            while (!recorder.available.value) yield()
            assertEquals(200_000, file.length())
            // Full: a write works only in the space the reserve gives back, and the reserve cannot be taken again.
            recorder.record {
                if (file.exists()) throw SQLiteFullException("disk is full")
                kept += "finish"
                file.mkdirs(); java.io.File(file, "used").createNewFile()
            }
            while (waits.isEmpty()) yield()
            assertEquals("kept without waiting", listOf("finish"), kept)
            assertFalse("no new play without a reserve", recorder.available.value)
            file.deleteRecursively(); blocked.delete(); room.complete(Unit)
        }
        assertEquals(200_000, file.length())
        file.delete(); Unit
    }

    @Test fun aRecordThatCanNeverBeWrittenDoesNotHoldBackTheRest() = runBlocking {
        full = false
        coroutineScope {
            val recorder = PlayRecorder(this, wait = { waits += it })
            recorder.record { error("not a storage problem") }
            recorder.record(save("next"))
        }
        assertEquals(listOf("next"), kept)
        assertTrue(waits.isEmpty())
    }

    @Test fun onlyTheAdvertisementAlreadyOnScreenMayFinishWhilePlaysCannotBeRecorded() {
        val stored = setOf("a", "b")
        assertEquals(stored, playableAssetIds(stored, paused = false, recordable = true, showing = null))
        assertEquals(setOf("a"), playableAssetIds(stored, paused = false, recordable = false, showing = "a"))
        assertEquals(emptySet<String>(), playableAssetIds(stored, paused = false, recordable = false, showing = null))
        assertEquals(emptySet<String>(), playableAssetIds(stored, paused = true, recordable = true, showing = "a"))
    }
}
