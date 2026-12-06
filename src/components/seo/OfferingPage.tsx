import Link from "next/link";
import { SeoPage } from "./SeoPage";
import { OoroLocalLinkGraph } from "./OoroLocalLinkGraph";
import { pageGraph } from "@/src/lib/seo/schema-factory";
import type { EditorialOffering } from "@/src/data/seo/catalog";
export function OfferingPage({ kind, item }: { kind: "formats" | "industries"; item: EditorialOffering }) {
 const path = `/${kind}/${item.slug}`; const faqs = [{ question: "Is inventory guaranteed for this campaign?", answer: "No. Bengaluru is the launch market; OORO checks inventory per request. Other published city guides are expansion waitlists. Preferred areas are not guaranteed routes." }, { question: "What evidence can I review?", answer: "OORO distinguishes device playback records from modelled passenger opportunities and QR engagement. Confirm current reporting fields and creative requirements before booking; playback is not proof of unique reach or sales." }];
 const graph = pageGraph({ path, title: item.name, description: item.description, crumbs: [{ name: kind === "formats" ? "Formats" : "Industries", path: `/${kind}` }, { name: item.name, path }], faqs, service: false });
 return <SeoPage path={path} title={item.name} description={item.description} eyebrow={`OORO / ${kind === "formats" ? "Passenger-screen formats" : "Industry planning"}`} faqs={faqs} graph={graph}><section className="container-ooro py-14"><h2 className="text-2xl font-semibold">Start with the campaign context</h2><p className="mt-5 max-w-3xl text-base leading-8 text-neutral-700">{item.context}</p><h2 className="mt-10 text-2xl font-semibold">Before requesting a campaign</h2><ul className="mt-5 max-w-3xl list-disc space-y-4 pl-5 text-base leading-7 text-neutral-700">{item.checklist.map(line => <li key={line}>{line}</li>)}</ul><Link className="mt-8 inline-flex min-h-11 items-center underline underline-offset-4" href={`/guides/${item.guide}`}>Read the relevant campaign guide</Link></section><OoroLocalLinkGraph /></SeoPage>;
}
