import { GuidePage, resolve } from "@/src/components/seo/GuidePage";
import { content, guides } from "@/src/lib/seo/onpage-engine";
export const dynamicParams = false;
type Props = { params: Promise<{ format: string }> };
export function generateStaticParams() {
  return guides
    .filter((g) => g.path.split("/")[1] === "formats")
    .map((g) => ({ format: g.format!.slug }));
}
async function lookup({ params }: Props) {
  const p = await params;
  return ["/formats", ...[p.format]].join("/");
}
export async function generateMetadata(props: Props) {
  return content(resolve(await lookup(props))).metadata;
}
export default async function Page(props: Props) {
  return <GuidePage path={await lookup(props)} />;
}
