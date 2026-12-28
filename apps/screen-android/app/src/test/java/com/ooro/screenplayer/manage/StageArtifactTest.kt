package com.ooro.screenplayer.manage

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class StageArtifactTest {
    @get:Rule val folder = TemporaryFolder()
    private val valid: (File) -> Unit = { check(it.readText() == "apk") { "APK_SHA256_MISMATCH" } }

    @Test fun aFirstDownloadIsValidatedWhereItWasWritten() {
        val apk = File(folder.root, "a.apk"); val part = File(folder.root, "a.apk.part")
        assertEquals(apk, stageArtifact(apk, part, { it.writeText("apk") }, valid))
        assertEquals("apk", apk.readText()); assertFalse(part.exists())
    }

    @Test fun aStagedArtifactIsNotFetchedAgain() {
        val apk = File(folder.root, "a.apk").apply { writeText("apk") }
        stageArtifact(apk, File(folder.root, "a.apk.part"), { error("fetched again") }, valid)
    }

    @Test fun aBadDownloadNeverBecomesTheInstallableFile() {
        val apk = File(folder.root, "a.apk"); val part = File(folder.root, "a.apk.part")
        val failure = runCatching { stageArtifact(apk, part, { it.writeText("bad") }, valid) }.exceptionOrNull()
        assertTrue(failure is IllegalStateException); assertFalse(apk.exists())
    }
}
