import { india, slugify } from "./india-geo-registry";
import { ooroCities } from "../../../components/marketing/city-data";
import { seedMetros } from "./metro-blueprints";
import imported from "./india-import.json";
export const levels = [
  "COUNTRY",
  "STATE",
  "DISTRICT",
  "MUNICIPAL_CORPORATION",
  "TOWN_STATUTORY",
  "TOWN_CENSUS",
  "ZONE",
  "WARD",
  "LOCALITY",
  "CORRIDOR",
] as const;
export type Level = (typeof levels)[number];
export interface AdminUnit {
  level: Level;
  parentSlug: string | null;
  stateSlug: string;
  districtSlug: string | null;
  slug: string;
  name: string;
  aliases: string[];
  areaSqKm?: number;
  wardCount?: number;
  population?: number;
  censusCode?: string;
  lgdCode?: string;
  fleetStatus: "VERIFIED_ACTIVE" | "ONBOARDING" | "WAITLIST";
  commuterProfile: string;
  keyLandmarks: string[];
  majorCorridors: string[];
  nearbySlugs: string[];
  path: string;
  metro?: string;
  planningGroup?: boolean;
  source?: string;
  coordinates?: { latitude: number; longitude: number };
  demandEvidence?: string;
  inventoryEvidence?: string;
  wardNumber?: number;
}
export interface Branch extends AdminUnit {
  children: Branch[];
}
export const activeMetros = new Set(["bengaluru", "hyderabad", "chennai"]);
type Details = Partial<
  Omit<
    AdminUnit,
    | "level"
    | "parentSlug"
    | "slug"
    | "stateSlug"
    | "districtSlug"
    | "name"
    | "fleetStatus"
  >
>;
export function child(
  parent: AdminUnit,
  level: Level,
  slug: string,
  name: string,
  extra: Details = {},
): AdminUnit {
  const stateSlug = level === "STATE" ? slug : parent.stateSlug;
  return {
    level,
    name,
    slug,
    stateSlug,
    parentSlug: parent.slug,
    districtSlug: level === "DISTRICT" ? slug : parent.districtSlug,
    metro: parent.metro,
    fleetStatus:
      level === "TOWN_STATUTORY" &&
      extra.metro &&
      activeMetros.has(extra.metro) &&
      slug === "metro-" + extra.metro
        ? "VERIFIED_ACTIVE"
        : "WAITLIST",
    path:
      "/ads-in/" +
      stateSlug +
      "/" +
      level.toLowerCase().replaceAll("_", "-") +
      "/" +
      slug,
    aliases: [],
    keyLandmarks: [],
    majorCorridors: [],
    nearbySlugs: [],
    commuterProfile: "",
    ...extra,
  };
}
export const districtKey = (state: string, name: string) =>
  state + "-" + slugify(name) + "-district";
export function seedUnits() {
  const root: AdminUnit = {
    level: "COUNTRY",
    slug: "india",
    name: "India",
    parentSlug: null,
    stateSlug: "",
    districtSlug: null,
    aliases: [],
    fleetStatus: "WAITLIST",
    commuterProfile: "",
    keyLandmarks: [],
    majorCorridors: [],
    nearbySlugs: [],
    path: "/commute-ads",
  };
  const items = [root];
  const districts = new Map<string, AdminUnit>();
  function district(state: AdminUnit, name: string) {
    const key = districtKey(state.slug, name);
    let unit = districts.get(key);
    if (!unit) {
      unit = child(state, "DISTRICT", key, name, {
        path: state.path + "/district/" + slugify(name),
      });
      items.push(unit);
      districts.set(key, unit);
    }
    return unit;
  }
  for (const s of india) {
    const state = child(root, "STATE", s.stateSlug, s.stateName, {
      path: s.path,
      aliases: [s.isoCode],
      majorCorridors: s.topTransitCorridors,
      keyLandmarks: [s.capital],
      nearbySlugs: s.nearbySlugs,
      commuterProfile: s.estimatedDailyCommuteProfile,
    });
    items.push(state);
    for (const m of s.markets) {
      const d = district(state, m.district);
      const coordinate = ooroCities.find((c) => c.id === m.slug);
      const market = child(
        d,
        m.slug === "delhi-ncr" ? "ZONE" : "TOWN_STATUTORY",
        "metro-" + m.slug,
        m.name,
        {
          path: m.path,
          metro: m.slug,
          planningGroup: m.slug === "delhi-ncr",
          aliases: [...(m.legacy?.aliases ?? [])],
          commuterProfile: m.profile + ". " + m.planningExample,
          majorCorridors: [m.corridor],
          keyLandmarks: m.corridor.split(" to "),
          ...(coordinate
            ? {
                coordinates: {
                  latitude: coordinate.latitude,
                  longitude: coordinate.longitude,
                },
              }
            : {}),
        },
      );
      items.push(market);
      const parents = seedMetros(
        items,
        market,
        d,
        (name) => district(state, name),
        child,
      );
      for (const a of m.areas) {
        const parent = parents.get(a.slug) ?? market;
        items.push(
          child(
            parent,
            a.slug === "omr-it-corridor" || a.slug === "sarjapur-road"
              ? "CORRIDOR"
              : "LOCALITY",
            m.slug + "-" + a.slug,
            a.name,
            {
              metro: m.slug,
              path: m.path + "/" + a.slug,
              aliases: [...a.aliases],
              commuterProfile: a.commuterProfile + " " + a.planningAdvice,
              majorCorridors: parent.majorCorridors.length
                ? parent.majorCorridors
                : [m.corridor],
              keyLandmarks: [...a.keyLandmarks],
              nearbySlugs: a.nearbyLocalitySlugs.map((x) =>
                m.slug === "delhi-ncr" && ["noida", "gurugram"].includes(x)
                  ? "metro-" + x
                  : m.slug + "-" + x,
              ),
            },
          ),
        );
      }
    }
  }
  return items;
}
export function buildTree(units: AdminUnit[]) {
  const bySlug = new Map<string, Branch>(),
    byPath = new Map<string, Branch>();
  for (const unit of units) {
    if (bySlug.has(unit.slug) || byPath.has(unit.path))
      throw Error("Duplicate unit " + unit.slug);
    if (
      unit.fleetStatus === "VERIFIED_ACTIVE" &&
      (!unit.metro ||
        !activeMetros.has(unit.metro) ||
        unit.slug !== "metro-" + unit.metro)
    )
      throw Error("Invalid fleet " + unit.slug);
    const branch = { ...unit, children: [] };
    bySlug.set(unit.slug, branch);
    byPath.set(unit.path, branch);
  }
  for (const b of bySlug.values()) {
    if (b.level === "COUNTRY" && b.slug === "india" && !b.parentSlug) continue;
    if (b.nearbySlugs.some((slug) => !bySlug.has(slug)))
      throw Error("Unresolved nearby area " + b.slug);
    const p = bySlug.get(b.parentSlug ?? "");
    if (
      !p ||
      (p.level !== "COUNTRY" && p.stateSlug !== b.stateSlug) ||
      (b.level !== "DISTRICT" && p.districtSlug !== b.districtSlug)
    )
      throw Error("Invalid parent for " + b.slug);
    p.children.push(b);
  }
  function lineage(unit: AdminUnit) {
    const chain: Branch[] = [];
    let cursor = bySlug.get(unit.slug);
    while (cursor) {
      if (chain.length > 15)
        throw Error("Cycle or excessive depth at " + unit.slug);
      chain.unshift(cursor);
      cursor = bySlug.get(cursor.parentSlug ?? "");
    }
    return chain;
  }
  const nodes = [...bySlug.values()];
  const metros = new Map<string, Branch[]>();
  for (const unit of nodes) {
    lineage(unit);
    if (unit.metro) {
      const list = metros.get(unit.metro) ?? [];
      list.push(unit);
      metros.set(unit.metro, list);
    }
  }
  function descendants(node: Branch): Branch[] {
    return node.children.flatMap((c) => [c, ...descendants(c)]);
  }
  function coverage(unit: Branch) {
    if (unit.slug === "metro-" + unit.metro && unit.metro)
      return [
        ...new Set([...descendants(unit), ...(metros.get(unit.metro) ?? [])]),
      ].filter((b) => b !== unit);
    return descendants(unit);
  }
  return { nodes, bySlug, byPath, lineage, coverage, descendants };
}
const seeds = seedUnits();
const updates = new Map((imported as AdminUnit[]).map((u) => [u.slug, u]));
export const admin = buildTree([
  ...seeds.filter((s) => !updates.has(s.slug)),
  ...updates.values(),
]);
export function briefParams(unit: AdminUnit) {
  const params = new URLSearchParams({
    state: unit.stateSlug,
    format: "mobility-dooh",
    unit: unit.slug,
  });
  if (unit.metro) params.set("city", unit.metro);
  for (const part of admin.lineage(unit)) {
    const key = (
      {
        DISTRICT: "district",
        MUNICIPAL_CORPORATION: "corporation",
        ZONE: "zone",
        WARD: "ward",
        LOCALITY: "locality",
        CORRIDOR: "locality",
        TOWN_CENSUS: "town",
        TOWN_STATUTORY: "town",
      } as Partial<Record<Level, string>>
    )[part.level];
    if (key)
      params.set(
        key,
        key === "locality" && part.metro
          ? part.slug.replace(part.metro + "-", "")
          : part.slug,
      );
  }
  return params;
}
