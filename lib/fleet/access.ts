import { getDisplayConnectivity } from "@/apps/api/src/domain/display-health";
import { webOwnerEmail } from "@/lib/web-owner";
import { webPrisma } from "@/lib/web-prisma";

export async function resolveFleetAccess() {
  const email = await webOwnerEmail();
  if (!email) return { ok: false as const, status: 401 as const, message: "Sign in to access the fleet workspace." };
  const account = await webPrisma.webAccount.findUnique({ where: { email }, select: { id: true, name: true, accountType: true } });
  if (!account || account.accountType !== "NETWORK") return { ok: false as const, status: 403 as const, message: "A verified fleet account is required." };
  const membership = await webPrisma.fleetMembership.findUnique({ where: { accountId: account.id }, include: { organization: true } });
  if (!membership || membership.status !== "ACTIVE" || !["OWNER", "MANAGER"].includes(membership.role) || membership.organization.type !== "FLEET" || membership.organization.verificationStatus !== "VERIFIED") {
    return { ok: false as const, status: 403 as const, message: "Fleet access is available after OORO verifies your fleet and organization membership." };
  }
  return { ok: true as const, account, membership, organization: membership.organization };
}

export type FleetConnectivity = ReturnType<typeof getDisplayConnectivity>;

export function fleetScreenHealth(input: { lastHeartbeatAt: Date | null; lastLocationAt: Date | null; lastLocationAccuracy: number | null }, now = new Date()) {
  const futureHeartbeat = input.lastHeartbeatAt !== null && input.lastHeartbeatAt.getTime() > now.getTime();
  const connectivity = futureHeartbeat ? "OFFLINE" : getDisplayConnectivity(input.lastHeartbeatAt ?? undefined, now, Number(process.env.HEARTBEAT_ONLINE_SECONDS ?? 90), Number(process.env.HEARTBEAT_DEGRADED_SECONDS ?? 300));
  const locationAge = input.lastLocationAt ? now.getTime() - input.lastLocationAt.getTime() : null;
  const gpsState = locationAge === null ? "NOT_REPORTED" : locationAge < 0 ? "INVALID_TIMESTAMP" : locationAge <= 24 * 60 * 60_000 ? "RECENT" : "STALE";
  return {
    connectivity,
    lastSeenAt: futureHeartbeat ? null : input.lastHeartbeatAt?.toISOString() ?? null,
    connectionMessage: futureHeartbeat ? "The device reported a future-dated heartbeat." : null,
    gps: {
      state: gpsState,
      fixTime: gpsState === "INVALID_TIMESTAMP" ? null : input.lastLocationAt?.toISOString() ?? null,
      accuracyMeters: gpsState === "RECENT" ? input.lastLocationAccuracy : null,
      message: gpsState === "RECENT" ? null : gpsState === "STALE" ? "The last location fix is older than 24 hours." : gpsState === "INVALID_TIMESTAMP" ? "The device reported a future-dated location fix." : "No location fix has been reported.",
    },
  };
}
