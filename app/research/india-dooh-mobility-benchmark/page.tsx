import Link from "next/link";
import { siteUrl } from "@/lib/site";
import { CopyText } from "@/src/components/seo/CopyText";
import { SeoPage } from "@/src/components/seo/SeoPage";
import { clusterById } from "@/src/data/seo/master-keyword-matrix";
import { costModel, marketFigures, marketSource } from "@/src/lib/seo/benchmark";
import { seoMetadata } from "@/src/lib/seo/metadata-engine";
import { pageGraph } from "@/src/lib/seo/schema-factory";
const c = clusterById("benchmark");
const path = c.canonicalUrl;
export const metadata = seoMetadata(path, c.titleTemplate, c.metaDescriptionTemplate);
const faqs = [{ question: "Can I quote these figures?", answer: "Yes. Quote market figures from the named source, and label OORO's cost model as a model built on stated assumptions rather than measured audience data." }];
const answer = "OORO's published Standard rate is ₹59 per auto per day, about ₹2.46 per passenger session on an illustrative 24 passengers a day (12 rides × 2). Out-of-home media in India grew 13% in 2025, with digital at 18% of revenue, per FICCI-EY. Passenger numbers here are assumed, not measured.";
const embed = `<table><caption>OORO passenger screens: ₹59 per auto per day (illustrative model, not measured data)</caption><tr><th>Passenger sessions per auto per day</th><th>Cost per session</th></tr>${costModel.map((r) => `<tr><td>${r.opportunities}</td><td>₹${r.perSession}</td></tr>`).join("")}</table><p>Source: <a href="${siteUrl}${path}">OORO India DOOH and mobility benchmark</a></p>`;
const citation = `OORO (2026). India DOOH and mobility media benchmark. ${siteUrl}${path}`;
const table = "mt-6 w-full max-w-3xl border-collapse text-left text-sm";
export default function Page() {
  return (
    <SeoPage path={path} title={c.primaryH1} description={c.metaDescriptionTemplate} eyebrow="OORO / Research, reviewed 27 December 2026" answer={answer} faqs={faqs} comparison graph={pageGraph({ path, title: c.primaryH1, description: c.metaDescriptionTemplate, crumbs: [{ name: c.primaryH1, path }], faqs })}>
      <article className="container-ooro py-14">
        <h2 className="text-2xl font-semibold">Market context</h2>
        <table className={table}><caption className="text-left text-neutral-600">Digital share of India&apos;s out-of-home advertising revenue</caption>
          <thead><tr><th scope="col" className="border-b p-3">Year</th><th scope="col" className="border-b p-3">DOOH share</th></tr></thead>
          <tbody>{marketFigures.map((f) => <tr key={f.year}><th scope="row" className="border-b p-3">{f.year}</th><td className="border-b p-3">{f.dooh}</td></tr>)}</tbody>
        </table>
        <p className="mt-3 max-w-3xl text-sm leading-6">Source: <a className="underline" href={marketSource.url} rel="noopener noreferrer">{marketSource.label}</a>.</p>
        <h2 id="cost-model" className="mt-12 scroll-mt-24 text-2xl font-semibold">Commute media cost model</h2>
        <p className="mt-4 max-w-3xl text-lg leading-8"><strong>₹59 per auto per day</strong>, or about <strong>₹2.46 per passenger session</strong> (illustrative: 12 rides × 2 passengers). A session is one passenger on one ride, seated with the screen in view.</p>
        <table className={table}><caption className="text-left text-neutral-600">Cost per passenger session at ₹59 per auto per day</caption>
          <thead><tr><th scope="col" className="border-b p-3">Passenger sessions per auto per day</th><th scope="col" className="border-b p-3">Cost per session</th></tr></thead>
          <tbody>{costModel.map((r) => <tr key={r.opportunities}><th scope="row" className="border-b p-3">{r.opportunities}</th><td className="border-b p-3">₹{r.perSession}</td></tr>)}</tbody>
        </table>
        <details className="mt-6 max-w-3xl rounded-xl border border-black/20 bg-white p-5">
          <summary className="min-h-11 cursor-pointer font-semibold">Secondary view: cost per 1,000 sessions (CPM)</summary>
          <p className="mt-3 leading-7 text-neutral-700">Use this only to line up units. A ride session is not the same thing as a billboard passer-by or a served social impression, and on a plain CPM basis this figure is higher than typical prices for either. Whether a seated ride is worth more is what a test campaign has to establish.</p>
          <table className={table}><thead><tr><th scope="col" className="border-b p-3">Sessions per auto per day</th><th scope="col" className="border-b p-3">CPM equivalent</th></tr></thead>
            <tbody>{costModel.map((r) => <tr key={r.opportunities}><th scope="row" className="border-b p-3">{r.opportunities}</th><td className="border-b p-3">₹{r.cpm.toLocaleString("en-IN")}</td></tr>)}</tbody>
          </table>
        </details>
        <h2 className="mt-12 text-2xl font-semibold">Method and limitations</h2>
        <ul className="mt-4 max-w-3xl list-disc space-y-3 pl-5 leading-7 text-neutral-700">
          <li>The rate is OORO&apos;s published Standard base price; it excludes negotiated discounts and any taxes.</li>
          <li>24 passenger sessions is the planning benchmark of 12 rides with 2 passengers. The first two rows show how fewer riders raise the cost.</li>
          <li>Sessions are not unique people, verified views or sales, and may include the same rider twice.</li>
          <li>No hoarding, shelter or online prices are published here, because comparable audited figures were not available.</li>
        </ul>
        <h2 className="mt-12 text-2xl font-semibold">Cite or embed</h2>
        <CopyText label="Citation" text={citation} />
        <CopyText label="Embed the cost model (HTML table)" text={embed} />
        <p className="mt-8 flex flex-wrap gap-4"><Link className="underline" href="/methodology">Proof-of-play rules</Link><Link className="underline" href="/tools/cpm-compare">CPM calculator</Link><Link className="underline" href="/press">Press kit</Link></p>
      </article>
    </SeoPage>
  );
}
