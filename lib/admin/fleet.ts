import type { ConnectivityStatus } from "./types";

export const shortId = (id: string) => id.slice(-8);

export function connectivityCounts(memberIds: string[], screens: { id: string; connectivity: ConnectivityStatus }[]) {
  const members = screens.filter(screen => memberIds.includes(screen.id));
  const count = (value: ConnectivityStatus) => members.filter(screen => screen.connectivity === value).length;
  return { total: members.length, online: count("ONLINE"), stale: count("STALE"), offline: count("OFFLINE"), neverConnected: count("NEVER_CONNECTED") };
}

type Assignment = { driverId: string; vehicleId: string };
export function vehiclePeople(vehicle: { id: string; driverId?: string }, data: { drivers: { id: string; user?: { name?: string | null } | null }[]; accesses: Assignment[]; shifts: Assignment[] }) {
  const name = (id: string) => data.drivers.find(driver => driver.id === id)?.user?.name || `Driver ${shortId(id)}`;
  const relief = data.accesses.filter(row => row.vehicleId === vehicle.id && row.driverId !== vehicle.driverId).map(row => row.driverId);
  const shift = data.shifts.find(row => row.vehicleId === vehicle.id);
  return { registered: vehicle.driverId ? name(vehicle.driverId) : null, relief: [...new Set(relief)].map(name), shiftHolder: shift ? name(shift.driverId) : null };
}

export class AdminRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) { super(message); }
  get denied() { return this.status === 401 || this.status === 403; }
}

/** JSON call to an admin proxy. MFA step-up is handled by AdminStepUp, which wraps fetch. */
export async function adminRequest<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, body === undefined ? { cache: "no-store" } : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const payload = await response.json().catch(() => null);
  if (response.ok) return payload?.data as T;
  const denied = response.status === 401 || response.status === 403;
  const message = denied ? (response.status === 401 ? "Your admin session has expired. Sign in again." : payload?.error?.code === "MFA_REAUTH_REQUIRED" ? "Confirm your authenticator code to continue." : "Your role does not include this action.") : payload?.error?.message || "The request could not be completed.";
  throw new AdminRequestError(`${message}${payload?.requestId ? ` (request ${payload.requestId})` : ""}`, response.status, payload?.error?.code);
}
