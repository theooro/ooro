import Link from "next/link";
import { cities } from "@/src/data/seo/locations-registry";
import { SeoPage } from "@/src/components/seo/SeoPage";
import { OoroLocalLinkGraph } from "@/src/components/seo/OoroLocalLinkGraph";
import { seoMetadata } from "@/src/lib/seo/metadata-engine";
export const metadata = seoMetadata("/advertising", "City advertising planning guides", "Bengaluru campaign requests and explicitly waitlisted expansion planning. Availability is checked per request.");
export default function Page() { return <SeoPage path="/advertising" title="City advertising planning guides" description="Bengaluru campaign requests and explicitly waitlisted expansion planning. Availability is checked per request." eyebrow="OORO / Planning"><section className="container-ooro py-14"><h2 className="text-2xl font-semibold">Explore the guides</h2><Link className="my-4 inline-block underline" href="/india">Explore all states and union territories</Link><ul className="mt-6 grid gap-4 sm:grid-cols-2">{cities.map(item => <li key={item.slug}><Link className="block rounded-xl border border-black/20 bg-white p-6 text-lg font-semibold underline underline-offset-4" href={`/advertising/${item.slug}`}>{item.name}</Link></li>)}</ul></section><OoroLocalLinkGraph /></SeoPage>; }
