import { notFound } from "next/navigation";
import { getMarket, globalMarkets } from "@/src/data/seo/global-markets";
import { marketGate } from "@/src/lib/seo/global-gate";
import { seoMetadata } from "@/src/lib/seo/metadata-engine";
import { pageGraph } from "@/src/lib/seo/schema-factory";
import { SeoPage } from "@/src/components/seo/SeoPage";
type Props = { params: Promise<{ country: string }> };
export const dynamicParams = false;
export const generateStaticParams = () => globalMarkets.map((m) => ({ country: m.slug }));
const find = async ({ params }: Props) => {
  const m = getMarket((await params).country);
  if (!m) notFound();
  const title = `Mobility DOOH planning notes: ${m.name}`;
  const description = `Local terms, vehicle context and buying questions for in-vehicle advertising in ${m.name}. OORO does not operate there.`;
  return { m, title, description, path: `/global/${m.slug}` };
};
export async function generateMetadata(props: Props) {
  const { m, path, description } = await find(props);
  return seoMetadata(path, `Mobility DOOH notes: ${m.name}`, description, marketGate(m).index);
}
export default async function Page(props: Props) {
  const { m, title, description, path } = await find(props);
  const answer = `OORO does not operate or sell advertising inventory in ${m.name}. This page is planning research: local names for in-vehicle media, how vehicle types differ and which permission questions to raise with a local supplier before budgeting in ${m.currency}. Verify every rule with the relevant authority.`;
  const crumbs = [{ name: "Global notes", path: "/global" }, { name: m.name, path }];
  return (
    <SeoPage path={path} title={title} description={description} eyebrow="OORO / Research only, not available" answer={answer} crumbs={[{ name: "Home", path: "/" }, ...crumbs]} graph={pageGraph({ path, title, description, crumbs })} waitlist estimator={{ geoLabel: m.name }}>
      <div className="container-ooro py-14">
        <h2 className="text-2xl font-semibold">Local vocabulary</h2>
        <p className="mt-4 max-w-3xl leading-8">Buyers in {m.name} search and brief with terms such as {m.terms.join(", ")}.</p>
        <h2 className="mt-10 text-2xl font-semibold">Vehicle and permission context</h2>
        <p className="mt-4 max-w-3xl leading-8">{m.vehicles}</p>
        <p className="mt-4 max-w-3xl leading-8">{m.permissions}</p>
        <h2 className="mt-10 text-2xl font-semibold">Metro areas</h2>
        <ul className="mt-4 list-disc pl-5 leading-8">{m.metros.map((city) => <li key={city}>{city}</li>)}</ul>
      </div>
    </SeoPage>
  );
}
