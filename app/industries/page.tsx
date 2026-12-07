import Link from "next/link";
import { industries } from "@/src/data/seo/catalog";
import { SeoPage } from "@/src/components/seo/SeoPage";
import { OoroLocalLinkGraph } from "@/src/components/seo/OoroLocalLinkGraph";
import { seoMetadata } from "@/src/lib/seo/metadata-engine";
export const metadata = seoMetadata("/industries", "Industry campaign planning", "Build a relevant passenger-screen brief for your business, with realistic measurement and creative review.");
export default function Page() { return <SeoPage path="/industries" title="Industry campaign planning" description="Build a relevant passenger-screen brief for your business, with realistic measurement and creative review." eyebrow="OORO / Planning"><section className="container-ooro py-14"><h2 className="text-2xl font-semibold">Explore the guides</h2><ul className="mt-6 grid gap-4 sm:grid-cols-2">{industries.map(item => <li key={item.slug}><Link className="block rounded-xl border border-black/20 bg-white p-6 text-lg font-semibold underline underline-offset-4" href={`/industries/${item.slug}`}>{item.name}</Link></li>)}</ul></section><OoroLocalLinkGraph /></SeoPage>; }
