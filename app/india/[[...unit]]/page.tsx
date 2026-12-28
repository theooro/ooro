import { notFound, permanentRedirect } from "next/navigation";
import { units, lineage, type AdminUnit } from "@/src/data/seo/admin-hierarchy";
import { findVillage, villagesOf } from "@/src/data/seo/villages";
import { adminIndexGate } from "@/src/lib/seo/admin-index-gate";
import { pageGraph } from "@/src/lib/seo/schema-factory";
import { seoMetadata } from "@/src/lib/seo/metadata-engine";
import { SeoPage } from "@/src/components/seo/SeoPage";
import { AdminCoverage } from "@/src/components/seo/AdminCoverage";
type Props = { params: Promise<{ unit?: string[] }> };
export const revalidate = 86400;
async function resolve({ params }: Props) {
  const { unit } = await params;
  const slug = unit?.[0] ?? "india";
  const u = units.get(slug) ?? findVillage(slug);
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
/**
 * Built only from the unit's own data. Directory pages are too sparse to carry
 * templated copy without falling below the unique-content bar, so units with no
 * planning note get no answer box, and the passage can be under 40 words.
 */
function answer(u: AdminUnit) {
  if (!u.commuterProfile) return undefined;
  return u.keyLandmarks.length ? `${u.commuterProfile} Reference points: ${u.keyLandmarks.join(" and ")}.` : u.commuterProfile;
}
/** Karnataka contains the launch market; every other directory unit is a waitlist. */
function status(u: AdminUnit) {
  if (u.level === "COUNTRY") return "Launch market: Bengaluru";
  return u.metro === "bengaluru" || u.slug === "karnataka" || u.slug === "karnataka-bengaluru-urban" ? "Request review" : "Waitlist";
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
      answer={answer(u)}
      crumbs={lineage(u)}
      eyebrow={u.level.replaceAll("_", " ") + " · " + status(u)}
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
      {u.level === "DISTRICT" && villagesOf(u.slug).length > 0 && (
        <section className="container-ooro pb-12">
          <h2 className="text-2xl font-semibold">Villages in {u.name}</h2>
          <table className="mt-4 w-full max-w-3xl text-left text-sm">
            <thead><tr><th scope="col" className="border-b p-2">Village</th><th scope="col" className="border-b p-2">LGD code</th></tr></thead>
            <tbody>{villagesOf(u.slug).map((v) => <tr key={v.slug}><th scope="row" className="border-b p-2 font-normal"><a className="underline" href={"/india/" + v.slug}>{v.name}</a></th><td className="border-b p-2">{v.lgdCode ?? "—"}</td></tr>)}</tbody>
          </table>
        </section>
      )}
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
