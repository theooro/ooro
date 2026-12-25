import type { Prisma } from "@prisma/client";
import type { VerificationStatus } from "@/lib/verification-status";

export class VerificationReviewError extends Error {
  constructor(public readonly code: "NOT_FOUND" | "REVIEW_CONFLICT", public readonly status: 404 | 409, message: string) { super(message); }
}

// Called inside the existing transaction: the request and its side effects commit together.
export async function reviewVerification(
  tx: Prisma.TransactionClient,
  input: { id: string; status: VerificationStatus; notes?: string },
  admin: { userId: string; role: string },
) {
  const current = await tx.verificationRequest.findUnique({ where: { id: input.id }, include: { organization: true } });
  if (!current) throw new VerificationReviewError("NOT_FOUND", 404, "Verification request not found");
  const { organization, ...record } = current;
  if (current.status === input.status && (input.status === "VERIFIED" || (current.notes ?? "") === (input.notes?.trim() || ""))) return record;

  const now = new Date();
  const data = { status: input.status, reviewedAt: input.status === "PENDING_REVIEW" ? null : now, reviewerId: admin.userId, notes: input.notes?.trim() || null };
  let row;
  {
    // An atomic status comparison also protects concurrent approvals from two tabs.
    const claimed = await tx.verificationRequest.updateMany({ where: { id: input.id, status: current.status, reviewedAt: current.reviewedAt }, data });
    if (claimed.count === 0) {
      const latest = await tx.verificationRequest.findUnique({ where: { id: input.id } });
      if (latest?.status === input.status && (input.status === "VERIFIED" || (latest.notes ?? "") === (input.notes?.trim() || ""))) return latest;
      throw new VerificationReviewError("REVIEW_CONFLICT", 409, "This application changed during review. Refresh applications and review its current status.");
    }
    row = await tx.verificationRequest.findUniqueOrThrow({ where: { id: input.id } });
  }
  await tx.verificationHistory.create({ data: { verificationRequestId: input.id, fromStatus: current.status, toStatus: input.status, reviewerId: admin.userId, notes: input.notes?.trim() || null } });
  await tx.organization.update({ where: { id: current.organizationId }, data: { verificationStatus: input.status, verifiedAt: input.status === "VERIFIED" ? now : null, verifiedBy: input.status === "VERIFIED" ? admin.userId : null } });
  if (organization.type === "AGENCY") await tx.agencyProfile.update({ where: { organizationId: current.organizationId }, data: { applicationStatus: input.status === "VERIFIED" ? "APPROVED" : input.status } });
  if (organization.type === "FLEET") {
    await tx.fleetMembership.updateMany({ where: { organizationId: current.organizationId }, data: { status: input.status === "VERIFIED" ? "ACTIVE" : "PENDING_REVIEW" } });
  }
  await tx.auditLog.create({ data: { actorId: admin.userId, actorRole: admin.role, action: organization.type === "FLEET" ? "FLEET_ORGANIZATION_VERIFICATION_CHANGED" : "ORGANIZATION_VERIFICATION_CHANGED", entityType: "Organization", entityId: current.organizationId, before: { verificationStatus: organization.verificationStatus }, after: { verificationStatus: input.status } } });
  return row;
}
