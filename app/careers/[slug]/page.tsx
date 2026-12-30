import { notFound } from "next/navigation";
import { PublicPage } from "@/components/marketing/public-page";
import { EmailContactButton } from "@/components/marketing/email-contact-button";
import { getPublishedJob } from "@/lib/hiring-public";

export const dynamic = "force-dynamic";
export default async function CareerDetail({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const job = await getPublishedJob(slug);
  if (!job) notFound();
  return <PublicPage title={job.title} description={`${job.employmentType} · ${job.location}`} size="compact" secondaryAction={{ href: "/careers", label: "All roles" }}>
    <article className="container-ooro max-w-4xl py-16"><h2 className="text-2xl font-semibold">About the role</h2><p className="mt-4 whitespace-pre-line leading-7">{job.description}</p><h2 className="mt-10 text-2xl font-semibold">Requirements</h2><p className="mt-4 whitespace-pre-line leading-7">{job.requirements}</p><div className="mt-10"><EmailContactButton email="varneeth@theooro.com" label="Apply by email" subject={`OORO application — ${job.title}`} body="Hello OORO team,\n\nI would like to apply for this role.\n\n" className="inline-flex min-h-12 items-center bg-[#111611] px-5 text-sm font-semibold text-white"/></div></article>
  </PublicPage>;
}
