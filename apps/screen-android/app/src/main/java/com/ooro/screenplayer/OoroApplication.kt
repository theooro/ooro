package com.ooro.screenplayer

import android.app.Application
import android.net.ConnectivityManager
import android.net.Network
import androidx.work.*
import com.ooro.screenplayer.sync.SyncWorker
import com.ooro.screenplayer.sync.ProofSyncScheduler
import java.util.concurrent.TimeUnit

class OoroApplication : Application(), Configuration.Provider {
    override val workManagerConfiguration: Configuration
        get() = Configuration.Builder().setMinimumLoggingLevel(android.util.Log.INFO).build()

    override fun onCreate() {
        super.onCreate()
        val work = WorkManager.getInstance(this)
        val constraints = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()
        val request = PeriodicWorkRequestBuilder<SyncWorker>(BuildConfig.HEARTBEAT_INTERVAL_MINUTES.toLong(), TimeUnit.MINUTES)
            .setConstraints(constraints)
            .setInputData(androidx.work.workDataOf(SyncWorker.SCHEDULED_HEARTBEAT to true))
            .build()
        work.enqueueUniquePeriodicWork("ooro-heartbeat", ExistingPeriodicWorkPolicy.UPDATE, request)
        ProofSyncScheduler.cancelLegacy(this)
        // Power often returns to many vehicles at once, so history waits behind the schedule.
        ProofSyncScheduler.enqueue(this, "application-start", recoveryProofDelayMillis())
        val cm = getSystemService(ConnectivityManager::class.java)
        cm.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
            private var lastRecovery = 0L
            override fun onAvailable(network: Network) {
                if (System.currentTimeMillis() - lastRecovery < 30_000) return
                lastRecovery = System.currentTimeMillis()
                // The schedule is refreshed by the player screen, which spreads its own request.
                ProofSyncScheduler.enqueue(this@OoroApplication, "network-available", recoveryProofDelayMillis(), replacePending = true)
            }
        })
    }
}
