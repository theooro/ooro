package com.ooro.link

import org.json.JSONObject

/** A peer can carry a new lease, but only a fresh backend-signed grant for the same pair can renew it. */
object LinkLocationLeaseRenewal {
    data class Accepted(val token: String, val binding: LinkPeerBinding)

    /** Build the peer control message only from a fresh backend-signed grant for this exact peer. */
    fun message(token: String, authorization: LinkPeerAuthorization, current: LinkPeerBinding, now: Long): String? = runCatching {
        require(now >= 0 && token.toByteArray(Charsets.UTF_8).size in 1..8_192)
        val renewed = authorization.bootstrapForOrigin(token, current.assignmentEpoch, now, clockTrusted = true)
            ?: return null
        require(renewed.localKeyId == current.localKeyId && renewed.peerKeyId == current.peerKeyId)
        require(renewed.driverId == current.driverId && renewed.screenId == current.screenId)
        require(renewed.locationAuthorizationExpiresAt in (now + 1)..(now + 20_000))
        JSONObject().put("v", 1).put("type", "LINK_LOCATION_LEASE")
            .put("assignmentEpoch", current.assignmentEpoch).put("grant", token).toString()
    }.getOrNull()

    fun accept(message: String, authorization: LinkPeerAuthorization, current: LinkPeerBinding, now: Long): Accepted? = runCatching {
        require(now >= 0 && message.toByteArray(Charsets.UTF_8).size in 1..8_192)
        val body = JSONObject(message)
        require(body.keys().asSequence().toSet() == setOf("v", "type", "assignmentEpoch", "grant"))
        require(body.getInt("v") == 1 && body.getString("type") == "LINK_LOCATION_LEASE")
        val epoch = body.getString("assignmentEpoch")
        require(epoch == current.assignmentEpoch)
        val token = body.getString("grant")
        val renewed = authorization.bootstrapForOrigin(token, epoch, now, clockTrusted = true) ?: return null
        require(renewed.localKeyId == current.localKeyId && renewed.peerKeyId == current.peerKeyId)
        require(renewed.driverId == current.driverId && renewed.screenId == current.screenId)
        require(renewed.locationAuthorizationExpiresAt > now)
        Accepted(token, renewed)
    }.getOrNull()
}
