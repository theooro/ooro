/** Only explicitly permitted non-secret fields enter a seven-day browser draft. */
export const DRAFT_TTL = 7 * 24 * 60 * 60 * 1000;
export function draftIsCurrent(at: unknown, now = Date.now()) {
  return typeof at === "number" && at <= now && now - at < DRAFT_TTL;
}
export function draftStrings(value: unknown, allowed: readonly string[]) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const record = value as Record<string, unknown>;
  return Object.fromEntries(allowed.flatMap(key => typeof record[key] === "string" ? [[key, record[key].slice(0, 4000)]] : []));
}
