import { NextResponse } from "next/server";
import { AdminAuthError, requireAdminPermission } from "@/lib/auth/backend-session";
import { webPrisma } from "@/lib/web-prisma";
import { isVerificationStatus } from "@/lib/verification-status";
import { reviewVerification, VerificationReviewError } from "@/lib/admin/review-verification";

const fail = (e: unknown, message: string) => {
  if (e instanceof VerificationReviewError) return NextResponse.json({ error: { code: e.code, message: e.message } }, { status: e.status });
  return NextResponse.json({ error: { code: "ADMIN_ERROR", message: e instanceof AdminAuthError ? "Admin access required" : message } }, { status: e instanceof AdminAuthError ? e.status : 500 });
};

export async function GET() {
  try {
    await requireAdminPermission("verification:read");
    return NextResponse.json({ data: await webPrisma.verificationRequest.findMany({ include: { organization: { include: { agencyProfile: true, members: { take: 1 } } }, history: { orderBy: { createdAt: "desc" }, take: 50 } }, orderBy: { requestedAt: "desc" } }) });
  } catch (e) { return fail(e, "Unable to load verification queue"); }
}

export async function PATCH(request: Request) {
  try {
    const admin = await requireAdminPermission("admin:write");
    const body = await request.json().catch(() => null) as { id?: string; status?: unknown; notes?: unknown } | null;
    if (!body || typeof body.id !== "string" || !body.id || !isVerificationStatus(body.status)) return NextResponse.json({ error: { code: "INVALID_REQUEST", message: "Verification id and valid status are required" } }, { status: 400 });
    if (["NEEDS_INFORMATION", "REJECTED"].includes(body.status) && (typeof body.notes !== "string" || !body.notes.trim())) return NextResponse.json({ error: { code: "NOTES_REQUIRED", message: "Add the reason or requested information before changing this status" } }, { status: 422 });
    const input = { id: body.id, status: body.status, notes: typeof body.notes === "string" ? body.notes.slice(0,4000) : undefined };
    const next = await webPrisma.$transaction(tx => reviewVerification(tx, input, admin));
    return NextResponse.json({ data: next });
  } catch (e) { return fail(e, "Unable to update verification"); }
}
