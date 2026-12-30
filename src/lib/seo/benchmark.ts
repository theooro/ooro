import { costPerSession, cpm, OORO_AUTO_DAY_RATE, OORO_OPPORTUNITIES_PER_AUTO_DAY } from "./cpm";
/** Only figures read in the source itself; recheck it before editing. */
export const marketFigures = [
  { year: "2023", dooh: "7%" },
  { year: "2025", dooh: "18%" },
] as const;
export const marketSource = {
  label: "EY India press release on the FICCI-EY Media and Entertainment report, March 2026",
  url: "https://www.ey.com/en_in/newsroom/2026/03/india-s-media-and-entertainment-sector-grew-9-percent-to-inr-2-point-78-trillion-in-2025-driven-by-digital-and-live-experiences-ficci-ey-report",
};
export const costModel = [10, 16, OORO_OPPORTUNITIES_PER_AUTO_DAY].map((opportunities) => ({
  opportunities,
  perSession: costPerSession(OORO_AUTO_DAY_RATE, opportunities)!.toFixed(2),
  cpm: Math.round(cpm(OORO_AUTO_DAY_RATE, opportunities)!),
}));
