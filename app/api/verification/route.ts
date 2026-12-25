import { NextResponse } from "next/server";
import { webPrisma } from "@/lib/web-prisma";
import { webContext } from "@/lib/web-owner";
import { ensureBusinessReview } from "@/lib/ensure-business-review";
export const dynamic = "force-dynamic";
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
export async function GET() {
  const context = await webContext();
  if (!context) return json({ error: { message: "Sign in required" } }, 401);
  const organization = context.organization ?? (context.account.accountType === "BUSINESS" ? await ensureBusinessReview(context.account) : null);
  if (!organization) return json({ data: null });
  const request = await webPrisma.verificationRequest.findFirst({ where: { organizationId: organization.id }, include: { history: { orderBy: { createdAt: "asc" } } }, orderBy: { requestedAt: "desc" } });
  return json({ data: { organization, request } });
}
export async function POST(request: Request) {
  const context = await webContext();
  if (!context) return json({ error: { message: "Sign in required" } }, 401);
  if (!context.organization) return json({ error: { message: "Complete onboarding first" } }, 422);
  const body = await request.json().catch(() => null);
  const response = typeof body?.response === "string" ? body.response.trim() : "";
  if (!response || response.length > 4000) return json({ error: { message: "Add the requested information using at most 4,000 characters." } }, 422);
  const next = await webPrisma.$transaction(async tx => {
    const current = await tx.verificationRequest.findFirst({ where: { organizationId: context.organization!.id }, orderBy: { requestedAt: "desc" } });
    if (!current) return null;
    if (current.status === "PENDING_REVIEW" && current.notes === response) return current;
    if (!["NEEDS_INFORMATION", "REJECTED"].includes(current.status)) return null;
    const claimed = await tx.verificationRequest.updateMany({ where: { id: current.id, status: current.status, reviewedAt: current.reviewedAt }, data: { status: "PENDING_REVIEW", reviewedAt: null, reviewerId: null, notes: response } });
    if (!claimed.count) {
      const latest = await tx.verificationRequest.findUnique({ where: { id: current.id } });
      return latest?.status === "PENDING_REVIEW" && latest.notes === response ? latest : null;
    }
    await tx.verificationHistory.create({ data: { verificationRequestId: current.id, fromStatus: current.status, toStatus: "PENDING_REVIEW", notes: response } });
    await tx.organization.update({ where: { id: context.organization!.id }, data: { verificationStatus: "PENDING_REVIEW", verifiedAt: null, verifiedBy: null } });
    if (context.organization!.type === "AGENCY") await tx.agencyProfile.update({ where: { organizationId: context.organization!.id }, data: { applicationStatus: "PENDING_REVIEW" } });
    return tx.verificationRequest.findUniqueOrThrow({ where: { id: current.id } });
  });
  if (!next) return json({ error: { message: "This review has changed or does not need resubmission. Refresh its status before trying again." } }, 409);
  return json({ data: next });
}
