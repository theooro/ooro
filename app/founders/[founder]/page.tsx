export const dynamicParams = false;
import Link from "next/link";
import { notFound } from "next/navigation";
import { founders } from "@/src/data/seo/catalog";
import { SeoPage } from "@/src/components/seo/SeoPage";
import { seoMetadata } from "@/src/lib/seo/metadata-engine";
import { pageGraph } from "@/src/lib/seo/schema-factory";
type Props = { params: Promise<{ founder: string }> };
export function generateStaticParams() { return founders.map(person => ({ founder: person.slug })); }
export async function generateMetadata({ params }: Props) { const { founder } = await params; const person = founders.find(person => person.slug === founder); return person ? seoMetadata(`/founders/${person.slug}`, `${person.name} — ${person.role}`, person.focus) : {}; }
export default async function Page({ params }: Props) { const { founder } = await params; const person = founders.find(person => person.slug === founder); if (!person) notFound(); const path = `/founders/${person.slug}`; const graph = pageGraph({ path, title: person.name, description: person.focus, crumbs: [{ name: "Founders", path: "/founders" }, { name: person.name, path }], founderSlug: person.slug }); return <SeoPage path={path} title={person.name} description={`${person.role} at OORO. ${person.focus}`} eyebrow="OORO / Founder profile" graph={graph}><article className="container-ooro py-14"><h2 className="text-2xl font-semibold">Work at OORO</h2><p className="mt-5 max-w-3xl text-base leading-8 text-neutral-700">{person.profile}</p><h2 className="mt-10 text-2xl font-semibold">See the work in context</h2><ul className="mt-5 space-y-4 text-base">{[{ name: "Field journal — installation documentation", href: "/field-journal" }, { name: "Engineering and measurement methodology", href: "/methodology" }, { name: "Advertising guides", href: "/guides" }, { name: "About OORO", href: "/about" }, ...person.sameAs.map(href => ({ name: "LinkedIn profile", href }))].map(link => <li key={link.href}><Link className="inline-flex min-h-11 items-center underline underline-offset-4" href={link.href}>{link.name}</Link></li>)}</ul></article></SeoPage>; }
