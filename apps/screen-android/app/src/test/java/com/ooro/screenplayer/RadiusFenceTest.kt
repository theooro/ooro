package com.ooro.screenplayer

import org.junit.Assert.*
import org.junit.Test

class RadiusFenceTest {
    private val fence = RadiusFence(12.0, 77.0, 500.0, 30000, 20.0, 15.0)
    private val center = RadiusFix(12.0, 77.0, 5.0, 1000)
    @Test fun requiresFreshAccurateGnss() {
        assertFalse(fence.allows(null, 2000, true))
        assertFalse(fence.allows(center, 999, true))
        assertFalse(fence.allows(center, 31001, false))
        assertFalse(fence.allows(center.copy(accuracy = 22.0), 2000, false))
        assertTrue(fence.allows(center, 31000, true))
    }
    @Test fun marginOnlyDelaysEntryAndNeverExtendsThePaidArea() {
        val edge = center.copy(lat = 12.0044)
        assertTrue(fence.allows(edge, 2000, false))
        assertFalse(fence.allows(edge, 2000, true))
        assertFalse(fence.allows(center.copy(lat = 12.00446), 2000, false))
        assertFalse(fence.allows(center.copy(lat = 13.0), 2000, false))
    }
}
