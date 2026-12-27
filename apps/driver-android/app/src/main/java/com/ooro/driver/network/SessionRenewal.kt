package com.ooro.driver.network

import com.ooro.driver.BuildConfig
import com.ooro.driver.data.SecureSessionStore
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** One renewal at a time for the whole process: a refresh token works only once. */
object SessionRenewal {
    @Volatile private var store: SecureSessionStore? = null
    private val lock = Mutex()
    fun install(sessions: SecureSessionStore) { store = sessions }

    suspend fun renew(rejected: String): Boolean = lock.withLock {
        val sessions = store ?: return false
        val current = sessions.get() ?: return false
        // Another request renewed while this one waited.
        if (current.accessToken != rejected) return true
        runCatching { sessions.save(HttpDriverApi(BuildConfig.API_BASE_URL, { false }) { null }.refreshSession(current)) }.isSuccess
    }
}
