import Link from "next/link";
import { CpmCompare } from "@/src/components/seo/CpmCompare";
import { SeoPage } from "@/src/components/seo/SeoPage";
import { clusterById } from "@/src/data/seo/master-keyword-matrix";
import { seoMetadata } from "@/src/lib/seo/metadata-engine";
import { pageGraph } from "@/src/lib/seo/schema-factory";
const c = clusterById("cpm");
const path = c.canonicalUrl;
export const metadata = seoMetadata(path, c.titleTemplate, c.metaDescriptionTemplate);
const faqs = [
  { question: "Is a lower CPM always better?", answer: "No. CPM ignores who the audience is, how long they could look, and whether the figures were measured or modelled. Compare it alongside location fit and evidence." },
  { question: "Where do the OORO defaults come from?", answer: "₹59 is the published Standard rate per auto per day. The 24 passenger sessions are a planning benchmark of 12 rides with 2 passengers, not a measured audience." },
];
const answer = "OORO passenger screens start at ₹59 per auto per day, about ₹2.46 per passenger session on an illustrative 24 passengers a day. Add your own hoarding, shelter or online quotes to compare cost per session or impression, free and without signing in. A CPM view is available as a secondary option.";
export default function Page() {
  return (
    <SeoPage path={path} title={c.primaryH1} description={c.metaDescriptionTemplate} eyebrow="OORO / Free tool" answer={answer} faqs={faqs} graph={pageGraph({ path, title: c.primaryH1, description: c.metaDescriptionTemplate, crumbs: [{ name: c.primaryH1, path }], faqs })}>
      <div className="container-ooro py-14">
        <h2 className="text-2xl font-semibold">Compare four channels</h2>
        <p className="mt-3 max-w-3xl leading-8 text-neutral-700">Start from what you pay: ₹59 per auto per day, about ₹2.46 for each passenger session in this illustration.</p>
        <div className="mt-6"><CpmCompare /></div>
        <h2 className="mt-10 text-2xl font-semibold">How the figure is calculated</h2>
        <p className="mt-4 max-w-3xl leading-8 text-neutral-700">Cost per session = cost ÷ sessions or impressions. The CPM view multiplies that by 1,000. Use the same period for both inputs: a monthly hoarding rent needs a monthly audience figure, including printing and mounting in the cost if you pay them.</p>
        <h2 className="mt-10 text-2xl font-semibold">Read the result carefully</h2>
        <p className="mt-4 max-w-3xl leading-8 text-neutral-700">Online platforms count served impressions, outdoor suppliers model passers-by, and a passenger session counts a rider who could have looked. These are different units. Ask each supplier how their number was produced before choosing on price alone.</p>
        <p className="mt-6"><Link className="underline underline-offset-4" href="/research/india-dooh-mobility-benchmark">See the India benchmark and its method</Link></p>
      </div>
    </SeoPage>
  );
}
