package com.ooro.screenplayer

import android.os.Bundle
import com.ooro.screenplayer.location.LocationReporter
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment

@RunWith(RobolectricTestRunner::class)
class LocationReporterListenerTest {
    @Test fun providerChangesDoNotCrashTheLocationListener() {
        val reporter = LocationReporter(RuntimeEnvironment.getApplication())

        reporter.listener.onProviderDisabled("network")
        reporter.listener.onProviderEnabled("network")
        reporter.listener.onStatusChanged("network", 0, Bundle())
    }
}
