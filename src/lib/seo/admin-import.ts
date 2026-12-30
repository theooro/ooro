import { parse } from "csv-parse/sync";
import { z } from "zod";
import {
  buildTree,
  child,
  districtKey,
  levels,
  seedUnits,
  type AdminUnit,
  type Level,
} from "../../data/seo/admin-hierarchy";
type Source = "lgd" | "census";
type Row = Record<string, string>;
const normalize = (s: string) =>
  s.toLowerCase().replace(/in english|[^\p{L}\p{M}\p{N}]/gu, "");
const columns = z.record(
  z.string(),
  z.union([z.string(), z.number(), z.null(), z.array(z.string())]),
);
export function parseRows(text: string, json: boolean): Row[] {
  const data: unknown = json
    ? JSON.parse(text.replace(/^\uFEFF/, ""))
    : parse(text, {
        columns: (headers: string[]) => {
          const names = headers.map(normalize);
          if (new Set(names).size !== names.length)
            throw Error("Duplicate columns");
          return names;
        },
        bom: true,
        skip_empty_lines: true,
        trim: true,
      });
  const rows = z.array(columns).min(1).parse(data);
  return rows.map((record) =>
    Object.fromEntries(
      Object.entries(record).map(([key, val]) => [
        normalize(key),
        Array.isArray(val) ? val.join("|") : String(val ?? "").trim(),
      ]),
    ),
  );
}
function read(row: Row, ...keys: string[]) {
  return keys.map((k) => row[k]).find(Boolean) ?? "";
}
const split = (s: string) =>
  s
    .split("|")
    .map((x) => x.trim())
    .filter(Boolean);
const numeric = (s: string, int = true) => {
  const n = Number(s.replaceAll(",", ""));
  if (!Number.isFinite(n) || n < 0 || (int && !Number.isSafeInteger(n)))
    throw Error("Invalid measure: " + s);
  return n;
};
function infer(r: Row): Level {
  const t = read(
    r,
    "level",
    "statusoftown",
    "townstatus",
    "towntype",
    "classification",
    "civicstatus",
    "localbodytypename",
    "localbodytype",
    "urbanstatus",
  )
    .toUpperCase()
    .replace(/[.()]/g, "")
    .replace(/[- /]+/g, "_");
  if (t === "CT" || t === "CENSUS_TOWN") return "TOWN_CENSUS";
  if (
    [
      "ST",
      "STATUTORY",
      "STATUTORY_TOWN",
      "M",
      "M_CORP",
      "M_CORPN",
      "MUNICIPAL_CORPORATION_TOWN",
      "M_CORPORATION",
      "MC",
      "NP",
      "NPP",
      "NAGAR_PANCHAYAT",
      "MUNICIPALITY",
      "MUNICIPAL_COUNCIL",
      "CB",
      "TP",
      "MB",
      "NAC",
      "CANTONMENT_BOARD",
      "TOWN_PANCHAYAT",
    ].includes(t)
  )
    return "TOWN_STATUTORY";
  if (
    !t &&
    !read(r, "townname", "towncode", "localbodyname", "wardname", "wardcode") &&
    r.districtname
  )
    return "DISTRICT";
  const level = levels.find((v) => v === t);
  if (!level || level === "STATE" || level === "COUNTRY")
    throw Error("Unrecognised administrative level: " + t);
  return level;
}
const parents: Partial<Record<Level, Level[]>> = {
  DISTRICT: ["STATE"],
  TOWN_CENSUS: ["DISTRICT"],
  TOWN_STATUTORY: ["DISTRICT"],
  MUNICIPAL_CORPORATION: ["DISTRICT", "TOWN_STATUTORY"],
  ZONE: ["DISTRICT", "MUNICIPAL_CORPORATION", "ZONE", "TOWN_STATUTORY"],
  WARD: ["MUNICIPAL_CORPORATION", "ZONE", "TOWN_STATUTORY", "TOWN_CENSUS"],
  LOCALITY: [
    "ZONE",
    "WARD",
    "MUNICIPAL_CORPORATION",
    "TOWN_STATUTORY",
    "TOWN_CENSUS",
    "DISTRICT",
    "CORRIDOR",
  ],
  CORRIDOR: [
    "DISTRICT",
    "MUNICIPAL_CORPORATION",
    "TOWN_STATUTORY",
    "ZONE",
    "LOCALITY",
  ],
};
export function importRows(batches: { source: Source; rows: Row[] }[]) {
  const seeds = seedUnits(),
    all = new Map(seeds.map((x) => [x.slug, x])),
    output = new Map<string, AdminUnit>();
  const states = new Map<string, AdminUnit>();
  const keys = new Map<string, string>(),
    byName = new Map<string, string>();
  for (const u of seeds) {
    if (u.level === "STATE")
      for (const k of [u.name, u.slug, ...u.aliases])
        states.set(normalize(k), u);
    for (const name of [u.name, ...u.aliases])
      byName.set([u.parentSlug, u.level, normalize(name)].join(":"), u.slug);
  }
  for (const [alias, key] of Object.entries({
    orissa: "odisha",
    nctofdelhi: "delhi",
    andamannicobarislands: "andamanandnicobarislands",
    jammukashmir: "jammuandkashmir",
    dadraandnagarhaveli: "dadraandnagarhavelianddamananddiu",
    damananddiu: "dadraandnagarhavelianddamananddiu",
  }))
    states.set(alias, states.get(key)!);
  // Canonical slugs must be independent of input-file order.
  const pending = [...batches]
    .sort((a, b) => a.source.localeCompare(b.source))
    .flatMap(({ source, rows }) =>
      rows.map((r, i) => {
        const level = infer(r);
        const raw = read(r, "stateslug", "statename", "state", "stateutname");
        const state = states.get(normalize(raw));
        if (!state) throw Error("Unknown state at row " + (i + 2) + ": " + raw);
        if (read(r, "fleetstatus", "statusflag"))
          throw Error("Fleet status cannot be imported");
        const code = read(
          r,
          source + "code",
          "code",
          level === "DISTRICT"
            ? "districtcode"
            : level === "WARD"
              ? "wardcode"
              : level === "ZONE"
                ? "zonecode"
                : "towncode",
          "localbodycode",
          "townlocationcode",
          "locationcode",
          "towncode2011",
          "townvillagecode",
        );
        const name = read(
          r,
          "name",
          level === "DISTRICT"
            ? "districtname"
            : level === "WARD"
              ? "wardname"
              : level === "ZONE"
                ? "zonename"
                : "townname",
          "localbodyname",
          "nameoftown",
          "town",
          "nameoftheurbanagglomerationcitytown",
          "townvillagename",
        );
        if (!/^\d{1,18}$/.test(code) || !name || name.length > 160)
          throw Error("Missing or invalid name/code at row " + (i + 2));
        const key = [source, state.slug, level, code].join(":");
        if (keys.has(key)) throw Error("Duplicate source code " + key);
        keys.set(key, "");
        return { source, state, level, name, code, key, r };
      }),
    );
  let todo = pending;
  while (todo.length) {
    const next: typeof todo = [];
    for (const { source, state, level, name, code, key, r } of todo) {
      const prefix = source + ":" + state.slug + ":";
      const districtName = read(r, "districtname", "district");
      const district = r.districtcode
        ? keys.get(prefix + "DISTRICT:" + r.districtcode)
        : districtName
          ? districtKey(state.slug, districtName)
          : undefined;
      const hasParent = read(r, "parentslug", "parentcode");
      let parentSlug = level === "DISTRICT" ? state.slug : district;
      if (r.parentslug) parentSlug = r.parentslug;
      else if (r.parentcode)
        parentSlug = keys.get(
          prefix +
            (r.parentlevel || "DISTRICT").toUpperCase() +
            ":" +
            r.parentcode,
        );
      const parent = all.get(parentSlug ?? "");
      if (!parent) {
        next.push({ source, state, level, name, code, key, r });
        continue;
      }
      if (
        !parents[level]?.includes(parent.level) ||
        parent.stateSlug !== state.slug ||
        (hasParent &&
          level !== "DISTRICT" &&
          r.districtcode &&
          district !== parent.districtSlug)
      )
        throw Error("Conflicting parent for " + key);
      const nameKey = [parent.slug, level, normalize(name)].join(":");
      const target = byName.get(nameKey);
      // Same-name towns can share a district. Never collapse two distinct official identifiers.
      const match =
        target &&
        all.get(target)?.[source === "lgd" ? "lgdCode" : "censusCode"] &&
        level.startsWith("TOWN_")
          ? undefined
          : target;

      const slug =
        match ??
        (level === "DISTRICT"
          ? districtKey(state.slug, name)
          : [
              state.slug,
              level.toLowerCase().replaceAll("_", "-"),
              source,
              code,
            ].join("-"));
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug))
        throw Error("Use an English district name for " + key);
      if (!match && all.has(slug)) throw Error("Ambiguous slug for " + name);
      const prior = all.get(slug);
      const id = source === "lgd" ? "lgdCode" : "censusCode";
      if (prior?.[id])
        throw Error("Conflicting " + source + " codes for " + name);
      const u = { ...(prior ?? child(parent, level, slug, name)), [id]: code };
      if (
        r.districtname &&
        level !== "DISTRICT" &&
        district &&
        normalize(all.get(district)?.name ?? "") !== normalize(r.districtname)
      )
        throw Error("District name/code mismatch for " + key);
      if (r.population) u.population = numeric(r.population);
      if (r.areasqkm) u.areaSqKm = numeric(r.areasqkm, false);
      if (r.wardcount) u.wardCount = numeric(r.wardcount);
      if (r.wardnumber) u.wardNumber = numeric(r.wardnumber);
      if (r.latitude || r.longitude)
        u.coordinates = z
          .object({
            latitude: z.coerce.number().min(-90).max(90),
            longitude: z.coerce.number().min(-180).max(180),
          })
          .parse({
            latitude: r.latitude || undefined,
            longitude: r.longitude || undefined,
          });
      if (r.source) u.source = z.url({ protocol: /^https$/ }).parse(r.source);
      if (!prior || !seedsBySlug.has(slug) || !prior.commuterProfile) {
        if (r.commuterprofile) u.commuterProfile = r.commuterprofile;
        if (r.keylandmarks) u.keyLandmarks = split(r.keylandmarks);
        if (r.majorcorridors) u.majorCorridors = split(r.majorcorridors);
        if (r.demandevidence)
          u.demandEvidence = z
            .url({ protocol: /^https$/ })
            .parse(r.demandevidence);
        if (r.inventoryevidence)
          u.inventoryEvidence = z
            .url({ protocol: /^https$/ })
            .parse(r.inventoryevidence);
        if (r.nearbyslugs) u.nearbySlugs = split(r.nearbyslugs);
        if (r.aliases) u.aliases = split(r.aliases);
      }
      keys.set(key, slug);
      byName.set(nameKey, slug);
      all.set(slug, u);
      output.set(slug, u);
    }
    if (next.length === todo.length)
      throw Error("Missing or cyclic parent: " + next[0].key);
    todo = next;
  }
  const tree = buildTree([...all.values()]);
  for (const u of output.values())
    if (u.nearbySlugs.some((s) => !tree.bySlug.has(s)))
      throw Error("Unknown neighbour: " + u.slug);
  return [...output.values()].sort((a, b) => a.slug.localeCompare(b.slug));
}
const seedsBySlug = new Set(seedUnits().map((u) => u.slug));
