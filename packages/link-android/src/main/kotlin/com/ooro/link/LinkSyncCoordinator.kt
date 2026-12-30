package com.ooro.link

/** Backend credentials belong to the caller; a BLE peer never supplies HTTP destinations or headers. */
fun interface LinkDirectTransport { fun deliver(messages: List<String>): List<String> }

/**
 * Implementations must verify the server grant and peer identity before offering an opaque envelope.
 * A successful return means only a durable peer copy, never backend acceptance.
 */
fun interface AuthorizedLinkPeer { fun copyOpaqueMessage(message: String): Boolean }

/** Same bounded origin outbox is used through reconnects, direct delivery and an authorized relay. */
class LinkSyncCoordinator(
    private val outbox: LinkOutbox,
    private val verifier: LinkReceiptVerifier,
    private val direct: LinkDirectTransport,
    private val enabled: () -> Boolean = { false },
) {
    enum class State { DISABLED, IDLE, BACKEND_CONFIRMED, REVIEW_REQUIRED, PEER_COPY_PENDING, WAITING_FOR_NETWORK }
    data class Result(val state: State, val backendConfirmed: Int, val rejected: Int, val copiedToPeer: Int, val pending: Int)

    @Synchronized
    fun synchronize(now: Long, internetAvailable: Boolean, peer: AuthorizedLinkPeer? = null): Result {
        require(now >= 0)
        if (!enabled()) return Result(State.DISABLED, 0, 0, 0, 0)
        val pending = outbox.pending(now)
        if (pending.isEmpty()) return Result(State.IDLE, 0, 0, 0, 0)
        if (internetAvailable) {
            val receipts = runCatching { direct.deliver(pending.map { it.message }) }.getOrDefault(emptyList())
            receipts.take(20).forEach { outbox.acknowledge(it, verifier) }
        }
        // Re-read after receipts: direct and relay never manufacture a new event id or content.
        val remaining = outbox.pending(now)
        val history = outbox.history().associateBy { it.eventId }
        val confirmed = pending.count { history[it.eventId]?.state == LinkOutbox.State.ACCEPTED }
        val rejected = pending.count { history[it.eventId]?.state == LinkOutbox.State.QUARANTINED && history[it.eventId]?.receipt != null }
        var copied = 0
        if (peer != null) remaining.forEach { if (runCatching { peer.copyOpaqueMessage(it.message) }.getOrDefault(false)) copied++ }
        return Result(
            when {
                rejected > 0 -> State.REVIEW_REQUIRED
                remaining.isEmpty() && confirmed > 0 -> State.BACKEND_CONFIRMED
                copied > 0 -> State.PEER_COPY_PENDING
                else -> State.WAITING_FOR_NETWORK
            }, confirmed, rejected, copied, remaining.size,
        )
    }
}
