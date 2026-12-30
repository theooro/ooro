import { notFound } from "next/navigation";
import { admin } from "@/src/data/seo/admin-hierarchy";
import { adminIndexGate } from "@/src/lib/seo/admin-index-gate";
import { GuidePage } from "@/src/components/seo/GuidePage";
import { AdminPage, adminMetadata } from "@/src/components/seo/AdminPage";
import { content, guideFor } from "@/src/lib/seo/onpage-engine";
type Props = { params: Promise<{ state: string; place?: string[] }> };
// Only prebuild curated guides. Directory-only units are resolved on demand.
export const dynamicParams = true;
export function generateStaticParams() {
  return admin.nodes
    .filter(
      (u) =>
        u.path.startsWith("/ads-in/") &&
        adminIndexGate(u).index &&
        guideFor(u.path),
    )
    .map((u) => ({ state: u.stateSlug, place: u.path.split("/").slice(3) }));
}
async function lookup({ params }: Props) {
  const p = await params;
  if ([p.state, ...(p.place ?? [])].some((part) => !/^[a-z0-9-]+$/.test(part)))
    notFound();
  const path = ["/ads-in", p.state, ...(p.place ?? [])].join("/");
  const unit = admin.byPath.get(path) ?? notFound();
  return { unit, guide: guideFor(path) };
}
export async function generateMetadata(props: Props) {
  const { unit, guide } = await lookup(props);
  const index = adminIndexGate(unit).index;
  return {
    ...(guide ? content(guide).metadata : adminMetadata(unit)),
    robots: { index, follow: true, googleBot: { index, follow: true } },
  };
}
export default async function Page(props: Props) {
  const { unit, guide } = await lookup(props);
  return guide ? <GuidePage path={unit.path} /> : <AdminPage unit={unit} />;
}
