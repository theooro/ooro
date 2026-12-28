import { PLANNING_AUTO_DAY_RATE_RUPEES } from "../../../lib/campaign-policy";
/** Cost per thousand opportunities. Returns null when either input cannot support a ratio. */
export function cpm(cost: number, opportunities: number): number | null {
  if (!Number.isFinite(cost) || !Number.isFinite(opportunities) || cost < 0 || opportunities <= 0) return null;
  return (cost / opportunities) * 1000;
}
/** OORO's published Standard rate and planning benchmark (12 rides x 2 passengers). */
export const OORO_AUTO_DAY_RATE = PLANNING_AUTO_DAY_RATE_RUPEES;
export const OORO_OPPORTUNITIES_PER_AUTO_DAY = 24;
/** One passenger on one ride. The lead comparison figure; CPM is secondary. */
export const costPerSession = (cost: number, sessions: number): number | null => {
  const perThousand = cpm(cost, sessions);
  return perThousand === null ? null : perThousand / 1000;
};
export const OORO_COST_PER_SESSION = costPerSession(OORO_AUTO_DAY_RATE, OORO_OPPORTUNITIES_PER_AUTO_DAY)!.toFixed(2);
