import Link from "next/link";
import { SeoPage } from "@/src/components/seo/SeoPage";
import { founders } from "@/src/data/seo/catalog";
import { seoMetadata } from "@/src/lib/seo/metadata-engine";
import { organizationGraph, pageGraph } from "@/src/lib/seo/schema-factory";
const path = "/press";
const title = "OORO press and brand kit";
const description = "Verified company facts, founder roles, logo downloads and official profiles for journalists writing about OORO.";
export const metadata = seoMetadata(path, "Press and brand kit", description);
const answer = "OORO is a Bengaluru company building passenger-facing digital advertising screens inside auto-rickshaws, with cab screens upcoming, led by founder and CEO Varneeth Varma Nandimandalam with co-founders Siri Girish and Jay Chandrudu Thammadi. Bengaluru is the launch market. OORO is unrelated to the travel brand at ooro.in or OORO OS televisions.";
const facts = [
  ["Company", "OORO"],
  ["Base", "Bengaluru, Karnataka, India"],
  ["Category", "Mobility advertising technology (in-vehicle digital out-of-home)"],
  ["Launch market", "Bengaluru; inventory confirmed per request"],
  ["Hardware", "Passenger-facing connected displays. Specifications are confirmed per installation and are not published here."],
  ["Measurement", "Device playback records; QR scans counted separately"],
];
const logos = [["Logo (PNG)", "/ooro-logo.png"], ["3D mark (PNG)", "/ooro-mark-3d.png"], ["Mark (SVG)", "/ooro-mark.svg"]];
export default function Page() {
  return (
    <SeoPage path={path} title={title} description={description} eyebrow="OORO / Press" answer={answer} graph={pageGraph({ path, title, description, crumbs: [{ name: title, path }] })}>
      <div className="container-ooro py-14">
        <h2 className="text-2xl font-semibold">Verified facts</h2>
        <dl className="mt-6 grid max-w-4xl gap-4 sm:grid-cols-2">{facts.map(([k, v]) => <div key={k}><dt className="text-sm text-neutral-600">{k}</dt><dd className="mt-1 font-semibold">{v}</dd></div>)}</dl>
        <h2 className="mt-12 text-2xl font-semibold">Founders</h2>
        <ul className="mt-6 max-w-3xl space-y-5">{founders.map((f) => <li key={f.slug}><Link className="font-semibold underline" href={`/founders/${f.slug}`}>{f.name}</Link> — {f.role}</li>)}</ul>
        <h2 className="mt-12 text-2xl font-semibold">Logos and photographs</h2>
        <ul className="mt-6 space-y-3">{logos.map(([name, href]) => <li key={href}><a className="underline" href={href} download>{name}</a></li>)}</ul>
        <p className="mt-4"><Link className="underline" href="/field-journal">Installation photographs in the field journal</Link></p>
        <h2 className="mt-12 text-2xl font-semibold">Official profiles and contact</h2>
        <ul className="mt-6 space-y-3">{(organizationGraph()[0] as { sameAs: string[] }).sameAs.map((u) => <li key={u}><a className="underline" href={u} rel="noopener noreferrer">OORO on LinkedIn</a></li>)}<li><Link className="underline" href="/contact">Contact OORO</Link></li><li><Link className="underline" href="/research/india-dooh-mobility-benchmark">India DOOH benchmark</Link></li></ul>
      </div>
    </SeoPage>
  );
}
