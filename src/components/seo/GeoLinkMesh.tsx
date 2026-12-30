import { india, markets, stateFor } from "../../data/seo/india-geo-registry";
import { formats } from "../../data/seo/catalog";
import type { Guide } from "../../lib/seo/onpage-engine";
type Destination = { path: string; name: string };
export function GeoLinkMesh({
  guide: g,
  crumbs,
}: {
  guide: Guide;
  crumbs: Destination[];
}) {
  const { state: s, market: m, area: a } = g;
  const nearby = s?.nearbySlugs.map((slug) => stateFor(slug)!) ?? [];
  const cities = s
    ? [
        ...new Set([
          ...s.markets,
          ...nearby.flatMap((n) => n.markets),
          ...markets.filter((x) => x.status === "ACTIVE_FLEET"),
          ...markets,
        ]),
      ].slice(0, Math.max(s.markets.length, 5))
    : [];
  const links = (list: Destination[]) =>
    list
      .filter((x) => x.path !== g.path)
      .map((x) => (
        <a key={x.path} href={x.path}>
          {x.name}
        </a>
      ));
  return (
    <nav aria-label="Explore campaign areas">
      <div className="geo-links">
        {links([{ name: "Home", path: "/" }, ...crumbs])}
      </div>
      {m && m.areas.length > (a ? 1 : 0) && (
        <>
          <h3>{a ? "Nearby areas" : "Neighbourhood guides"}</h3>
          <div className="geo-links">
            {links(
              m.areas
                .filter(
                  (x) =>
                    !a ||
                    a.nearbyLocalitySlugs.includes(x.slug) ||
                    x.nearbyLocalitySlugs.includes(a.slug),
                )
                .map((x) => ({ name: x.name, path: m.path + "/" + x.slug })),
            )}
          </div>
        </>
      )}
      {s ? (
        <>
          <h3>City guides · {s.stateName}</h3>
          <div className="geo-links">{links(cities)}</div>
          <h3>Regional planning</h3>
          <div className="geo-links">
            {links([
              {
                name: "Commute planning in " + s.stateName,
                path: "/commute-ads/" + s.stateSlug,
              },
              ...nearby.map((n) => ({ name: n.stateName, path: n.path })),
            ])}
          </div>
        </>
      ) : (
        <>
          <h3>States and union territories</h3>
          <div className="geo-links">
            {links(india.map((n) => ({ name: n.stateName, path: n.path })))}
          </div>
        </>
      )}
      {m?.status === "ACTIVE_FLEET" && m.legacy && (
        <div className="geo-links mt-3">
          {links([
            {
              name: "Driver partnerships in " + m.name,
              path: "/partners/drivers/" + m.slug,
            },
          ])}
        </div>
      )}
      <h3>Advertising formats</h3>
      <div className="geo-links">
        {links([
          { name: "All city guides", path: "/advertising" },
          { name: "Browse formats", path: "/formats" },
          { name: "Industry guides", path: "/industries" },
          { name: "Mobility ads", path: "/mobility-ads" },
          ...formats.map((f) => ({ name: f.name, path: "/formats/" + f.slug })),
        ])}
      </div>
    </nav>
  );
}
