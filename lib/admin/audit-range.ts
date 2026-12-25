export type AuditPreset = "all" | "today" | "yesterday" | "7d" | "30d" | "custom";

const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;
const istDay = (time: number) => new Date(time + IST_OFFSET_MS).toISOString().slice(0, 10);

/** From/To values for datetime-local inputs, expressed in IST. */
export function auditRange(preset: Exclude<AuditPreset, "custom">, now = new Date()) {
  if (preset === "all") return { from: "", to: "" };
  const end = preset === "yesterday" ? now.getTime() - DAY_MS : now.getTime();
  const days = preset === "7d" ? 7 : preset === "30d" ? 30 : 1;
  return { from: `${istDay(end - (days - 1) * DAY_MS)}T00:00`, to: `${istDay(end)}T23:59` };
}

export function istToIso(local: string, endOfMinute = false) {
  return new Date(new Date(`${local}:00+05:30`).getTime() + (endOfMinute ? 59_999 : 0)).toISOString();
}
