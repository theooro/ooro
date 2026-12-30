import Link from "next/link";
import type { Metadata } from "next";
import { PublicPage } from "@/components/marketing/public-page";
import { listPublishedJobs } from "@/lib/hiring-public";
import { pageMetadata, breadcrumbJsonLd } from "@/lib/seo";

export const dynamic = "force-dynamic";
export const metadata: Metadata = pageMetadata("careers", "OORO Careers — Work with OORO", "Explore current opportunities to work on OORO's connected screens and mobility advertising technology.");

export default async function CareersPage() {
  let jobs: Awaited<ReturnType<typeof listPublishedJobs>> | null = null;
  try { jobs = await listPublishedJobs(); } catch { /* Make service outages distinct from an empty listing. */ }
  const breadcrumbs = breadcrumbJsonLd([{ name: "Home", path: "/" }, { name: "Careers", path: "/careers" }]);
  return <PublicPage title="Build the software and screens behind OORO." description="Explore opportunities to work on connected devices and advertising technology for Bengaluru journeys." size="compact" primaryAction={{ href: "#open-roles", label: "Explore open roles" }} secondaryAction={{ href: "/contact", label: "Ask a careers question" }}>
    <section id="open-roles" className="container-ooro scroll-mt-24 py-20 sm:py-28">
      <div className="border-b border-neutral-300 pb-7"><p className="text-xs font-semibold uppercase tracking-widest text-[#5c6b18]">Opportunities</p><h2 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">Open roles</h2></div>
      {jobs === null ? <p role="alert" className="py-10 text-neutral-700">Opportunities are temporarily unavailable. Please try again later or contact us.</p> : jobs.length === 0 ? <p className="py-10 text-neutral-700">There are no published openings right now. Please check back later.</p> : <div className="grid gap-6 pt-9 lg:grid-cols-2">{jobs.map(job => <article key={job.slug} className="flex flex-col border border-[#d6dacd] bg-white p-7 shadow-sm sm:p-9"><p className="text-xs font-semibold uppercase tracking-widest text-[#697b22]">{job.employmentType} · {job.location}</p><h3 className="mt-3 text-2xl font-semibold">{job.title}</h3><p className="mt-5 whitespace-pre-line text-sm leading-7 text-neutral-700">{job.description}</p><Link href={`/careers/${encodeURIComponent(job.slug)}`} className="mt-8 inline-flex min-h-11 items-center font-semibold underline underline-offset-4">View role details</Link></article>)}</div>}
      <p className="mt-10 text-sm leading-7 text-neutral-600">OORO aims to assess candidates on relevant skills and potential. No application fee is required.</p>
    </section><script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbs) }}/>
  </PublicPage>;
}
