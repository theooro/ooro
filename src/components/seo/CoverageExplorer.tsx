import {
  admin,
  briefParams,
  type Branch,
  type Level,
} from "../../data/seo/admin-hierarchy";
import { CoverageTable } from "./CoverageTable";
const groups: Record<Level, string> = {
  COUNTRY: "Country",
  STATE: "States",
  DISTRICT: "Districts",
  ZONE: "Corporations / Zones",
  MUNICIPAL_CORPORATION: "Corporations / Zones",
  TOWN_STATUTORY: "Statutory towns",
  TOWN_CENSUS: "Census towns",
  WARD: "Wards",
  LOCALITY: "Localities",
  CORRIDOR: "Localities",
};
export function unitLabel(u: Branch) {
  return u.planningGroup
    ? "Planning area"
    : u.level === "TOWN_CENSUS"
      ? "Census town"
      : u.level === "TOWN_STATUTORY"
        ? "Statutory town"
        : u.level.toLowerCase().replaceAll("_", " ");
}
export function CoverageExplorer({ unit }: { unit?: Branch }) {
  if (!unit || unit.level === "COUNTRY") return null;
  const list = admin.coverage(unit);
  if (!list.length) return null;
  const rows = list.map((u) => {
    const parent = admin.bySlug.get(u.parentSlug!)!;
    const name =
      u.wardNumber && !u.name.startsWith("Ward ")
        ? "Ward " + u.wardNumber + " · " + u.name
        : u.name;
    const places = [
      ...new Set([
        ...u.children
          .filter((c) => c.level === "LOCALITY" || c.level === "CORRIDOR")
          .map((c) => c.name),
        ...u.keyLandmarks,
        ...(u.level === "WARD" ? u.aliases : []),
      ]),
    ].join(" · ");
    return {
      name,
      type: unitLabel(u),
      group: groups[u.level],
      parent: parent.name,
      area: u.areaSqKm,
      path: u.path,
      places,
      brief: "/tools/campaign-brief-builder?" + briefParams(u),
      search: [name, parent.name, places, ...u.aliases, ...u.majorCorridors]
        .join(" ")
        .toLowerCase(),
    };
  });
  return (
    <section id="coverage-explorer">
      <h2>Explore {unit.name}</h2>
      <p>
        Choose an area to add to your brief. Planning areas can cross municipal
        boundaries. Areas are estimates. A dash means the figure or locality is
        unavailable. Coverage depends on eligible vehicles and dates.
      </p>
      {list.some((u) => u.level === "WARD" && u.metro === "bengaluru") && (
        <p>
          Ward areas calculated from{" "}
          <a href="https://github.com/urbanmorph/notf/blob/main/website/public/assets/data/boundaries/bengaluru-wards.geojson">
            Urban Morph ward polygons
          </a>
          . Corporation totals use separate estimates.
        </p>
      )}
      {list.some((u) => u.level === "WARD" && u.metro === "chennai") && (
        <p>
          Divisions follow the{" "}
          <a href="https://chennaicorporation.gov.in/gcc/pdf/CDMP%20DIRECTORY%202026.pdf">
            2026 GCC directory
          </a>
          . Areas from{" "}
          <a href="https://github.com/SundareshPrasanna/neer-vazhvu/blob/main/public/geojson/chennai-wards-2022.geojson">
            Greater Chennai Corporation GIS via Neer Vazhvu
          </a>
          .
        </p>
      )}
      <CoverageTable rows={rows} name={unit.name} />
    </section>
  );
}
