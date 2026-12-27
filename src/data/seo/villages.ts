/**
 * Villages are too numerous to load into the in-memory hierarchy, so each
 * district keeps its own file, read on demand. Server only.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { units, type AdminUnit } from "./admin-hierarchy";

export interface VillageRow {
  slug: string;
  name: string;
  lgdCode?: string;
  censusCode?: string;
}
const cache = new Map<string, readonly VillageRow[]>();
export function villagesOf(districtSlug: string, root = process.cwd()): readonly VillageRow[] {
  // Only a known district may name a file.
  if (units.get(districtSlug)?.level !== "DISTRICT") return [];
  const file = join(root, "src/data/seo/india-villages", `${districtSlug}.json`);
  const cached = cache.get(file);
  if (cached) return cached;
  let rows: readonly VillageRow[] = [];
  try {
    rows = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  cache.set(file, rows);
  return rows;
}
/** Rebuilds the page model for /india/<district>-village-<lgd|census>-<code>. */
export function findVillage(slug: string, root?: string): AdminUnit | undefined {
  const match = /^([a-z0-9-]+)-village-(?:lgd|census)-\d+$/.exec(slug);
  const district = match && units.get(match[1]);
  if (!district) return undefined;
  const row = villagesOf(district.slug, root).find((v) => v.slug === slug);
  if (!row) return undefined;
  return {
    ...row,
    level: "VILLAGE",
    parentSlug: district.slug,
    stateSlug: district.stateSlug,
    districtSlug: district.slug,
    aliases: [],
    fleetStatus: "WAITLIST",
    commuterProfile: "",
    keyLandmarks: [],
    majorCorridors: [],
    nearbySlugs: [],
    path: "/india/" + slug,
    children: [],
  };
}
