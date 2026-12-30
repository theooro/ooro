import { PublicPage } from "@/components/marketing/public-page";
import {
  admin,
  briefParams,
  type Branch,
} from "../../data/seo/admin-hierarchy";
import {
  connectPlaces,
  pageGraph,
  serializeJsonLd,
} from "../../lib/seo/schema-factory";
import { seoMetadata } from "../../lib/seo/metadata-engine";
import { CoverageExplorer, unitLabel } from "./CoverageExplorer";
import "./guide.css";
function info(unit: Branch) {
  const parent = admin.bySlug.get(unit.parentSlug!)!;
  const name =
    unit.level === "WARD" && unit.wardNumber && !unit.name.startsWith("Ward ")
      ? unit.name + " · Ward " + unit.wardNumber
      : unit.name;
  const place = unit.level === "DISTRICT" ? name + " district" : name;
  const title =
    unit.level === "WARD"
      ? name + ", " + parent.name
      : place + " · " + parent.name;
  const description =
    unit.commuterProfile ||
    "Locate " +
      place +
      " within " +
      parent.name +
      " and request a campaign availability check. A directory listing does not confirm operating screens.";
  return { place, title, description };
}
export function adminMetadata(unit: Branch) {
  const { title, description } = info(unit);
  return seoMetadata(unit.path, title, description);
}
export function AdminPage({ unit }: { unit: Branch }) {
  const { place, title, description } = info(unit);
  const chain = admin.lineage(unit);
  const crumbs = chain.map((u) => ({ name: u.name, path: u.path }));
  const brief = "/tools/campaign-brief-builder?" + briefParams(unit);
  const availability =
    "Campaign planning only. OORO confirms eligible vehicles, dates and terms before booking.";
  const graph = connectPlaces(
    pageGraph({ path: unit.path, title, description, crumbs }),
    unit,
    unit.path,
    title,
    availability,
  );
  const wardCount = admin
    .descendants(unit)
    .filter((x) => x.level === "WARD").length;
  const facts = [
    ["Directory level", unitLabel(unit)],
    ["Wards listed", wardCount || undefined],
    ["Area", unit.areaSqKm ? "≈ " + unit.areaSqKm + " km²" : undefined],
    ["Population", unit.population?.toLocaleString("en-IN")],
    ["Census code", unit.censusCode],
    ["LGD code", unit.lgdCode],
    ["Local references", unit.keyLandmarks.join(" · ")],
    ["Corridors", unit.majorCorridors.join(" · ")],
  ];
  return (
    <PublicPage
      editorial
      staticGuide
      eyebrow={unitLabel(unit) + " / " + chain[1].name}
      title={"Campaign planning in " + place}
      description={description}
      primaryAction={{ href: brief, label: "Build a campaign brief" }}
      secondaryAction={
        unit.children.length
          ? { href: "#coverage-explorer", label: "Explore areas" }
          : { href: chain.at(-2)!.path, label: "View " + chain.at(-2)!.name }
      }
    >
      <div className="container-ooro geo-guide">
        <nav className="admin-crumbs" aria-label="Breadcrumb">
          {crumbs.map((x) =>
            x.path === unit.path ? (
              <span key={x.path} aria-current="page">
                {x.name}
              </span>
            ) : (
              <a key={x.path} href={x.path}>
                {x.name}
              </a>
            ),
          )}
        </nav>
        <section>
          <h2>{place} at a glance</h2>
          <dl className="geo-grid">
            {facts.map(([label, value]) =>
              value ? (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ) : null,
            )}
          </dl>
          <p>{availability}</p>
          {unit.source && (
            <a href={unit.source} rel="noreferrer">
              Boundary reference ↗
            </a>
          )}
          {unit.metro && (
            <p>
              <a href={admin.bySlug.get("metro-" + unit.metro)?.path}>
                Explore the metro campaign guide
              </a>
            </p>
          )}
          {unit.nearbySlugs
            .map((s) => admin.bySlug.get(s))
            .map(
              (x) =>
                x && (
                  <p key={x.slug}>
                    <a href={x.path}>Nearby · {x.name}</a>
                  </p>
                ),
            )}
        </section>
        <CoverageExplorer unit={unit} />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(graph) }}
        />
      </div>
    </PublicPage>
  );
}
