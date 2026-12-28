// LGD / Census import: districts, towns and villages.
//   tsx scripts/import-india-admin.ts <files.csv|json...> [--national] [--check]
import { readFileSync, writeFileSync, renameSync, mkdirSync } from "node:fs";
import { parse } from "csv-parse/sync";
import {
  slugify,
  units,
  type ImportRow,
} from "../src/data/seo/admin-hierarchy";

const args = process.argv.slice(2);
const files = args.filter((a) => !a.startsWith("--"));
if (!files.length)
  throw Error("Expected CSV or JSON file(s), optionally --national --check");
const clean = (key: string) => key.toLowerCase().replace(/[^a-z0-9]/g, "");
const stateAliases = new Map(
  Object.entries({
    "nct-of-delhi": "delhi",
    "jammu-kashmir": "jammu-and-kashmir",
    orissa: "odisha",
    "andaman-nicobar-islands": "andaman-and-nicobar-islands",
    "dadra-and-nagar-haveli": "dadra-and-nagar-haveli-and-daman-and-diu",
    "daman-and-diu": "dadra-and-nagar-haveli-and-daman-and-diu",
  }),
);
const districts = new Map<string, ImportRow>(),
  towns = new Map<string, ImportRow>(),
  villages = new Map<string, Map<string, ImportRow>>();
const codes = new Set<string>();
for (const file of files) {
  const data = readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  const rows: unknown = file.endsWith(".json")
    ? JSON.parse(data)
    : parse(data, { columns: true, trim: true, skip_empty_lines: true });
  if (!Array.isArray(rows) || !rows.length)
    throw Error("Expected nonempty row array in " + file);
  for (const [i, obj] of rows.entries()) {
    const fail = (reason: string): never => {
      throw Error(file + " row " + (i + 1) + ": " + reason);
    };
    if (!obj || typeof obj !== "object" || Array.isArray(obj))
      fail("invalid row");
    const fields = new Map(
      Object.entries(obj).map(([k, v]) => [clean(k), String(v ?? "").trim()]),
    );
    const get = (...keys: string[]) =>
      keys.map((k) => fields.get(clean(k))).find(Boolean) ?? "";
    const raw = slugify(
      get(
        "state",
        "stateName",
        "State Name (In English)",
        "state ut name",
      ).replaceAll("&", " and "),
    );
    const state = stateAliases.get(raw) ?? raw;
    if (units.get(state)?.level !== "STATE") fail("unknown state " + raw);
    const district = get(
      "district",
      "districtName",
      "District Name (In English)",
    );
    if (!slugify(district)) fail("district missing");
    const id = state + "-" + slugify(district);
    const town = get(
      "town",
      "townName",
      "townNameInEnglish",
      "urbanLocalBodyName",
      "nameOfTown",
    );
    const type = clean(
      get("level", "townType", "townStatus", "status", "class"),
    );
    const level =
      !town && (!type || type === "district")
        ? "DISTRICT"
        : ["ct", "census", "censustown", "towncensus"].includes(type)
          ? "TOWN_CENSUS"
          : [
                "st",
                "statutory",
                "statutorytown",
                "townstatutory",
                "mcorp",
                "m",
                "np",
                "npp",
                "cb",
              ].includes(type)
            ? "TOWN_STATUTORY"
            : fail("unknown town classification");
    const isTown = level !== "DISTRICT";
    if (isTown && !town) fail("town name missing");
    const village = get("village", "villageName", "Village Name (In English)", "nameOfVillage");
    if (village) {
      const code = get("villageCode", "villageLgdCode", "lgdCode");
      const census = get("censusCode", "Census 2011 Code", "villageCensusCode");
      const value = code || census;
      if (!/^\d+$/.test(value)) fail("village needs a numeric LGD or Census code");
      const key = "village/" + (code ? "lgd" : "census") + "/" + value;
      if (codes.has(key)) fail("invalid or duplicate code " + key);
      codes.add(key);
      if (!villages.has(id)) villages.set(id, new Map());
      const slug = id + "-village-" + (code ? "lgd-" : "census-") + value;
      villages.get(id)!.set(slug, { level: "VILLAGE", slug, name: village, parentSlug: id, lgdCode: code || undefined, censusCode: census || undefined });
      continue;
    }
    const lgdCode = get(
      "lgdCode",
      isTown ? "townLgdCode" : "districtCode",
      isTown ? "localBodyCode" : "districtLgdCode",
    );
    const censusCode = get(
      "censusCode",
      isTown ? "townCode" : "districtCensusCode",
      "Census 2011 Code",
    );
    if (!lgdCode && !censusCode) fail("missing LGD or Census code");
    for (const [kind, code] of [
      ["lgd", lgdCode],
      ["census", censusCode],
    ]) {
      if (!code) continue;
      const key = [isTown, kind, code].join("/");
      if (!/^\d+$/.test(code) || codes.has(key))
        fail("invalid or duplicate code " + key);
      codes.add(key);
    }
    const numeric = (field: string, min: number, max: number) => {
      const v = Number(get(field));
      if (!Number.isFinite(v) || v < min || v > max) fail("invalid " + field);
      return v;
    };
    const slug = isTown
      ? id + "-town-" + (lgdCode ? "lgd-" + lgdCode : "census-" + censusCode)
      : id;
    const target = isTown ? towns : districts;
    if (target.has(slug)) fail("duplicate " + slug);
    if (!!get("latitude") !== !!get("longitude"))
      fail("incomplete coordinates");
    const row: ImportRow = {
      level,
      name: town || district,
      slug,
      parentSlug: isTown ? id : state,
      lgdCode: lgdCode || undefined,
      censusCode: censusCode || undefined,
    };
    if (get("areaSqKm"))
      row.areaSqKm = numeric(
        "areaSqKm",
        Number.MIN_VALUE,
        Number.MAX_SAFE_INTEGER,
      );
    if (get("population")) {
      row.population = numeric("population", 0, Number.MAX_SAFE_INTEGER);
      if (!Number.isSafeInteger(row.population)) fail("invalid population");
    }
    if (get("latitude"))
      row.geo = {
        latitude: numeric("latitude", -90, 90),
        longitude: numeric("longitude", -180, 180),
      };
    target.set(slug, row);
  }
}
for (const id of [...[...towns.values()].map((t) => t.parentSlug!), ...villages.keys()]) {
  if (!districts.has(id)) {
    const district = units.get(id);
    if (
      !district ||
      district.level !== "DISTRICT" ||
      district.lgdCode ||
      district.censusCode
    )
      throw Error("Supply district record for " + id);
  }
}
const statutory = [...towns.values()].filter(
  (t) => t.level === "TOWN_STATUTORY",
).length;
console.log({
  districts: districts.size,
  towns: towns.size,
  statutory,
  census: towns.size - statutory,
  villages: [...villages.values()].reduce((n, rows) => n + rows.size, 0),
});
if (
  args.includes("--national") &&
  (districts.size !== 802 ||
    towns.size !== 7935 ||
    statutory !== 4041 ||
    new Set([...districts.values()].map((d) => d.parentSlug)).size !== 36)
)
  throw Error("National snapshot count mismatch");
function write(output: string, rows: unknown) {
  const tmp = output + "." + process.pid;
  writeFileSync(tmp, JSON.stringify(rows, null, 2) + "\n");
  renameSync(tmp, output);
}
if (!args.includes("--check")) {
  // A village-only run must not wipe the district and town snapshot.
  if (districts.size || towns.size)
    write("src/data/seo/india-import.json", [...districts.values(), ...towns.values()]);
  if (villages.size) mkdirSync("src/data/seo/india-villages", { recursive: true });
  for (const [district, rows] of villages)
    write(`src/data/seo/india-villages/${district}.json`, [...rows.values()].map(({ slug, name, lgdCode, censusCode }) => ({ slug, name, lgdCode, censusCode })));
}
