export const fleetRequestStatuses = ["SUBMITTED", "UNDER_REVIEW", "APPROVED", "REJECTED", "SCHEDULED", "COMPLETED"] as const;
export type FleetRequestStatus = typeof fleetRequestStatuses[number];

const transitions: Record<FleetRequestStatus, readonly FleetRequestStatus[]> = {
  SUBMITTED: ["UNDER_REVIEW", "REJECTED"],
  UNDER_REVIEW: ["APPROVED", "REJECTED"],
  APPROVED: ["SCHEDULED", "COMPLETED"],
  REJECTED: [],
  SCHEDULED: ["COMPLETED"],
  COMPLETED: [],
};

export function canTransitionFleetRequest(from: string, to: string): to is FleetRequestStatus {
  return fleetRequestStatuses.includes(from as FleetRequestStatus) && transitions[from as FleetRequestStatus].includes(to as FleetRequestStatus);
}
