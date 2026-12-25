"use client";

import { useCallback, useEffect, useState } from "react";

type Application = { id: string; applicantName: string; applicantEmail: string; coverLetter: string; status: string; resumeSizeBytes: number; createdAt: string; job: { title: string; department: string } };

export function HrWorkspace() {
  const [items, setItems] = useState<Application[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [message, setMessage] = useState("");
  const load = useCallback(async () => {
    setState("loading");
    try {
      const response = await fetch("/api/hr/applications", { cache: "no-store" });
      if (!response.ok) throw new Error(response.status === 403 ? "Your account is not authorized for hiring data." : "Hiring applications could not be loaded.");
      const payload = await response.json() as { data?: { applications?: Application[] } };
      setItems(payload.data?.applications ?? []); setState("ready"); setMessage("");
    } catch (error) { setState("error"); setMessage(error instanceof Error ? error.message : "Hiring applications could not be loaded."); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function setStatus(id: string, status: string) {
    const response = await fetch(`/api/hr/applications/${encodeURIComponent(id)}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status }) });
    if (!response.ok) { setMessage("The application status could not be updated."); return; }
    await load();
  }
  async function deleteApplicant(id: string) {
    if (!window.confirm("Delete this application and its private resume? This cannot be undone.")) return;
    const response = await fetch(`/api/hr/applications/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (!response.ok) { setMessage("The application could not be deleted. Please retry."); return; }
    await load();
  }
  async function signOut() {
    try { const response=await fetch("/api/auth/admin/logout", { method: "POST" }); if(!response.ok)throw new Error(); window.location.assign("/hr/login"); } catch { setMessage("Sign out could not be confirmed. Please retry."); }
  }

  return <section aria-labelledby="applications-heading" className="mt-10">
    <div className="flex flex-wrap items-end justify-between gap-4"><div><p className="text-xs font-semibold uppercase tracking-[.18em] text-[#53640f]">Hiring / Private workspace</p><h2 id="applications-heading" className="mt-2 text-3xl font-semibold">Applications</h2></div><div className="flex gap-2"><button type="button" onClick={() => void load()} className="min-h-11 border border-neutral-300 px-4 text-sm font-semibold hover:bg-neutral-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#53640f]">Refresh</button><button type="button" onClick={() => void signOut()} className="min-h-11 border border-neutral-300 px-4 text-sm font-semibold hover:bg-neutral-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#53640f]">Sign out</button></div></div>
    {state === "loading" && <p role="status" className="mt-6 border border-neutral-300 bg-white p-5 text-sm">Loading applications…</p>}
    {state === "error" && <div role="alert" className="mt-6 border border-red-300 bg-white p-5 text-sm text-red-800">{message}</div>}
    {state === "ready" && items.length === 0 && <p role="status" className="mt-6 border border-neutral-300 bg-white p-5 text-sm text-neutral-700">No applications have been received.</p>}
    {state === "ready" && items.length > 0 && <div className="mt-6 grid gap-5">{items.map((item) => <article key={item.id} className="border border-neutral-300 bg-white p-5 sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-4"><div><p className="text-xs font-semibold uppercase tracking-wider text-[#53640f]">{item.job.department} · {item.status.replaceAll("_", " ")}</p><h3 className="mt-2 text-xl font-semibold">{item.applicantName}</h3><a className="mt-1 inline-block text-sm underline decoration-neutral-400 underline-offset-4" href={`mailto:${encodeURIComponent(item.applicantEmail)}`}>{item.applicantEmail}</a><p className="mt-1 text-sm text-neutral-600">{item.job.title} · Received {new Date(item.createdAt).toLocaleDateString()}</p></div><a className="inline-flex min-h-11 items-center border border-neutral-300 px-4 text-sm font-semibold hover:bg-neutral-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#53640f]" href={`/api/hr/applications/${encodeURIComponent(item.id)}/resume`}>Download private resume ({Math.ceil(item.resumeSizeBytes / 1024)} KB)</a></div>
      <p className="mt-5 whitespace-pre-wrap text-sm leading-6 text-neutral-700">{item.coverLetter}</p>
      <div className="mt-5 flex flex-wrap gap-3"><label className="flex min-h-11 items-center gap-2 text-sm">Update status<select aria-label={`Update status for ${item.applicantName}`} value={item.status} onChange={(event) => void setStatus(item.id, event.target.value)} className="min-h-11 border border-neutral-300 bg-white px-3"><option value="SUBMITTED">Submitted</option><option value="IN_REVIEW">In review</option><option value="REJECTED">Rejected</option><option value="HIRED">Hired</option></select></label><button type="button" onClick={() => void deleteApplicant(item.id)} className="min-h-11 border border-red-300 px-4 text-sm font-semibold text-red-800 hover:bg-red-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700">Delete application</button></div>
    </article>)}</div>}
    {message && state !== "error" && <p role="status" className="mt-4 text-sm text-red-800">{message}</p>}
    <p className="mt-8 border-l-2 border-[#53640f] pl-4 text-sm leading-6 text-neutral-600">Automatic applicant deletion is disabled because OORO has not approved a retention schedule. Deletion is available here as an explicit HR action. Obtain an approved retention/privacy policy before enabling automated deletion.</p>
  </section>;
}
