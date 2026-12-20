import { notFound, permanentRedirect } from "next/navigation";
import { units, lineage, type AdminUnit } from "@/src/data/seo/admin-hierarchy";
import { adminIndexGate } from "@/src/lib/seo/admin-index-gate";
import { pageGraph } from "@/src/lib/seo/schema-factory";
import { seoMetadata } from "@/src/lib/seo/metadata-engine";
import { SeoPage } from "@/src/components/seo/SeoPage";
import { AdminCoverage } from "@/src/components/seo/AdminCoverage";
type Props = { params: Promise<{ unit?: string[] }> };
export const revalidate = 86400;
async function resolve({ params }: Props) {
  const { unit } = await params;
  const u = units.get(unit?.[0] ?? "india");
  if (!u || (unit && unit.length !== 1)) notFound();
  if (unit && u.path !== "/india/" + unit[0]) permanentRedirect(u.path);
  return u;
}
function copy(u: AdminUnit) {
  const label =
    u.level === "WARD"
      ? u.name + ", " + units.get(u.parentSlug!)!.name
      : u.name;
  return {
    title: label + " advertising coverage",
    description:
      u.commuterProfile ||
      "Explore " +
        lineage(u)
          .map((x) => x.name)
          .join(" / ") +
        " and select a preferred area for an OORO campaign enquiry.",
  };
}
export async function generateMetadata(props: Props) {
  const u = await resolve(props),
    c = copy(u);
  return seoMetadata(u.path, c.title, c.description, adminIndexGate(u).index);
}
export default async function Page(props: Props) {
  const u = await resolve(props),
    c = copy(u);
  const graph = pageGraph({ ...c, path: u.path, crumbs: lineage(u), unit: u });
  const fields = [
    ["Area (approx. km²)", u.areaSqKm],
    ["Wards", u.wardCount],
    ["Population", u.population?.toLocaleString("en-IN")],
    ["LGD code", u.lgdCode],
    ["Census code", u.censusCode],
    ["Also known as", u.aliases.join(", ")],
    ["Destinations", u.keyLandmarks.join(" · ")],
    ["Corridors", u.majorCorridors.join(" · ")],
    ["Demand", u.demandEvidence],
    ["Inventory reference", u.inventoryEvidence],
  ];
  return (
    <SeoPage
      path={u.path}
      {...c}
      graph={graph}
      crumbs={lineage(u)}
      eyebrow={"India / " + u.level.replaceAll("_", " ")}
    >
      <dl className="container-ooro mt-6 grid gap-4 sm:grid-cols-3">
        {fields.map(([label, value]) =>
          value !== undefined && value !== "" ? (
            <div key={label}>
              <dt className="text-sm">{label}</dt>
              <dd className="font-semibold">{value}</dd>
            </div>
          ) : null,
        )}
      </dl>
      <AdminCoverage unit={u} />
      <div className="container-ooro flex flex-wrap gap-4 pb-10">
        {u.nearbySlugs
          .map((s) => units.get(s))
          .map(
            (v) =>
              v && (
                <a className="underline" key={v.slug} href={v.path}>
                  {v.name}
                </a>
              ),
          )}
      </div>
    </SeoPage>
  );
}
