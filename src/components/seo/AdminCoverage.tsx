import {
  units,
  lineage,
  coverage,
  type AdminUnit,
} from "../../data/seo/admin-hierarchy";
import { CoverageTable } from "./CoverageTable";
const kinds: Record<AdminUnit["level"], string> = {
  COUNTRY: "India",
  STATE: "States and UTs",
  DISTRICT: "Districts",
  MUNICIPAL_CORPORATION: "Corporations / Zones",
  ZONE: "Corporations / Zones",
  WARD: "Wards",
  TOWN_STATUTORY: "Statutory Towns",
  TOWN_CENSUS: "Census Towns",
  LOCALITY: "Localities",
  VILLAGE: "Villages",
  CORRIDOR: "Localities",
};
function brief(u: AdminUnit) {
  const zone = lineage(u)
    .reverse()
    .find((x) =>
      ["MUNICIPAL_CORPORATION", "ZONE", "CORRIDOR"].includes(x.level),
    );
  return (
    "/tools/campaign-brief-builder?" +
    new URLSearchParams({
      state: u.stateSlug ?? "",
      district: u.districtSlug ?? "",
      zone: zone?.slug ?? "",
      unit: u.slug,
    })
  );
}
export function AdminCoverage({ unit }: { unit: AdminUnit }) {
  const list = unit.level === "COUNTRY" ? unit.children : coverage(unit);
  const rows = list.map((r) => {
    const parent = units.get(r.parentSlug!)!;
    const vicinity =
      r.level === "WARD" && r.metro === "chennai"
        ? parent.children
            .filter((x) => x.level === "LOCALITY")
            .map((x) => "Zone reference: " + x.name)
        : [];
    const context = [
      parent.name,
      ...vicinity,
      ...r.keyLandmarks,
      ...r.majorCorridors,
      ...r.children.filter((x) => x.level === "LOCALITY").map((x) => x.name),
    ].join(" · ");
    return {
      name: r.name,
      path: r.path,
      kind: kinds[r.level],
      context,
      area: r.areaSqKm,
      brief: brief(r),
      search: [r.name, context, ...r.aliases].join(" ").toLowerCase(),
    };
  });
  return (
    <section className="container-ooro py-10">
      <h2 className="text-2xl font-semibold">Explore {unit.name} coverage</h2>
      <p className="my-4 leading-7">
        Geographic areas are planning references. Screen availability and travel
        routes require separate confirmation.
      </p>
      {unit.level !== "COUNTRY" && (
        <a href={brief(unit)} className="underline">
          Build a brief for {unit.name}
        </a>
      )}
      {(rows.length > 0 ||
        ["STATE", "DISTRICT", "MUNICIPAL_CORPORATION", "ZONE"].includes(
          unit.level,
        )) && (
        <>
          <CoverageTable rows={rows} />
          {!rows.length && (
            <p>
              District and town records are pending. Include the destination and
              nearest junction in your state brief.
            </p>
          )}
        </>
      )}
      {rows.some((r) => r.kind === "Wards") && (
        <p className="mt-4 text-sm">
          Approximate boundary areas from Greater Chennai Corporation GIS and
          Bengaluru ward polygons. Planning totals may differ from mapped
          boundaries.
        </p>
      )}
    </section>
  );
}
