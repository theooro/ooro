import Link from "next/link";
import { notFound } from "next/navigation";
import { comparisons } from "@/src/data/seo/comparisons";
import { clusterById } from "@/src/data/seo/master-keyword-matrix";
import { seoMetadata } from "@/src/lib/seo/metadata-engine";
import { pageGraph } from "@/src/lib/seo/schema-factory";
import { SeoPage } from "@/src/components/seo/SeoPage";
type Props = { params: Promise<{ slug: string }> };
export const dynamicParams = false;
export const generateStaticParams = () => comparisons.map(({ slug }) => ({ slug }));
const find = async ({ params }: Props) => {
  const { slug } = await params;
  const item = comparisons.find((c) => c.slug === slug);
  if (!item) notFound();
  return { item, cluster: clusterById(item.cluster), path: `/compare/${item.slug}` };
};
export async function generateMetadata(props: Props) {
  const { cluster, path } = await find(props);
  return seoMetadata(path, cluster.titleTemplate, cluster.metaDescriptionTemplate);
}
export default async function Page(props: Props) {
  const { item, cluster, path } = await find(props);
  const graph = pageGraph({ path, title: cluster.primaryH1, description: cluster.metaDescriptionTemplate, crumbs: [{ name: cluster.primaryH1, path }], faqs: item.faqs });
  return (
    <SeoPage path={path} title={cluster.primaryH1} description={cluster.metaDescriptionTemplate} eyebrow="OORO / Channel comparison" answer={item.answer} faqs={item.faqs} graph={graph} comparison estimator={{ format: "Mobility DOOH" }}>
      <article className="container-ooro py-14">
        {item.sections.map((s) => <section key={s.heading} className="mb-10"><h2 className="text-2xl font-semibold">{s.heading}</h2><p className="mt-4 max-w-3xl leading-8 text-neutral-700">{s.body}</p></section>)}
        <p><Link className="underline underline-offset-4" href="/tools/cpm-compare">Put your own quotes into the media cost calculator</Link></p>
        <ul className="mt-6 space-y-3">{comparisons.filter((c) => c.slug !== item.slug).map((c) => <li key={c.slug}><Link className="underline underline-offset-4" href={`/compare/${c.slug}`}>Compare with {c.other}</Link></li>)}</ul>
      </article>
    </SeoPage>
  );
}
