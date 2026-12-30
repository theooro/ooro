package com.ooro.screenplayer

import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.ooro.screenplayer.player.QrLine
import com.ooro.screenplayer.player.qrFirstPlan
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class QrFirstPlanTest {
    private val density = Density(1f)
    private val title = QrLine("title", 12f, priority = 1)
    private val extra = QrLine("extra", 10f, priority = 2)
    private val sponsor = QrLine("Sponsored", 10f, priority = 0, required = true)

    @Test fun textGivesWayToTheCodeInPriorityOrder() {
        assertEquals(listOf(title, extra), qrFirstPlan(200.dp, 220.dp, density, listOf(title, extra))?.lines)
        assertEquals(listOf(title), qrFirstPlan(200.dp, 186.dp, density, listOf(title, extra))?.lines)
        assertTrue(qrFirstPlan(200.dp, 170.dp, density, listOf(title, extra))!!.lines.isEmpty())
    }

    @Test fun aSponsorDisclosureIsNeverDropped() {
        assertEquals(listOf(sponsor), qrFirstPlan(200.dp, 186.dp, density, listOf(title, sponsor))?.lines)
        assertNull("no room for code and disclosure", qrFirstPlan(170.dp, 170.dp, density, listOf(sponsor)))
    }

    @Test fun theLimitIsInPixelsNotPanelSize() {
        assertNull(qrFirstPlan(150.dp, 400.dp, density, emptyList()))
        assertNotNull("the same dp on a denser panel has the pixels", qrFirstPlan(150.dp, 400.dp, Density(1.5f), emptyList()))
    }
}
