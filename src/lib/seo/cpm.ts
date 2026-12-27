/** Cost per thousand opportunities. Returns null when either input cannot support a ratio. */
export function cpm(cost: number, opportunities: number): number | null {
  if (!Number.isFinite(cost) || !Number.isFinite(opportunities) || cost < 0 || opportunities <= 0) return null;
  return (cost / opportunities) * 1000;
}
/** OORO's published Standard rate and planning benchmark (12 rides x 2 passengers). */
export const OORO_AUTO_DAY_RATE = 59;
export const OORO_OPPORTUNITIES_PER_AUTO_DAY = 24;
/** One passenger on one ride. The lead comparison figure; CPM is secondary. */
export const costPerSession = (cost: number, sessions: number): number | null => {
  const perThousand = cpm(cost, sessions);
  return perThousand === null ? null : perThousand / 1000;
};
