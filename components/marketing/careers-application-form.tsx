"use client";

import { useState } from "react";

const MAX_RESUME_BYTES = 5 * 1024 * 1024;

function toBase64(bytes: Uint8Array) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

export function CareersApplicationForm({ jobSlug, jobTitle }: { jobSlug: string; jobTitle: string }) {
  const [state, setState] = useState<{ busy: boolean; message: string; error: boolean }>({ busy: false, message: "", error: false });

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const resume = data.get("resume");
    if (!(resume instanceof File) || resume.size === 0) {
      setState({ busy: false, error: true, message: "Choose a PDF resume to continue." });
      return;
    }
    if (resume.type !== "application/pdf" || resume.size > MAX_RESUME_BYTES) {
      setState({ busy: false, error: true, message: "Resume must be a PDF no larger than 5 MiB." });
      return;
    }

    setState({ busy: true, error: false, message: "Sending your application…" });
    try {
      const bytes = new Uint8Array(await resume.arrayBuffer());
      const response = await fetch("/api/public/careers/applications", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jobSlug,
          name: String(data.get("name") ?? ""),
          email: String(data.get("email") ?? ""),
          coverLetter: String(data.get("coverLetter") ?? ""),
          resumeBase64: toBase64(bytes),
        }),
      });
      const payload = await response.json().catch(() => null) as { data?: { applicationId?: string }; error?: { message?: string } } | null;
      if (!response.ok) throw new Error(payload?.error?.message ?? "We couldn’t submit your application. Please try again.");
      form.reset();
      setState({ busy: false, error: false, message: "Application received. The hiring team can now review it securely." });
    } catch (error) {
      setState({ busy: false, error: true, message: error instanceof Error ? error.message : "We couldn’t submit your application. Please try again." });
    }
  }

  return (
    <details className="mt-8 border-t border-neutral-200 pt-6">
      <summary className="min-h-11 cursor-pointer py-2 font-semibold text-[#111611] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#52650b]">Apply for this role</summary>
      <form className="mt-5 grid gap-4" onSubmit={submit}>
        <p className="text-sm leading-6 text-neutral-600">Applications are private. Your resume is stored in private document storage and is available only to authorized hiring reviewers. Automatic retention deletion is not enabled while OORO’s retention policy is under review.</p>
        <label className="grid gap-2 text-sm font-medium">Full name<input name="name" autoComplete="name" required minLength={2} maxLength={120} className="min-h-11 border border-neutral-300 bg-white px-3" /></label>
        <label className="grid gap-2 text-sm font-medium">Email address<input name="email" type="email" autoComplete="email" required maxLength={254} className="min-h-11 border border-neutral-300 bg-white px-3" /></label>
        <label className="grid gap-2 text-sm font-medium">Why are you interested in {jobTitle}?<textarea name="coverLetter" required minLength={20} maxLength={5000} rows={5} className="border border-neutral-300 bg-white p-3" /></label>
        <label className="grid gap-2 text-sm font-medium">Resume (PDF, up to 5 MiB)<input name="resume" type="file" accept="application/pdf,.pdf" required className="min-h-11 max-w-full text-sm file:mr-3 file:min-h-11 file:border-0 file:bg-[#e9eddb] file:px-4 file:font-semibold" /></label>
        <button disabled={state.busy} type="submit" className="min-h-12 bg-[#111611] px-5 text-left text-sm font-semibold text-white transition-colors hover:bg-[#314015] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#52650b] disabled:cursor-wait disabled:opacity-60">{state.busy ? "Submitting…" : "Submit application"}</button>
        <p aria-live="polite" role={state.error ? "alert" : "status"} className={`min-h-6 text-sm leading-6 ${state.error ? "text-red-700" : "text-neutral-700"}`}>{state.message}</p>
      </form>
    </details>
  );
}
