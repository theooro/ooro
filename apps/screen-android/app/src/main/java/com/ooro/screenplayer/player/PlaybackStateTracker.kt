package com.ooro.screenplayer.player

import com.ooro.screenplayer.model.PlaybackSession

class PlaybackStateTracker {
    private val sessions = mutableMapOf<String, PlaybackSession>()
    val current: PlaybackSession? get() = sessions["PRIMARY"]

    fun start(session: PlaybackSession): Boolean {
        if (sessions[session.slotId]?.itemId == session.itemId) return false
        sessions[session.slotId] = session
        return true
    }

    fun finish(itemId: String, slotId: String = "PRIMARY"): PlaybackSession? {
        val session = sessions[slotId]?.takeIf { it.itemId == itemId } ?: return null
        sessions.remove(slotId)
        return session
    }
}
