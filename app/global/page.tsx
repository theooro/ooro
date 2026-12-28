import Link from "next/link";
import { SeoPage } from "@/src/components/seo/SeoPage";
import { globalMarkets } from "@/src/data/seo/global-markets";
import { siteUrl } from "@/lib/site";
import { seoMetadata } from "@/src/lib/seo/metadata-engine";
import { pageGraph } from "@/src/lib/seo/schema-factory";
const path = "/global";
const title = "Mobility advertising vocabulary by market";
const description = "How in-vehicle and transit advertising is described in twelve countries, with vehicle context and buying questions. OORO operates only in India.";
const base = seoMetadata(path, title, description);
// Single English version: self-reference plus x-default. Country notes are different content, not translations.
export const metadata = { ...base, alternates: { ...base.alternates, languages: { en: `${siteUrl}${path}`, "x-default": `${siteUrl}${path}` } } };
const answer = "In-vehicle advertising has different names and rules by market: taxi TV in the United States, black cab media in the United Kingdom, taxi media in the Gulf and publicidade exterior in Brazil. OORO sells no inventory outside India; these notes help buyers frame questions for local suppliers.";
export default function Page() {
  return (
    <SeoPage path={path} title={title} description={description} eyebrow="OORO / Global notes" answer={answer} graph={pageGraph({ path, title, description, crumbs: [{ name: title, path }] })}>
      <div className="container-ooro py-14">
        <h2 className="text-2xl font-semibold">Markets, currencies and local terms</h2>
        <div className="mt-6 overflow-x-auto rounded-xl border border-black/20" role="region" aria-label="Market table" tabIndex={0}>
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="bg-[#e4e8d6]"><tr>{["Market", "Currency", "Local terms", "Metro areas"].map((h) => <th key={h} scope="col" className="p-3">{h}</th>)}</tr></thead>
            <tbody>{globalMarkets.map((m) => <tr key={m.slug} className="border-t align-top"><th scope="row" className="p-3"><Link className="underline" href={`/global/${m.slug}`}>{m.name}</Link></th><td className="p-3">{m.currency}</td><td className="p-3">{m.terms.join(", ")}</td><td className="p-3">{m.metros.join(", ")}</td></tr>)}</tbody>
          </table>
        </div>
        <p className="mt-6"><Link className="underline" href="/india">India coverage directory</Link></p>
      </div>
    </SeoPage>
  );
}
