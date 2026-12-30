package com.ooro.driver.domain

/** Identity and assignment are captured before asynchronous Room work begins. */
data class RideEventOwnershipSnapshot(
    val driverId: String,
    val dutySessionId: String,
    val assignmentEpoch: String?,
)

fun snapshotRideEventOwnership(driverId: String?, dutySessionId: String?, assignmentEpoch: String?): RideEventOwnershipSnapshot? {
    val owner = driverId?.takeIf(String::isNotBlank) ?: return null
    val duty = dutySessionId?.takeIf(String::isNotBlank) ?: return null
    return RideEventOwnershipSnapshot(owner, duty, assignmentEpoch?.takeIf(String::isNotBlank))
}

/** The snapshot is an argument, so later logout, sign-in, or assignment changes cannot relabel it. */
suspend fun persistRideEventCapture(
    ownership: RideEventOwnershipSnapshot,
    saveRide: suspend () -> Unit,
    saveEvent: suspend (RideEventOwnershipSnapshot) -> Unit,
) {
    saveRide()
    saveEvent(ownership)
}
