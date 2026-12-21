import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, MapPin } from "lucide-react";
import { Navbar } from "@/components/marketing/navbar";
import { Footer } from "@/components/marketing/footer";
import { CareersApplicationForm } from "@/components/marketing/careers-application-form";
import { backendApiUrl } from "@/lib/backend-url";

export const dynamic = "force-dynamic";
type Job = { slug: string; title: string; location: string; employmentType: string; department: string; summary: string; description: string; requirements: string[]; responsibilities: string[] };

async function getJob(slug: string): Promise<Job | null> {
  const base = backendApiUrl();
  if (!base) return null;
  try {
    const response = await fetch(`${base}/api/public/careers/jobs/${encodeURIComponent(slug)}`, { cache: "no-store" });
    if (response.status === 404) return null;
    if (!response.ok) return null;
    const payload = await response.json() as { data?: { job?: Job } };
    return payload.data?.job ?? null;
  } catch { return null; }
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const job = await getJob(slug);
  return { title: job ? `${job.title} — OORO Careers` : "Role unavailable — OORO Careers", description: job?.summary ?? "This OORO role is not currently available.", robots: job ? { index: true, follow: true } : { index: false, follow: true } };
}

export default async function CareerDetailPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const job = await getJob(slug);
  if (!job) notFound();
  return <main className="min-h-screen bg-[#f3f3ef] text-[#111611]">
    <Navbar />
    <header className="bg-[#0b0e0c] px-5 pb-16 pt-36 text-white sm:pb-24 sm:pt-44">
      <div className="container-ooro">
        <Link href="/careers" className="inline-flex min-h-11 items-center gap-2 text-sm text-neutral-300 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#dfff00]"><ArrowLeft size={17} aria-hidden="true" /> All careers</Link>
        <p className="mt-8 text-xs font-semibold uppercase tracking-[.2em] text-[#dfff00]">{job.department} · {job.employmentType}</p>
        <h1 className="mt-4 max-w-4xl text-4xl font-semibold leading-tight tracking-[-.05em] sm:text-6xl">{job.title}</h1>
        <p className="mt-5 max-w-2xl text-lg leading-8 text-neutral-300">{job.summary}</p>
        <p className="mt-6 inline-flex items-center gap-2 text-sm text-neutral-300"><MapPin size={16} aria-hidden="true" />{job.location}</p>
      </div>
    </header>
    <div className="container-ooro grid gap-12 py-14 lg:grid-cols-[minmax(0,1fr)_minmax(320px,.8fr)] lg:py-20">
      <article className="space-y-10">
        <section><h2 className="text-2xl font-semibold">About this role</h2><p className="mt-4 whitespace-pre-line text-sm leading-7 text-neutral-700">{job.description}</p></section>
        <section><h2 className="text-2xl font-semibold">What you will work on</h2><ul className="mt-4 list-disc space-y-3 pl-5 text-sm leading-7 text-neutral-700">{job.responsibilities.map((item, index) => <li key={`${index}-${item}`}>{item}</li>)}</ul></section>
        <section><h2 className="text-2xl font-semibold">What helps</h2><ul className="mt-4 list-disc space-y-3 pl-5 text-sm leading-7 text-neutral-700">{job.requirements.map((item, index) => <li key={`${index}-${item}`}>{item}</li>)}</ul></section>
      </article>
      <aside className="h-fit border border-[#d6dacd] bg-white p-6 shadow-sm sm:p-8"><h2 className="text-2xl font-semibold">Apply for this role</h2><CareersApplicationForm jobSlug={job.slug} jobTitle={job.title} /></aside>
    </div>
    <Footer />
  </main>;
}
