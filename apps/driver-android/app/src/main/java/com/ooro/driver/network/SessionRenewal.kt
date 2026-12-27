package com.ooro.driver.network

import com.ooro.driver.BuildConfig
import com.ooro.driver.data.SecureSessionStore
import com.ooro.driver.data.Session
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** One renewal at a time for the whole process: a refresh token works only once. */
object SessionRenewal {
    @Volatile private var store: SecureSessionStore? = null
    private val lock = Mutex()
    fun install(sessions: SecureSessionStore) { store = sessions }

    enum class Outcome { RENEWED, OVER, UNAVAILABLE }

    suspend fun renew(rejected: String): Boolean = renew(rejected) { HttpDriverApi(BuildConfig.API_BASE_URL, { false }) { null }.refreshSession(it) } == Outcome.RENEWED

    suspend fun renew(rejected: String, refresh: suspend (Session) -> Session): Outcome = lock.withLock {
        val sessions = store ?: return Outcome.UNAVAILABLE
        val current = sessions.get() ?: return Outcome.OVER
        // Another request renewed while this one waited.
        if (current.accessToken != rejected) return Outcome.RENEWED
        try {
            sessions.save(refresh(current))
            Outcome.RENEWED
        } catch (answer: ApiException) {
            if (answer.status == 401) Outcome.OVER else Outcome.UNAVAILABLE
        } catch (failure: Exception) {
            if (failure is kotlinx.coroutines.CancellationException) throw failure
            Outcome.UNAVAILABLE
        }
    }
}
