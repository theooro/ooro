import type { Prisma } from "@prisma/client";
import { isDeepStrictEqual } from "node:util";
import { webPrisma } from "@/lib/web-prisma";
export class ApplicationError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
type Application = Record<string, string | boolean | string[]>;
type Input = { accountId: string; type: "BRAND" | "BUSINESS" | "AGENCY" | "NETWORK"; application: Application; name: string; website?: string; phone?: string; agency?: Prisma.AgencyProfileUncheckedCreateWithoutOrganizationInput };
async function queue(tx: Prisma.TransactionClient, organizationId: string, metadata: Prisma.InputJsonObject) {
  const previous = await tx.verificationRequest.findFirst({ where: { organizationId }, orderBy: { requestedAt: "desc" } });
  if (previous?.status === "VERIFIED") throw new ApplicationError(409, "This application was approved while you were submitting. Refresh its status before changing approved details.");
  if (previous?.status === "PENDING_REVIEW" && isDeepStrictEqual(previous.metadata, metadata)) return previous;
  const data = { status: "PENDING_REVIEW", metadata, requestedAt: new Date(), reviewedAt: null, reviewerId: null, notes: null };
  if (previous) {
    const claimed = await tx.verificationRequest.updateMany({ where: { id: previous.id, status: previous.status, reviewedAt: previous.reviewedAt }, data });
    if (!claimed.count) throw new ApplicationError(409, "Your application was reviewed while you were submitting. Refresh its status before trying again.");
  }
  const row = previous ? await tx.verificationRequest.findUniqueOrThrow({ where: { id: previous.id } }) : await tx.verificationRequest.create({ data: { organizationId, ...data } });
  await tx.verificationHistory.create({ data: { verificationRequestId: row.id, fromStatus: previous?.status ?? "UNVERIFIED", toStatus: "PENDING_REVIEW", notes: "Application submitted for operator review" } });
  return row;
}
/** Serialize one account's submissions using its existing row. No new schema/idempotency table. */
export async function submitApplication(input: Input) {
  return webPrisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "WebAccount" WHERE "id" = ${input.accountId}::uuid FOR UPDATE`;
    const account = await tx.webAccount.findUniqueOrThrow({ where: { id: input.accountId } });
    if (account.accountType !== input.type) throw new ApplicationError(403, "This onboarding flow is not available for this account");
    const member = await tx.organizationMember.findFirst({ where: { userId: account.id, organization: { type: input.type } }, include: { organization: true } });
    if (member && member.role !== "OWNER") throw new ApplicationError(403, "Only the organization owner can submit this application.");
    const fleet = input.type === "NETWORK" ? await tx.fleetMembership.findUnique({ where: { accountId: account.id }, include: { organization: true } }) : null;
    const approvedNetwork = input.type === "NETWORK" && member?.organization.verificationStatus === "VERIFIED";
    if (member?.organization.verificationStatus === "VERIFIED" && (!approvedNetwork || (fleet?.organization.verificationStatus === "VERIFIED" && fleet.status === "ACTIVE"))) throw new ApplicationError(409, "Your organization is already approved. Contact OORO to change approved details.");
    const saved = account.onboardingData && typeof account.onboardingData === "object" && !Array.isArray(account.onboardingData) ? account.onboardingData : {};
    const unchanged = Object.entries(input.application).every(([key, value]) => isDeepStrictEqual(saved[key], value));
    const fleetNeedsFollowUp = fleet && ["NEEDS_INFORMATION", "REJECTED"].includes(fleet.organization.verificationStatus);
    if (member?.organization.verificationStatus === "PENDING_REVIEW" && account.onboardingStatus === "COMPLETED" && unchanged && !fleetNeedsFollowUp) return member.organization;
    const organization = member ? approvedNetwork ? member.organization : await tx.organization.update({ where: { id: member.organizationId }, data: { name: input.name, website: input.website || null, verificationStatus: "PENDING_REVIEW", verifiedAt: null, verifiedBy: null } }) : await tx.organization.create({ data: { name: input.name, type: input.type, website: input.website || null, domain: account.email.split("@")[1]?.toLowerCase(), verificationStatus: "PENDING_REVIEW", members: { create: { userId: account.id, role: "OWNER" } } } });
    const metadata = { applicantName: account.name, email: account.email, phone: input.phone ?? account.phone, ...input.application } as Prisma.InputJsonObject;
    if (!approvedNetwork) await queue(tx, organization.id, metadata);
    if (input.type === "AGENCY") {
      await tx.agencyProfile.upsert({ where: { organizationId: organization.id }, create: { organizationId: organization.id, applicationStatus: "APPLICATION_RECEIVED", salesStage: "NEW_LEAD", ...input.agency }, update: { applicationStatus: "APPLICATION_RECEIVED", ...input.agency } });
    }
    if (input.type === "NETWORK" && input.application.role === "FLEET_OPERATOR") {
      const fleetOrganization = fleet ? fleet.organization : await tx.organization.create({ data: { name: input.name, type: "FLEET", verificationStatus: "PENDING_REVIEW", fleetMemberships: { create: { accountId: account.id, role: "OWNER", status: "PENDING_REVIEW" } } } });
      if (fleetOrganization.verificationStatus !== "VERIFIED") {
        await tx.organization.update({ where: { id: fleetOrganization.id }, data: { name: input.name, verificationStatus: "PENDING_REVIEW", verifiedAt: null, verifiedBy: null } });
        await queue(tx, fleetOrganization.id, metadata);
      }
    }
    await tx.webAccount.update({ where: { id: account.id }, data: { ...(input.phone ? { phone: input.phone } : {}), onboardingStatus: "COMPLETED", onboardingStep: input.type === "NETWORK" ? 5 : 4, onboardingCompletedAt: account.onboardingCompletedAt ?? new Date(), onboardingData: { ...input.application, reviewStatus: organization.verificationStatus, ...(input.type === "NETWORK" ? { applicationSubmittedAt: new Date().toISOString() } : {}) } } });
    return organization;
  }, { timeout: 15000 });
}
