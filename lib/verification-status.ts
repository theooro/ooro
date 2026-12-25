// Organization application review uses VERIFIED as its completed approval state.
// The ride-risk verification model in apps/api/src/domain/verification is separate.
export const verificationStatuses = ["PENDING_REVIEW", "NEEDS_INFORMATION", "VERIFIED", "REJECTED"] as const;
export type VerificationStatus = typeof verificationStatuses[number];

export function isVerificationStatus(value: unknown): value is VerificationStatus {
  return typeof value === "string" && verificationStatuses.some(status => status === value);
}
