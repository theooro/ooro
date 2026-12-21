import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, BriefcaseBusiness, MapPin } from "lucide-react";
import { Navbar } from "@/components/marketing/navbar";
import { Footer } from "@/components/marketing/footer";
import { pageMetadata, breadcrumbJsonLd } from "@/lib/seo";
import { backendApiUrl } from "@/lib/backend-url";

export const metadata: Metadata = pageMetadata("careers", "OORO Careers — Open Roles in Mobility AdTech", "Explore current openings at OORO and apply securely to help build connected mobility advertising technology.");
export const dynamic = "force-dynamic";

type Job = { slug: string; title: string; location: string; employmentType: string; department: string; summary: string; publishedAt: string };
async function publishedJobs(): Promise<Job[] | null> {
  const base = backendApiUrl();
  if (!base) return null;
  try {
    const response = await fetch(`${base}/api/public/careers/jobs`, { cache: "no-store" });
    if (!response.ok) return null;
    const payload = await response.json() as { data?: { jobs?: Job[] } };
    return Array.isArray(payload.data?.jobs) ? payload.data.jobs : null;
  } catch { return null; }
}

export default async function CareersPage() {
  const jobs = await publishedJobs();
  const breadcrumbs = breadcrumbJsonLd([{ name: "Home", path: "/" }, { name: "Careers", path: "/careers" }]);
  return <main className="min-h-screen bg-[#f3f3ef] text-[#111611]">
    <Navbar />
    <header className="bg-[#0b0e0c] px-5 pb-20 pt-36 text-white sm:pb-28 sm:pt-44">
      <div className="container-ooro">
        <p className="text-xs font-semibold uppercase tracking-[.2em] text-[#dfff00]">OORO / Build with us</p>
        <h1 className="mt-7 max-w-4xl text-5xl font-semibold leading-[1.04] tracking-[-.06em] sm:text-7xl">Build things that move <span className="text-[#dfff00]">the real world.</span></h1>
        <p className="mt-7 max-w-2xl text-lg leading-8 text-neutral-300">Explore current opportunities to build software and connected screen experiences for mobility advertising.</p>
        <a href="#open-roles" className="mt-9 inline-flex min-h-12 items-center gap-3 rounded bg-[#dfff00] px-6 text-sm font-semibold text-black">Explore roles <ArrowUpRight size={17} aria-hidden="true" /></a>
      </div>
    </header>
    <section id="open-roles" className="container-ooro py-20 sm:py-28">
      <div className="flex flex-wrap items-end justify-between gap-6 border-b border-neutral-300 pb-7"><div><p className="text-xs font-semibold uppercase tracking-widest text-[#5c6b18]">Opportunities</p><h2 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">Current openings</h2></div><p className="text-sm text-neutral-600">Only roles explicitly published by OORO appear here.</p></div>
      {jobs === null ? <p role="status" className="mt-8 border border-neutral-300 bg-white p-6 text-sm leading-6 text-neutral-700">Open roles are temporarily unavailable. Please try again later.</p> : jobs.length === 0 ? <p className="mt-8 border border-neutral-300 bg-white p-6 text-sm leading-6 text-neutral-700">There are no published openings at the moment. Please check back later.</p> : <div className="grid gap-6 pt-9 lg:grid-cols-2">
        {jobs.map((job, index) => <article key={job.slug} className="flex flex-col border border-[#d6dacd] bg-white p-7 shadow-sm sm:p-9">
          <div className="flex items-start justify-between gap-5"><span className="inline-flex h-12 w-12 items-center justify-center rounded bg-[#e9eddb] text-[#52650b]"><BriefcaseBusiness size={23} aria-hidden="true" /></span><span className="font-mono text-xs text-neutral-500">{String(index + 1).padStart(2, "0")}/{String(jobs.length).padStart(2, "0")}</span></div>
          <p className="mt-8 text-xs font-semibold uppercase tracking-[.15em] text-[#697b22]">{job.department} · {job.employmentType}</p>
          <h3 className="mt-3 text-2xl font-semibold tracking-tight sm:text-3xl"><Link className="rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#52650b]" href={`/careers/${encodeURIComponent(job.slug)}`}>{job.title}</Link></h3>
          <p className="mt-5 text-sm leading-7 text-neutral-700">{job.summary}</p>
          <p className="mt-5 inline-flex items-center gap-2 text-sm text-neutral-600"><MapPin size={16} aria-hidden="true" />{job.location}</p>
          <Link href={`/careers/${encodeURIComponent(job.slug)}`} className="mt-auto inline-flex min-h-12 items-center justify-between gap-3 border-t border-neutral-200 pt-7 text-sm font-semibold text-[#111611] hover:text-[#52650b] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#52650b]">View role and apply <ArrowUpRight size={18} aria-hidden="true" /></Link>
        </article>)}
      </div>}
      <div className="mt-14 grid gap-4 border-t border-neutral-300 pt-10 sm:grid-cols-3">
        <div><BriefcaseBusiness className="text-[#53640f]" aria-hidden="true" /><h3 className="mt-3 font-semibold">Build with ownership</h3><p className="mt-2 text-sm leading-6 text-neutral-600">Learn by working on practical product problems with review and guidance.</p></div>
        <div><BriefcaseBusiness className="text-[#53640f]" aria-hidden="true" /><h3 className="mt-3 font-semibold">Real devices and software</h3><p className="mt-2 text-sm leading-6 text-neutral-600">Work spans mobile experiences, connected hardware and web platforms.</p></div>
        <div><MapPin className="text-[#53640f]" aria-hidden="true" /><h3 className="mt-3 font-semibold">Built in Bengaluru</h3><p className="mt-2 text-sm leading-6 text-neutral-600">OORO&apos;s current operational focus is Bengaluru; role arrangements are shown on each listing.</p></div>
      </div>
    </section>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbs) }} />
    <Footer />
  </main>;
}
