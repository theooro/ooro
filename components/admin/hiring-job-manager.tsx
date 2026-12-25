"use client";

import { useCallback, useEffect, useState } from "react";
type Job = { id: string; slug: string; title: string; location: string; employmentType: string; department: string; status: string; publishedAt: string | null };
type JobDetail = Job & { summary: string; description: string; requirements: string[]; responsibilities: string[] };
type AdminUser = { id: string; name: string | null; email: string | null; role: string; accountStatus: string };
type Grant = { id: string; userId: string; createdAt: string; user: { name: string | null; email: string | null; accountStatus: string } };
const inputClass = "min-h-11 w-full border border-neutral-300 bg-white px-3 text-sm";

export function HiringJobManager({ canManageHr }: { canManageHr: boolean }) {
  const [jobs, setJobs] = useState<Job[]>([]); const [users, setUsers] = useState<AdminUser[]>([]); const [grants, setGrants] = useState<Grant[]>([]);
  const [error, setError] = useState(""); const [notice, setNotice] = useState(""); const [busy, setBusy] = useState(false);
  const [editingJob, setEditingJob] = useState<JobDetail | null>(null);
  const load = useCallback(async () => {
    setBusy(true); setError("");
    try {
      const responses = await Promise.all([fetch("/api/admin/hiring/jobs", { cache: "no-store" }), ...(canManageHr ? [fetch("/api/admin/users?take=100", { cache: "no-store" }), fetch("/api/admin/hiring/hr-access", { cache: "no-store" })] : [])]);
      if (responses.some((response) => !response.ok)) throw new Error("Hiring management data could not be loaded.");
      const jobData = await responses[0].json() as { data?: { jobs?: Job[] } }; setJobs(jobData.data?.jobs ?? []);
      if (canManageHr) {
        const userData = await responses[1].json() as { data?: { users?: AdminUser[] } }; setUsers(userData.data?.users ?? []);
        const grantData = await responses[2].json() as { data?: { grants?: Grant[] } }; setGrants(grantData.data?.grants ?? []);
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Hiring management data could not be loaded."); }
    finally { setBusy(false); }
  }, [canManageHr]);
  useEffect(() => { void load(); }, [load]);

  async function saveJob(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(""); setNotice("");
    const form = event.currentTarget;
    const data = new FormData(form);
    const values = Object.fromEntries(data.entries());
    const payload = { ...values, requirements: String(values.requirements ?? "").split("\n").map((item) => item.trim()).filter(Boolean), responsibilities: String(values.responsibilities ?? "").split("\n").map((item) => item.trim()).filter(Boolean) };
    const response = await fetch(editingJob ? `/api/admin/hiring/jobs/${encodeURIComponent(editingJob.id)}` : "/api/admin/hiring/jobs", { method: editingJob ? "PATCH" : "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
    if (!response.ok) { setError(editingJob ? "Role could not be updated. Check required fields and permissions." : "Job could not be created. Check required fields and permissions."); return; }
    form.reset(); setNotice(editingJob ? "Role details updated." : "Draft role created. Publishing is a separate explicit action."); setEditingJob(null); await load();
  }
  async function jobAction(job: Job, action: string) {
    if (action === "archive" && !window.confirm(`Archive “${job.title}”?`)) return;
    const response = await fetch(`/api/admin/hiring/jobs/${encodeURIComponent(job.id)}/${action}`, { method: "POST" });
    if (!response.ok) { setError("The role status could not be changed."); return; }
    setNotice(`Role ${action} action completed.`); await load();
  }
  async function editJob(job: Job) {
    setError("");
    const response = await fetch(`/api/admin/hiring/jobs/${encodeURIComponent(job.id)}`, { cache: "no-store" });
    if (!response.ok) { setError("The role details could not be loaded for editing."); return; }
    const payload = await response.json() as { data?: { job?: JobDetail } };
    if (!payload.data?.job) { setError("The role details could not be loaded for editing."); return; }
    setEditingJob(payload.data.job);
  }
  async function grant(userId: string) {
    const response = await fetch(`/api/admin/hiring/hr-access/${encodeURIComponent(userId)}`, { method: "POST" });
    if (!response.ok) { setError("HR access could not be granted."); return; }
    setNotice("HR access granted. The user’s prior role sessions were revoked."); await load();
  }
  async function revoke(userId: string) {
    if (!window.confirm("Revoke HR access and restore the account’s prior role?")) return;
    const response = await fetch(`/api/admin/hiring/hr-access/${encodeURIComponent(userId)}`, { method: "DELETE" });
    if (!response.ok) { setError("HR access could not be revoked."); return; }
    setNotice("HR access revoked and prior role restored."); await load();
  }

  async function mfaCode(userId: string) {
    if (!window.confirm("Issue a new MFA enrolment code? The account is signed out and must set up its authenticator again.")) return;
    const response = await fetch(`/api/admin/users/${encodeURIComponent(userId)}/mfa-reset`, { method: "POST" });
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload?.data?.enrollmentCode) { setError(payload?.error?.message || "The enrolment code could not be issued."); return; }
    setError(""); setNotice(`One-time enrolment code: ${payload.data.enrollmentCode}. Give it to the account owner directly. It expires in 24 hours and is not shown again.`);
  }

  return <div className="space-y-10">
    <div className="flex items-center justify-between gap-4"><p aria-live="polite" role={error ? "alert" : "status"} className={error ? "text-sm text-red-800" : "text-sm text-neutral-700"}>{error || notice || (busy ? "Loading hiring data…" : "")}</p><button type="button" onClick={() => void load()} className="min-h-11 border border-neutral-300 px-4 text-sm font-semibold">Refresh</button></div>
    <section className="border border-neutral-200 bg-white p-5 sm:p-8"><h2 className="text-2xl font-semibold">{editingJob ? "Edit role details" : "Create a draft role"}</h2><form key={editingJob?.id ?? "new-job"} onSubmit={saveJob} className="mt-6 grid gap-4 sm:grid-cols-2">
      <label className="grid gap-2 text-sm font-medium">Title<input name="title" defaultValue={editingJob?.title ?? ""} required minLength={3} maxLength={140} className={inputClass}/></label>
      <label className="grid gap-2 text-sm font-medium">URL slug<input name="slug" defaultValue={editingJob?.slug ?? ""} required pattern="[a-z0-9]+(-[a-z0-9]+)*" className={inputClass}/></label>
      <label className="grid gap-2 text-sm font-medium">Location<input name="location" defaultValue={editingJob?.location ?? ""} required className={inputClass}/></label>
      <label className="grid gap-2 text-sm font-medium">Employment type<input name="employmentType" defaultValue={editingJob?.employmentType ?? ""} required placeholder="Internship" className={inputClass}/></label>
      <label className="grid gap-2 text-sm font-medium">Department<input name="department" defaultValue={editingJob?.department ?? ""} required className={inputClass}/></label>
      <label className="grid gap-2 text-sm font-medium sm:col-span-2">Summary<textarea name="summary" defaultValue={editingJob?.summary ?? ""} required minLength={20} maxLength={500} rows={2} className="border border-neutral-300 bg-white p-3 text-sm"/></label>
      <label className="grid gap-2 text-sm font-medium sm:col-span-2">Description<textarea name="description" defaultValue={editingJob?.description ?? ""} required minLength={40} rows={5} className="border border-neutral-300 bg-white p-3 text-sm"/></label>
      <label className="grid gap-2 text-sm font-medium">Requirements (one per line)<textarea name="requirements" defaultValue={editingJob?.requirements.join("\n") ?? ""} required rows={4} className="border border-neutral-300 bg-white p-3 text-sm"/></label>
      <label className="grid gap-2 text-sm font-medium">Responsibilities (one per line)<textarea name="responsibilities" defaultValue={editingJob?.responsibilities.join("\n") ?? ""} required rows={4} className="border border-neutral-300 bg-white p-3 text-sm"/></label>
      <div className="flex flex-wrap gap-3 sm:col-span-2"><button className="min-h-12 bg-[#111611] px-5 text-sm font-semibold text-white">{editingJob ? "Save role changes" : "Save as draft"}</button>{editingJob && <button type="button" onClick={() => setEditingJob(null)} className="min-h-12 border border-neutral-300 px-5 text-sm font-semibold">Cancel editing</button>}</div>
    </form></section>
    <section><h2 className="text-2xl font-semibold">Roles</h2>{jobs.length === 0 ? <p className="mt-4 border border-neutral-200 bg-white p-5 text-sm">No hiring roles have been created.</p> : <div className="mt-4 grid gap-4">{jobs.map((job) => <article key={job.id} className="flex flex-wrap items-center justify-between gap-4 border border-neutral-200 bg-white p-5"><div><h3 className="font-semibold">{job.title}</h3><p className="mt-1 text-sm text-neutral-600">{job.slug} · {job.status} · {job.location} · {job.employmentType}</p></div><div className="flex flex-wrap gap-2">{job.status !== "ARCHIVED" && <button type="button" onClick={() => void editJob(job)} className="min-h-11 border border-neutral-300 px-3 text-sm font-semibold">Edit</button>}{job.status === "DRAFT" && <button type="button" onClick={() => void jobAction(job, "publish")} className="min-h-11 border border-neutral-300 px-3 text-sm font-semibold">Publish</button>}{job.status === "PUBLISHED" && <button type="button" onClick={() => void jobAction(job, "close")} className="min-h-11 border border-neutral-300 px-3 text-sm font-semibold">Close</button>}{job.status !== "ARCHIVED" && <button type="button" onClick={() => void jobAction(job, "archive")} className="min-h-11 border border-neutral-300 px-3 text-sm font-semibold">Archive</button>}</div></article>)}</div>}</section>
    {canManageHr && <section className="border border-neutral-200 bg-white p-5 sm:p-8"><h2 className="text-2xl font-semibold">Explicit HR access</h2><p className="mt-2 text-sm leading-6 text-neutral-600">Granting HR access changes the selected account to the isolated HR role and revokes its existing sessions. Only Super Admins can manage access.</p><div className="mt-5 flex flex-col gap-3 sm:flex-row"><label className="sr-only" htmlFor="hr-user">Select existing account for HR access</label><select id="hr-user" className={inputClass}><option value="">Select an active admin account</option>{users.filter((user) => user.accountStatus === "ACTIVE" && user.role !== "SUPER_ADMIN").map((user) => <option key={user.id} value={user.id}>{user.name || user.email || user.id} · {user.role}</option>)}</select><button type="button" onClick={() => { const select = document.getElementById("hr-user") as HTMLSelectElement | null; if (select?.value) void grant(select.value); }} className="min-h-11 bg-[#111611] px-4 text-sm font-semibold text-white">Grant HR role</button></div><h3 className="mt-7 font-semibold">Active HR accounts</h3>{grants.length === 0 ? <p className="mt-3 text-sm text-neutral-600">No active HR accounts.</p> : <ul className="mt-3 divide-y divide-neutral-200">{grants.map((grantItem) => <li key={grantItem.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"><span>{grantItem.user.name || grantItem.user.email || grantItem.userId} · {grantItem.user.accountStatus}</span><button type="button" onClick={() => void mfaCode(grantItem.userId)} className="min-h-11 border border-neutral-300 px-3 font-semibold">MFA code</button><button type="button" onClick={() => void revoke(grantItem.userId)} className="min-h-11 border border-red-300 px-3 font-semibold text-red-800">Revoke</button></li>)}</ul>}</section>}
  </div>;
}
