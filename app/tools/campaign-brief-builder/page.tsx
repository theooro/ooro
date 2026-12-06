import { SeoPage } from "@/src/components/seo/SeoPage";
import { CampaignBrief } from "@/src/components/seo/CampaignBrief";
import { getCity, getLocality } from "@/src/data/seo/locations-registry";
import { seoMetadata } from "@/src/lib/seo/metadata-engine";
export const metadata = seoMetadata("/tools/campaign-brief-builder", "OORO campaign brief builder", "Prepare preferred areas, budget and a hypothetical screen scenario for a campaign enquiry. Availability and terms are checked separately.");
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams; const text = (key: string) => typeof query[key] === "string" ? query[key] : "";
  const city = getCity(text("city")) ?? getCity("bengaluru")!; const area = getLocality(city.slug, text("area"));
  return <SeoPage path="/tools/campaign-brief-builder" title="Turn a planning scenario into a clear brief." description="Confirm the customer destination, proposed budget and campaign objective before requesting eligible inventory. This note is not a booking or a quote." eyebrow="OORO / Campaign brief"><CampaignBrief city={city} area={area} inputs={{ screens: Number(text("screens") || 10), days: Number(text("days") || 14), budget: Number(text("budget") || 5000) }} /></SeoPage>;
}
