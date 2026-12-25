import { expect, test } from "@playwright/test";
import { reviewVerification, VerificationReviewError } from "../../lib/admin/review-verification";
import { canAdmin } from "../../apps/api/src/domain/admin-auth";
import { isVerificationStatus, type VerificationStatus } from "../../lib/verification-status";

const admin = { userId: "reviewer-fixture", role: "ADMIN" };
function store(status: VerificationStatus, organizationType = "AGENCY") {
  let row: Record<string, unknown> = { id: "request-fixture", organizationId: "organization-fixture", status, notes: null, metadata: null, requestedAt: new Date("2026-01-01"), reviewedAt: new Date("2026-01-02"), reviewerId: "ADMIN" };
  const effects: Record<string, Array<Record<string, unknown>>> = { history: [], organization: [], agency: [], membership: [], audit: [] };
  const effect = (name: string) => async ({ data }: { data: Record<string, unknown> }) => { effects[name].push(data); return data; };
  const tx = {
    verificationRequest: {
      findUnique: async ({ include }: { include?: unknown }) => include ? { ...row, organization: { id: "organization-fixture", type: organizationType, verificationStatus: status } } : { ...row },
      findUniqueOrThrow: async () => ({ ...row }),
      updateMany: async ({ where, data }: { where: { status: string }; data: Record<string, unknown> }) => {
        if (row.status !== where.status) return { count: 0 };
        row = { ...row, ...data }; return { count: 1 };
      },
      update: async ({ data }: { data: Record<string, unknown> }) => { row = { ...row, ...data }; return { ...row }; },
    },
    verificationHistory: { create: effect("history") }, organization: { update: effect("organization") },
    agencyProfile: { update: effect("agency") }, fleetMembership: { updateMany: effect("membership") }, auditLog: { create: effect("audit") },
  };
  return { tx: tx as unknown as Parameters<typeof reviewVerification>[0], effects, read: () => ({ ...row }) };
}

for (const status of ["PENDING_REVIEW", "NEEDS_INFORMATION", "REJECTED"] as const) {
  test(`approval from ${status} saves VERIFIED and the existing agency APPROVED state`, async () => {
    const db = store(status);
    const result = await reviewVerification(db.tx, { id: "request-fixture", status: "VERIFIED" }, admin);
    expect(result.status).toBe("VERIFIED");
    expect(db.effects.history).toHaveLength(1);
    expect(db.effects.history[0]).toMatchObject({ fromStatus: status, toStatus: "VERIFIED", reviewerId: admin.userId });
    expect(db.effects.organization[0]).toMatchObject({ verificationStatus: "VERIFIED", verifiedBy: admin.userId });
    expect(db.effects.agency).toEqual([{ applicationStatus: "APPROVED" }]);
  });
}

for (const organizationType of ["AGENCY", "FLEET"]) {
  test(`repeated ${organizationType} approval creates no duplicate history, activation, audit, or timestamps`, async () => {
    const db = store("PENDING_REVIEW", organizationType);
    const input = { id: "request-fixture", status: "VERIFIED" as const };
    const first = await reviewVerification(db.tx, input, admin);
    const effects = structuredClone(db.effects);
    const second = await reviewVerification(db.tx, input, admin);
    expect(second).toEqual(first);
    expect(db.effects).toEqual(effects);
    expect(db.effects.history).toHaveLength(1);
    if (organizationType === "FLEET") {
      expect(db.effects.membership).toEqual([{ status: "ACTIVE" }]);
      expect(db.effects.audit).toHaveLength(1);
    }
  });

  test(`concurrent ${organizationType} approval claims the status only once`, async () => {
    const db = store("PENDING_REVIEW", organizationType);
    const input = { id: "request-fixture", status: "VERIFIED" as const };
    const results = await Promise.all([reviewVerification(db.tx, input, admin), reviewVerification(db.tx, input, admin)]);
    expect(results.map(result => result.status)).toEqual(["VERIFIED", "VERIFIED"]);
    expect(db.effects.history).toHaveLength(1);
    expect(db.effects.organization).toHaveLength(1);
    expect(db.effects.agency).toHaveLength(organizationType === "AGENCY" ? 1 : 0);
    expect(db.effects.membership).toHaveLength(organizationType === "FLEET" ? 1 : 0);
    expect(db.effects.audit).toHaveLength(1);
    expect(db.effects.audit[0]).toMatchObject({ actorId: admin.userId, actorRole: admin.role });
  });
}

test("already VERIFIED approval is a no-op", async () => {
  const db = store("VERIFIED");
  const before = db.read();
  const result = await reviewVerification(db.tx, { id: "request-fixture", status: "VERIFIED" }, admin);
  expect(result).toEqual(before);
  expect(Object.values(db.effects).flat()).toHaveLength(0);
});

test("a concurrent different review is not silently overwritten by approval", async () => {
  const db = store("PENDING_REVIEW");
  db.tx.verificationRequest.updateMany = (async () => ({ count: 0 })) as typeof db.tx.verificationRequest.updateMany;
  await expect(reviewVerification(db.tx, { id: "request-fixture", status: "VERIFIED" }, admin)).rejects.toMatchObject({ code: "REVIEW_CONFLICT", status: 409 });
  expect(Object.values(db.effects).flat()).toHaveLength(0);
});

test("missing requests retain the existing 404 outcome", async () => {
  const db = store("PENDING_REVIEW");
  db.tx.verificationRequest.findUnique = (async () => null) as unknown as typeof db.tx.verificationRequest.findUnique;
  await expect(reviewVerification(db.tx, { id: "missing", status: "VERIFIED" }, admin)).rejects.toBeInstanceOf(VerificationReviewError);
  await expect(reviewVerification(db.tx, { id: "missing", status: "VERIFIED" }, admin)).rejects.toMatchObject({ status: 404 });
  expect(Object.values(db.effects).flat()).toHaveLength(0);
});

test("reasoned reconsideration and same-status notes remain supported", async () => {
  const db = store("VERIFIED", "FLEET");
  await reviewVerification(db.tx, { id: "request-fixture", status: "NEEDS_INFORMATION", notes: " Missing document " }, admin);
  expect(db.read()).toMatchObject({ status: "NEEDS_INFORMATION", notes: "Missing document" });
  expect(db.effects.membership).toEqual([{ status: "PENDING_REVIEW" }]);
  expect(db.effects.organization[0]).toMatchObject({ verificationStatus: "NEEDS_INFORMATION", verifiedAt: null, verifiedBy: null });
  await reviewVerification(db.tx, { id: "request-fixture", status: "NEEDS_INFORMATION", notes: "Updated request" }, admin);
  expect(db.read().notes).toBe("Updated request");
  await reviewVerification(db.tx, { id: "request-fixture", status: "REJECTED", notes: "Review reason" }, admin);
  expect(db.read()).toMatchObject({ status: "REJECTED", notes: "Review reason" });
});

test("application statuses and write access use the actual workflow, not the ride-risk model", () => {
  for (const status of ["PENDING_REVIEW", "NEEDS_INFORMATION", "VERIFIED", "REJECTED"]) expect(isVerificationStatus(status)).toBe(true);
  for (const status of ["APPROVED", "PENDING", "REVIEW", undefined]) expect(isVerificationStatus(status)).toBe(false);
  expect(canAdmin("OPERATIONS", "verification:read")).toBe(true);
  expect(canAdmin("OPERATIONS", "admin:write")).toBe(false);
  expect(canAdmin("ADMIN", "admin:write")).toBe(true);
  expect(canAdmin("SUPER_ADMIN", "admin:write")).toBe(true);
});
