export type Booking = { id: string; accountId: string; organizationId: string; creativeId: string; status: string; startsAt: string; endsAt: string; latitude: number; longitude: number; radiusMeters: number; budgetPaise: string; spentPaise: string; pricePaise: number; createdAt: string };
export type Application = { accountId: string; organizationId: string; business: string; status: string };
export type Permit = { bookingId: string; manifestVersion?: number | null; displayId: string; eventId?: string | null; issuedAt: string; expiresAt: string; completedAt?: string | null; pricePaise: number };
export type Proof = { bookingId: string; plays: number; chargedPaise: string; screens: number; lastCompletedAt: string | null; reservedPaise: string };
export type Overview = {
  policy: { version: number; latitude: number; longitude: number; coverageMeters: number; radii: number[]; pricePaise: number } | null;
  applications: Application[];
  bookings: Booking[];
  deliveries: Permit[];
  organizations: { id: string; name: string }[];
  creatives: { id: string; fileName: string; status: string; durationSeconds: number | null }[];
  proof: Proof[];
  counts: { active: number; scheduled: number; paused: number; completed: number; pending: number; expired: number; rejected: number };
  totals: { bookings: number; applications: number; pendingApplications: number; budgetPaise: string; spentPaise: string };
  screens: { radiusCapable: number; online: number };
};
export type CampaignState = "ACTIVE" | "SCHEDULED" | "PAUSED" | "COMPLETED" | "PENDING" | "EXPIRED" | "REJECTED";
export const stateLabels: Record<CampaignState, string> = { ACTIVE: "Active", SCHEDULED: "Scheduled", PAUSED: "Paused", COMPLETED: "Completed", PENDING: "Pending review", EXPIRED: "Expired unreviewed", REJECTED: "Rejected" };

/** Exact rupee formatting of integer paise; BigInt avoids float rounding. */
export function money(paise: string | number) {
  let value = BigInt(paise);
  const sign = value < BigInt(0) ? "-" : "";
  if (sign) value = -value;
  return `${sign}₹${(value / BigInt(100)).toLocaleString("en-IN")}.${String(value % BigInt(100)).padStart(2, "0")}`;
}
export const remainingPaise = (b: { budgetPaise: string; spentPaise: string }) => String(BigInt(b.budgetPaise) - BigInt(b.spentPaise));
export const istTime = (value: string) => new Date(value).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
export const centre = (b: { latitude: number; longitude: number }) => `${b.latitude.toFixed(5)}, ${b.longitude.toFixed(5)}`;

export function campaignState(b: Booking, now = Date.now()): CampaignState {
  const ended = Date.parse(b.endsAt) <= now;
  if (b.status === "REJECTED") return "REJECTED";
  if (b.status === "PENDING") return ended ? "EXPIRED" : "PENDING";
  if (ended) return "COMPLETED";
  if (b.status === "PAUSED") return "PAUSED";
  return Date.parse(b.startsAt) > now ? "SCHEDULED" : "ACTIVE";
}

function metres(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
  const rad = Math.PI / 180;
  const h = Math.sin((a.latitude - b.latitude) * rad / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin((a.longitude - b.longitude) * rad / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(Math.min(1, h)));
}

/** Mirrors the campaign-level checks the API applies before issuing a permit. Wallet and screen checks happen per request. */
export function deliveryStatus(b: Booking, data: Overview, now = Date.now()): { label: string; detail: string } {
  const state = campaignState(b, now);
  if (state !== "ACTIVE" && state !== "SCHEDULED") return { label: "Not delivering", detail: `Campaign is ${stateLabels[state].toLowerCase()}.` };
  const { policy } = data;
  const proof = data.proof.find((p) => p.bookingId === b.id);
  const blocked = (detail: string) => ({ label: "Blocked", detail });
  if (!policy) return blocked("Radius policy is not configured on the API.");
  if (b.pricePaise !== policy.pricePaise) return blocked("Booked rate differs from the current policy rate.");
  if (!policy.radii.includes(b.radiusMeters) || metres(policy, b) + b.radiusMeters > policy.coverageMeters) return blocked("Target circle is outside approved coverage.");
  const business = data.applications.find((a) => a.accountId === b.accountId);
  if (business && business.status !== "APPROVED") return blocked("The business is not approved.");
  if (data.creatives.find((c) => c.id === b.creativeId)?.status !== "APPROVED") return blocked("The creative is not approved.");
  if (BigInt(remainingPaise(b)) - BigInt(proof?.reservedPaise ?? 0) < BigInt(b.pricePaise)) return blocked("Remaining budget cannot fund another play.");
  if (state === "SCHEDULED") return { label: "Scheduled", detail: `Starts ${istTime(b.startsAt)} IST.` };
  if (proof?.plays) return { label: "Plays recorded", detail: `Last accepted play ${istTime(proof.lastCompletedAt!)} IST.` };
  return { label: "Awaiting first play", detail: "No accepted playback yet. Delivery depends on an eligible screen inside the circle and wallet funds." };
}

export type Filters = { query: string; state: string; brand: string; centre: string };
export function filterCampaigns(data: Overview, filters: Filters, now = Date.now()) {
  const query = filters.query.trim().toLowerCase();
  return data.bookings.filter((b) => {
    if (filters.state && campaignState(b, now) !== filters.state) return false;
    if (filters.brand && b.organizationId !== filters.brand) return false;
    if (filters.centre && centre(b) !== filters.centre) return false;
    if (!query) return true;
    return [b.id, data.organizations.find((o) => o.id === b.organizationId)?.name, data.applications.find((a) => a.accountId === b.accountId)?.business, data.creatives.find((c) => c.id === b.creativeId)?.fileName]
      .some((value) => value?.toLowerCase().includes(query));
  });
}
