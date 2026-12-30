import { markets, oldAreaPath } from "../../data/seo/india-geo-registry";
import { cities, getLocalities } from "../../data/seo/locations-registry";
import {
  formatAliases,
  industries,
  industryAliases,
} from "../../data/seo/catalog";
/** Resolve aliases before rendering so crawlers receive an HTTP 308, not a streamed meta refresh. */
export function seoRedirects(): {
  source: string;
  destination: string;
  permanent: true;
}[] {
  const redirects: { source: string; destination: string; permanent: true }[] =
    [];
  const add = (source: string, destination: string) => {
    redirects.push({ source, destination, permanent: true });
  };
  for (const market of markets) add("/dooh-in/" + market.slug, market.path);
  add("/dooh-in/delhi", "/ads-in/delhi/delhi-ncr");
  for (const city of cities)
    for (const citySlug of [city.slug, ...city.aliases]) {
      add(
        "/advertising/" + citySlug,
        markets.find((m) => m.slug === city.slug)!.path,
      );
      for (const prefix of ["advertise", "ooh-advertising"])
        add(
          `/${prefix}/${citySlug}`,
          markets.find((m) => m.slug === city.slug)!.path,
        );
      if (citySlug !== city.slug) {
        add(`/partners/drivers/${citySlug}`, `/partners/drivers/${city.slug}`);
      }
      for (const area of getLocalities(city.slug))
        for (const areaSlug of [area.slug, ...area.aliases]) {
          const destination = oldAreaPath(city.slug, area.slug);
          add(`/advertise/${citySlug}/${areaSlug}`, destination);
          add(`/ads-in/${citySlug}/${areaSlug}`, destination);
        }
    }
  for (const [alias, canonical] of Object.entries(formatAliases))
    add(`/formats/${alias}`, `/formats/${canonical}`);
  for (const industry of industries)
    add(`/solutions/${industry.slug}`, `/industries/${industry.slug}`);
  for (const [alias, canonical] of Object.entries(industryAliases)) {
    add(`/solutions/${alias}`, `/industries/${canonical}`);
    add(`/industries/${alias}`, `/industries/${canonical}`);
  }
  return redirects;
}
