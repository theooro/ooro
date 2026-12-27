import { SeoPage } from "@/src/components/seo/SeoPage";
import { DoohEstimator } from "@/src/components/seo/DoohEstimator";
import { OoroLocalLinkGraph } from "@/src/components/seo/OoroLocalLinkGraph";
import { seoMetadata } from "@/src/lib/seo/metadata-engine";
import { getCity, getLocality } from "@/src/data/seo/locations-registry";
const title = "DOOH campaign cost & opportunity planner";
const description = "Explore a hypothetical screen-day and budget scenario. Modelled passenger opportunities are not unique reach, verified impressions or a quote.";
export const metadata = seoMetadata("/tools/dooh-cost-calculator", title, description);
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) { const query = await searchParams; const city = getCity(typeof query.city === "string" ? query.city : "bengaluru"); const area = city && typeof query.area === "string" ? getLocality(city.slug, query.area) : undefined; return <SeoPage path="/tools/dooh-cost-calculator" title={title} description={description} eyebrow="OORO / Educational planning tool" answer="OORO's published Standard price is ₹59 per auto per day with a 30-day minimum, about ₹2.46 per modelled passenger session at 24 passengers a day. This planner turns screens and days into modelled sessions. It is not a quote, verified impressions or a record of campaign delivery."><div className="container-ooro py-14"><DoohEstimator citySlug={city?.slug} localitySlug={area?.slug} /></div><OoroLocalLinkGraph city={city} /></SeoPage>; }
