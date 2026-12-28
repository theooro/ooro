import {
  cities,
  localities,
  cityPath,
  localityPath,
} from "./locations-registry";
import { plans } from "./state-plans";
import wards from "./bengaluru-wards.json";
import areas from "./chennai-ward-areas.json";
import { z } from "zod";
import reviews from "./admin-reviews.json";
import imported from "./india-import.json";

export interface AdminUnit {
  level:
    | "COUNTRY"
    | "STATE"
    | "DISTRICT"
    | "MUNICIPAL_CORPORATION"
    | "TOWN_STATUTORY"
    | "TOWN_CENSUS"
    | "VILLAGE"
    | "ZONE"
    | "WARD"
    | "LOCALITY"
    | "CORRIDOR";
  slug: string;
  name: string;
  parentSlug: string | null;
  stateSlug: string | null;
  districtSlug: string | null;
  aliases: readonly string[];
  areaSqKm?: number;
  wardCount?: number;
  population?: number;
  censusCode?: string;
  lgdCode?: string;
  fleetStatus: "VERIFIED_ACTIVE" | "ONBOARDING" | "WAITLIST";
  commuterProfile: string;
  keyLandmarks: readonly string[];
  majorCorridors: readonly string[];
  nearbySlugs: readonly string[];
  geo?: { latitude: number; longitude: number };
  demandEvidence?: string;
  inventoryEvidence?: string;
  path: string;
  metro?: string;
  children: AdminUnit[];
}
export type ImportRow = Pick<
  AdminUnit,
  | "slug"
  | "name"
  | "parentSlug"
  | "level"
  | "areaSqKm"
  | "population"
  | "lgdCode"
  | "censusCode"
  | "geo"
>;
export const units = new Map<string, AdminUnit>();
export const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
function add(
  level: AdminUnit["level"],
  slug: string,
  name: string,
  parentSlug: string | null,
  extra: Partial<AdminUnit> = {},
) {
  const p = parentSlug ? units.get(parentSlug) : undefined;
  if ((parentSlug && !p) || units.has(slug))
    throw Error("Invalid hierarchy " + slug + " under " + parentSlug);
  const u: AdminUnit = {
    level,
    slug,
    name,
    parentSlug,
    stateSlug: level === "STATE" ? slug : (p?.stateSlug ?? null),
    districtSlug: level === "DISTRICT" ? slug : (p?.districtSlug ?? null),
    aliases: [],
    keyLandmarks: [],
    majorCorridors: [],
    nearbySlugs: [],
    commuterProfile: "",
    children: [],
    path: "/india/" + slug,
    metro: p?.metro,
    fleetStatus: "WAITLIST",
    ...extra,
  };
  units.set(slug, u);
  p?.children.push(u);
  return u;
}
add("COUNTRY", "india", "India", null, { path: "/india" });
for (const [name, a, b, commuterProfile] of plans)
  add("STATE", slugify(name), name, "india", {
    commuterProfile,
    keyLandmarks: [a, b],
  });
for (const [state, names] of Object.entries({
  karnataka: ["Bengaluru Urban"],
  "tamil-nadu": ["Chennai", "Chengalpattu"],
  telangana: ["Hyderabad", "Ranga Reddy", "Medchal Malkajgiri"],
  maharashtra: ["Mumbai City", "Mumbai Suburban", "Pune"],
  delhi: ["New Delhi"],
  haryana: ["Gurugram"],
  "uttar-pradesh": ["Gautam Buddha Nagar"],
})) {
  for (const name of names)
    add("DISTRICT", state + "-" + slugify(name), name, state, {
      aliases: name === "Mumbai City" ? ["Island City"] : [],
    });
}
const parents: Record<string, string> = {
  bengaluru: "karnataka-bengaluru-urban",
  chennai: "tamil-nadu-chennai",
  hyderabad: "telangana-hyderabad",
  mumbai: "maharashtra",
  pune: "maharashtra-pune",
  "delhi-ncr": "delhi",
};
for (const c of cities)
  add(
    c.slug === "mumbai" || c.slug === "delhi-ncr"
      ? "ZONE"
      : c.slug === "chennai"
        ? "MUNICIPAL_CORPORATION"
        : "TOWN_STATUTORY",
    c.slug,
    c.slug === "chennai" ? "Greater Chennai Corporation" : c.name,
    parents[c.slug],
    {
      metro: c.slug,
      path: cityPath(c),
      aliases: c.aliases,
      commuterProfile: c.context,
      // Only the launch market has a public field reference; every other city is a waitlist.
      fleetStatus: c.status === "ACTIVE_PILOT" ? "ONBOARDING" : "WAITLIST",
      ...(c.slug === "bengaluru"
        ? { areaSqKm: 712, wardCount: 369 }
        : c.slug === "chennai"
          ? { wardCount: 200 }
          : {}),
    },
  );
const sizes: Record<string, number> = {
  West: 161,
  North: 158,
  South: 147,
  Central: 78,
  East: 168,
};
for (const [side, list] of Object.entries(wards)) {
  const name = "Bengaluru " + side,
    slug = slugify(name);
  add("MUNICIPAL_CORPORATION", slug, name, "bengaluru", {
    areaSqKm: sizes[side],
    wardCount: list.length,
  });
  list.forEach((w, i) =>
    add(
      "WARD",
      slug + "-ward-" + (i + 1),
      "Ward " + (i + 1) + " · " + w.name,
      slug,
      { aliases: [w.kannada], areaSqKm: w.area, keyLandmarks: [w.name] },
    ),
  );
}
for (const side of ["North", "Central", "South"])
  add("ZONE", slugify(side + " Chennai"), side + " Chennai", "chennai");
let ward = 0;
const ends = [
  14, 22, 33, 48, 63, 78, 93, 108, 126, 142, 155, 167, 180, 191, 200,
];
"Thiruvotriyur|Manali|Madhavaram|Tondiarpet|Royapuram|Thiru-Vi-Ka Nagar|Ambattur|Anna Nagar|Teynampet|Kodambakkam|Valasaravakkam|Alandur|Adyar|Perungudi|Sozhanganallur"
  .split("|")
  .forEach((name, i) => {
    const slug = "chennai-zone-" + (i + 1);
    add(
      "ZONE",
      slug,
      name,
      (i < 5 ? "north" : i < 10 ? "central" : "south") + "-chennai",
      {
        wardCount: ends[i] - ward,
        areaSqKm: +areas
          .slice(ward, ends[i])
          .reduce((a, b) => a + b, 0)
          .toFixed(3),
      },
    );
    while (ward < ends[i]) {
      ward++;
      add("WARD", "chennai-ward-" + ward, "Ward " + ward, slug, {
        areaSqKm: areas[ward - 1],
      });
    }
  });
for (const name of [
  "South Mumbai",
  "Western Suburbs",
  "Eastern Suburbs",
  "Harbour Suburbs",
])
  add(
    "ZONE",
    slugify(name),
    name,
    name === "South Mumbai"
      ? "maharashtra-mumbai-city"
      : "maharashtra-mumbai-suburban",
    { metro: "mumbai" },
  );
add(
  "CORRIDOR",
  "western-it-corridor",
  "Western IT Corridor",
  "telangana-ranga-reddy",
  {
    metro: "hyderabad",
    majorCorridors: ["HITEC City to Gachibowli", "Madhapur to Kondapur"],
    nearbySlugs: ["jubilee-hills", "banjara-hills"],
  },
);
const groups: Record<string, string> = {
  "bengaluru-south":
    "koramangala madiwala btm-layout hsr-layout jayanagar jp-nagar",
  "bengaluru-west": "malleshwaram",
  "bengaluru-east": "marathahalli whitefield bellandur sarjapur-road",
  "bengaluru-central": "mg-road indiranagar",
  "bengaluru-north": "hebbal yelahanka",
  "chennai-zone-5": "egmore",
  "chennai-zone-8": "anna-nagar",
  "chennai-zone-9": "nungambakkam",
  "chennai-zone-10": "t-nagar",
  "chennai-zone-11": "porur",
  "chennai-zone-13": "guindy adyar velachery",
  "tamil-nadu-chengalpattu": "tambaram",
  "western-it-corridor": "hitech-city gachibowli madhapur kondapur",
  "telangana-medchal-malkajgiri": "uppal kukatpally",
  "telangana-ranga-reddy": "lb-nagar shamshabad miyapur",
  "south-mumbai": "colaba fort dadar worli lower-parel",
  "western-suburbs": "andheri bandra bandra-kurla-complex juhu borivali",
  "eastern-suburbs": "powai ghatkopar",
  "harbour-suburbs": "chembur govandi mankhurd trombay",
  "haryana-gurugram": "gurugram",
  "uttar-pradesh-gautam-buddha-nagar": "noida",
};
function parent(slug: string) {
  return Object.keys(groups).find((k) => groups[k].split(" ").includes(slug));
}
for (const l of localities)
  add(
    ["omr-it-corridor", "sarjapur-road"].includes(l.slug)
      ? "CORRIDOR"
      : "LOCALITY",
    l.slug,
    l.name,
    parent(l.slug) ?? l.citySlug,
    {
      metro: l.citySlug,
      path: localityPath(l),
      aliases: l.aliases,
      commuterProfile: l.commuterProfile,
      keyLandmarks: l.keyLandmarks,
      nearbySlugs: l.nearbyLocalitySlugs,
    },
  );
for (const name of [
  "Colaba",
  "Fort",
  "Dadar",
  "Worli",
  "Juhu",
  "Borivali",
  "Ghatkopar",
  "Chembur",
  "Govandi",
  "Mankhurd",
  "Trombay",
])
  add("LOCALITY", slugify(name), name, parent(slugify(name))!);
for (const name of ["Kondapur", "Uppal", "LB Nagar", "Shamshabad", "Miyapur"])
  add("LOCALITY", slugify(name), name, parent(slugify(name))!, {
    metro: "hyderabad",
  });
for (const row of imported as ImportRow[]) {
  const old = units.get(row.slug);
  if (old) {
    if (old.parentSlug !== row.parentSlug || old.level !== row.level)
      throw Error("Import collision " + row.slug);
    Object.assign(old, row, { name: old.name });
  } else add(row.level, row.slug, row.name, row.parentSlug, row);
}
// Reviews live separately so replacing an LGD snapshot cannot grant publication.
const reviewSchema = z.strictObject({
  slug: z.string().min(1),
  commuterProfile: z.string().trim().min(100),
  keyLandmarks: z.array(z.string().trim().min(2)),
  majorCorridors: z.array(z.string().trim().min(2)),
  demandEvidence: z.string().trim().min(30).optional(),
  inventoryEvidence: z.string().trim().min(30).optional(),
});
const reviewed = new Set<string>();
for (const { slug, ...review } of reviewSchema.array().parse(reviews)) {
  const target = units.get(slug);
  if (!target || reviewed.has(slug) || !target.path.startsWith("/india/"))
    throw Error("Invalid planning review " + slug);
  reviewed.add(slug);
  Object.assign(target, review);
}
export function lineage(u: AdminUnit): AdminUnit[] {
  return [...(u.parentSlug ? lineage(units.get(u.parentSlug)!) : []), u];
}
export function descendants(u: AdminUnit): AdminUnit[] {
  return u.children.flatMap((child) => [child, ...descendants(child)]);
}
export function coverage(u: AdminUnit) {
  if (u.slug === "western-it-corridor")
    return [...descendants(u), ...u.nearbySlugs.map((s) => units.get(s)!)];
  if (u.slug === "mumbai")
    return ["maharashtra-mumbai-city", "maharashtra-mumbai-suburban"].flatMap(
      (s) => {
        const d = units.get(s)!;
        return [d, ...descendants(d)];
      },
    );
  if (u.metro === u.slug)
    return [
      ...new Set([
        ...descendants(u),
        ...[...units.values()].filter((v) => v.metro === u.slug && v !== u),
      ]),
    ];
  return descendants(u);
}
