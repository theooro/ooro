package com.ooro.driver

import com.ooro.driver.duty.DriverLinkLocationPublisher
import com.ooro.link.LinkDriverLocation
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class LinkLocationProvenanceTest {
    @Test fun aFixKeepsTheNameOfTheProviderThatProducedIt() {
        assertEquals(LinkDriverLocation.Source.FUSED_HIGH_ACCURACY, DriverLinkLocationPublisher.linkSource("FUSED"))
        assertEquals(LinkDriverLocation.Source.ANDROID_GNSS, DriverLinkLocationPublisher.linkSource("NATIVE_GNSS"))
        assertNull(DriverLinkLocationPublisher.linkSource("SCREEN_NATIVE"))
    }
}
