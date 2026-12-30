export const fleetRequestKinds = ["INSTALLATION", "ONBOARDING", "ISSUE"] as const;
export const fleetRequestTransitions: Record<string, readonly string[]> = {
  SUBMITTED: ["UNDER_REVIEW"], UNDER_REVIEW: ["APPROVED", "REJECTED"],
  APPROVED: ["SCHEDULED"], SCHEDULED: ["COMPLETED"], REJECTED: [], COMPLETED: [],
};
export function fleetRequestCanTransition(from: string, to: string) { return fleetRequestTransitions[from]?.includes(to) ?? false; }
