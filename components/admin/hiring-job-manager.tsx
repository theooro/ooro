"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { EmptyState, ErrorState, LoadingSkeleton, MetricCard, Modal, SectionCard, Tabs } from "@/components/app/app-ui";
import { emptyJobDraft, jobPayload, jobProblems, slugify, type JobDraft } from "@/lib/admin/hiring-job-form";

type Job = { id: string; slug: string; title: string; location: string; employmentType: string; department: string; status: string; publishedAt: string | null; _count?: { applications: number } };
type JobDetail = Job & { summary: string; description: string; requirements: string[]; responsibilities: string[] };
type AdminUser = { id: string; name: string | null; email: string | null; role: string; accountStatus: string };
type Grant = { id: string; userId: string; createdAt: string; user: { name: string | null; email: string | null; accountStatus: string } };
type TabId = "dashboard" | "jobs" | "applicants" | "access";

const statusLabel: Record<string, string> = { DRAFT: "Draft", PUBLISHED: "Published", CLOSED: "Closed", ARCHIVED: "Archived" };
const roleLabel = (role: string) => role.split("_").map((word) => word[0] + word.slice(1).toLowerCase()).join(" ");
const fieldClass = "mt-1.5 block min-h-11 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm font-normal";
const secondaryButton = "min-h-11 rounded-lg border border-neutral-300 px-4 text-sm font-semibold disabled:opacity-50";
const primaryButton = "min-h-11 rounded-lg bg-black px-5 text-sm font-semibold text-white disabled:opacity-50";

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401) window.location.assign("/admin/login");
    const code = payload?.error?.code;
    if (code === "MFA_REAUTH_REQUIRED") throw new Error("Verification was cancelled. Nothing was changed.");
    throw new Error(payload?.error?.message || "The request could not be completed.");
  }
  return payload?.data as T;
}
const reason = (error: unknown) => (error instanceof Error ? error.message : "The request could not be completed.");

export function HiringJobManager({ canManageHr }: { canManageHr: boolean }) {
  const [tab, setTab] = useState<TabId>("dashboard");
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [grants, setGrants] = useState<Grant[]>([]);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<JobDraft>(emptyJobDraft);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [slugEdited, setSlugEdited] = useState(false);
  const [preview, setPreview] = useState(false);
  const [selectedUser, setSelectedUser] = useState("");
  const [confirmGrant, setConfirmGrant] = useState<AdminUser | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const formRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    setBusy(true); setLoadError("");
    try {
      const [jobData, userData, grantData] = await Promise.all([
        call<{ jobs?: Job[] }>("/api/admin/hiring/jobs"),
        canManageHr ? call<{ users?: AdminUser[] }>("/api/admin/users?take=100&scope=admins") : null,
        canManageHr ? call<{ grants?: Grant[] }>("/api/admin/hiring/hr-access") : null,
      ]);
      setJobs(jobData.jobs ?? []); setUsers(userData?.users ?? []); setGrants(grantData?.grants ?? []);
    } catch (cause) { setLoadError(reason(cause)); }
    finally { setBusy(false); }
  }, [canManageHr]);
  useEffect(() => { void load(); }, [load]);

  // Runs one mutation at a time, reports the server's own message, then reloads.
  async function run(task: () => Promise<string>) {
    setBusy(true); setError(""); setNotice("");
    try { setNotice(await task()); await load(); }
    catch (cause) { setError(reason(cause)); }
    finally { setBusy(false); }
  }

  function change(field: keyof JobDraft, value: string) {
    if (field === "slug") setSlugEdited(value !== "");
    setDraft((current) => ({ ...current, [field]: value, ...(field === "title" && !editingId && !slugEdited ? { slug: slugify(value) } : {}) }));
  }
  function resetForm() { setDraft(emptyJobDraft); setEditingId(null); setSlugEdited(false); setPreview(false); }

  async function saveJob(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const problems = jobProblems(draft);
    if (problems.length) { setNotice(""); setError(problems.join(" ")); return; }
    await run(async () => {
      await call(editingId ? `/api/admin/hiring/jobs/${encodeURIComponent(editingId)}` : "/api/admin/hiring/jobs", { method: editingId ? "PATCH" : "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(jobPayload(draft)) });
      const saved = editingId ? "Role details updated." : "Draft role created. Publishing is a separate explicit action.";
      resetForm();
      return saved;
    });
  }
  async function editJob(job: Job) {
    setError(""); setNotice("");
    try {
      const { job: detail } = await call<{ job: JobDetail }>(`/api/admin/hiring/jobs/${encodeURIComponent(job.id)}`);
      setDraft({ title: detail.title, slug: detail.slug, department: detail.department, employmentType: detail.employmentType, location: detail.location, summary: detail.summary, description: detail.description, requirements: detail.requirements.join("\n"), responsibilities: detail.responsibilities.join("\n") });
      setEditingId(detail.id); setSlugEdited(true); setPreview(false);
      formRef.current?.scrollIntoView({ block: "start" });
    } catch (cause) { setError(reason(cause)); }
  }
  function jobAction(job: Job, action: "publish" | "close" | "archive") {
    if (action === "archive" && !window.confirm(`Archive “${job.title}”? Archived roles cannot be edited or published again.`)) return;
    void run(async () => {
      await call(`/api/admin/hiring/jobs/${encodeURIComponent(job.id)}/${action}`, { method: "POST" });
      return `${job.title}: ${action === "publish" ? "published" : action === "close" ? "closed" : "archived"}.`;
    });
  }
  function grant(user: AdminUser) {
    setConfirmGrant(null);
    void run(async () => {
      await call(`/api/admin/hiring/hr-access/${encodeURIComponent(user.id)}`, { method: "POST" });
      setSelectedUser("");
      return "HR access granted. The account's earlier sessions were revoked.";
    });
  }
  function revoke(item: Grant) {
    if (!window.confirm("Revoke HR access and restore the account’s prior role?")) return;
    void run(async () => {
      await call(`/api/admin/hiring/hr-access/${encodeURIComponent(item.userId)}`, { method: "DELETE" });
      return "HR access revoked and prior role restored.";
    });
  }
  function mfaCode(item: Grant) {
    if (!window.confirm("Issue a new MFA enrolment code? The account is signed out and must set up its authenticator again.")) return;
    void run(async () => {
      const data = await call<{ enrollmentCode?: string }>(`/api/admin/users/${encodeURIComponent(item.userId)}/mfa-reset`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ reason: "New enrolment code for HR access" }) });
      if (!data?.enrollmentCode) throw new Error("The enrolment code could not be issued.");
      return `One-time enrolment code: ${data.enrollmentCode}. Give it to the account owner directly. It expires in 24 hours and is not shown again.`;
    });
  }

  if (!jobs) return loadError
    ? <ErrorState title="Hiring data could not be loaded" description={loadError} onRetry={() => void load()} />
    : <div role="status" aria-live="polite" className="space-y-3"><span className="sr-only">Loading hiring data…</span><LoadingSkeleton className="h-10 w-full" /><LoadingSkeleton className="h-48 w-full" /></div>;

  const count = (status: string) => jobs.filter((job) => job.status === status).length;
  const applications = jobs.reduce((total, job) => total + (job._count?.applications ?? 0), 0);
  const eligible = users.filter((user) => user.accountStatus === "ACTIVE" && user.role !== "SUPER_ADMIN" && user.role !== "HR");
  const input = (name: keyof JobDraft, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) =>
    <label className="block text-sm font-medium">{label}<input name={name} value={draft[name]} onChange={(event) => change(name, event.target.value)} required className={fieldClass} {...extra} /></label>;
  const textarea = (name: keyof JobDraft, label: string, rows: number, extra: React.TextareaHTMLAttributes<HTMLTextAreaElement> = {}, wide = false) =>
    <label className={`block text-sm font-medium ${wide ? "sm:col-span-2" : ""}`}>{label}<textarea name={name} value={draft[name]} onChange={(event) => change(name, event.target.value)} required rows={rows} className={fieldClass} {...extra} /></label>;
  const shown = jobPayload(draft);
  const tabs = [{ id: "dashboard", label: "Dashboard" }, { id: "jobs", label: "Job openings" }, { id: "applicants", label: "Applicants" }, ...(canManageHr ? [{ id: "access", label: "HR access" }] : [])];

  return <div className="space-y-5">
    <Tabs items={tabs} active={tab} onChange={(id) => { setTab(id as TabId); setError(""); setNotice(""); }} />
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p aria-live="polite" role={error ? "alert" : "status"} className={`min-w-0 break-words text-sm ${error ? "text-red-800" : "text-neutral-700"}`}>{error || notice}</p>
      <button type="button" disabled={busy} onClick={() => void load()} className={secondaryButton}>{busy ? "Working…" : "Refresh"}</button>
    </div>
    {loadError && <ErrorState title="Refresh failed" description={`${loadError} The data below may be out of date.`} onRetry={() => void load()} />}

    {tab === "dashboard" && <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      <MetricCard label="Published roles" value={count("PUBLISHED")} detail="Visible on the careers page" />
      <MetricCard label="Draft roles" value={count("DRAFT")} detail="Not public" />
      <MetricCard label="Closed roles" value={count("CLOSED")} detail="No longer accepting applications" />
      <MetricCard label="Archived roles" value={count("ARCHIVED")} />
      <MetricCard label="Applications on file" value={applications} detail="Details are visible to HR accounts only" />
      {canManageHr && <MetricCard label="Active HR accounts" value={grants.length} />}
    </div>}

    {tab === "jobs" && <div className="space-y-5">
      <section>
        <h2 className="text-lg font-semibold">Roles</h2>
        {jobs.length === 0 ? <div className="mt-3"><EmptyState title="No roles yet" description="No hiring roles have been created. Save a draft below to start." /></div>
          : <div className="mt-3 grid gap-3">{jobs.map((job) => <article key={job.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-neutral-200 bg-white p-4">
            <div className="min-w-0"><h3 className="break-words font-semibold">{job.title}</h3><p className="mt-1 break-words text-sm text-neutral-600">{statusLabel[job.status] ?? job.status} · {job.department} · {job.location} · {job.employmentType} · /careers/{job.slug}</p></div>
            <div className="flex flex-wrap gap-2">
              {job.status !== "ARCHIVED" && <button type="button" onClick={() => void editJob(job)} className={secondaryButton}>Edit</button>}
              {job.status === "DRAFT" && <button type="button" disabled={busy} onClick={() => jobAction(job, "publish")} className={secondaryButton}>Publish</button>}
              {job.status === "PUBLISHED" && <button type="button" disabled={busy} onClick={() => jobAction(job, "close")} className={secondaryButton}>Close</button>}
              {job.status !== "ARCHIVED" && <button type="button" disabled={busy} onClick={() => jobAction(job, "archive")} className={secondaryButton}>Archive</button>}
            </div>
          </article>)}</div>}
      </section>

      <div ref={formRef}><SectionCard title={editingId ? "Edit role details" : "Create a draft role"} description="Saving never publishes. Salary, closing date, experience level, work mode and number of openings are not stored by the system, so include them in the description if needed.">
        <form onSubmit={saveJob} className="grid gap-4 sm:grid-cols-2">
          {input("title", "Title", { minLength: 3, maxLength: 140 })}
          {input("slug", "URL slug", { pattern: "[a-z0-9]+(-[a-z0-9]+)*", maxLength: 100 })}
          {input("department", "Department", { minLength: 2, maxLength: 100 })}
          {input("employmentType", "Employment type", { minLength: 2, maxLength: 80, placeholder: "Full time, Internship…" })}
          {input("location", "Location", { minLength: 2, maxLength: 120 })}
          {textarea("summary", "Summary", 2, { minLength: 20, maxLength: 500 }, true)}
          {textarea("description", "Description", 6, { minLength: 40, maxLength: 12000 }, true)}
          {textarea("requirements", "Requirements (one per line)", 4)}
          {textarea("responsibilities", "Responsibilities (one per line)", 4)}
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <button type="submit" disabled={busy} className={primaryButton}>{editingId ? "Save role changes" : "Save as draft"}</button>
            <button type="button" aria-expanded={preview} onClick={() => setPreview((value) => !value)} className={secondaryButton}>{preview ? "Hide preview" : "Preview draft"}</button>
            {(editingId || draft !== emptyJobDraft) && <button type="button" onClick={resetForm} className={secondaryButton}>{editingId ? "Cancel editing" : "Clear form"}</button>}
          </div>
        </form>
        {preview && <div data-testid="job-preview" className="mt-5 break-words rounded-xl border border-dashed border-neutral-300 p-4 text-sm leading-6">
          <p className="text-neutral-600">Draft preview. This is not published.</p>
          <h3 className="mt-2 text-xl font-semibold">{shown.title || "Untitled role"}</h3>
          <p className="text-neutral-600">{[shown.department, shown.location, shown.employmentType].filter(Boolean).join(" · ")}</p>
          <p className="mt-3 font-medium">{shown.summary}</p>
          <p className="mt-3 whitespace-pre-wrap">{shown.description}</p>
          {([["What you will do", shown.responsibilities], ["What we look for", shown.requirements]] as const).map(([heading, items]) => items.length > 0 && <div key={heading} className="mt-3"><h4 className="font-semibold">{heading}</h4><ul className="list-disc pl-5">{items.map((item, index) => <li key={index}>{item}</li>)}</ul></div>)}
        </div>}
      </SectionCard></div>
    </div>}

    {tab === "applicants" && <SectionCard title="Applications by role" description="Names, cover letters and resumes are private to HR accounts, which sign in separately at /hr/login with MFA. Admin accounts see counts only.">
      {applications === 0 ? <EmptyState title="No applications on file" description="Applications submitted through the careers page will be counted here." />
        : <ul className="divide-y divide-neutral-200">{jobs.filter((job) => job._count?.applications).map((job) => <li key={job.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"><span className="min-w-0 break-words font-medium">{job.title} <span className="font-normal text-neutral-600">· {statusLabel[job.status] ?? job.status}</span></span><span>{job._count!.applications} {job._count!.applications === 1 ? "application" : "applications"}</span></li>)}</ul>}
    </SectionCard>}

    {tab === "access" && canManageHr && <SectionCard title="Explicit HR access" description="Converts an existing administrator account to the isolated HR role. Only Super Admins can manage access, and Super Admin accounts cannot be converted.">
      <div className="flex flex-col gap-3 sm:flex-row">
        <label className="sr-only" htmlFor="hr-user">Select existing account for HR access</label>
        <select id="hr-user" value={selectedUser} onChange={(event) => setSelectedUser(event.target.value)} className={`${fieldClass} sm:mt-0`}>
          <option value="">{eligible.length ? "Select an active admin account" : "No eligible accounts"}</option>
          {eligible.map((user) => <option key={user.id} value={user.id}>{user.name || user.email || "Unnamed account"} · {roleLabel(user.role)}</option>)}
        </select>
        <button type="button" disabled={!selectedUser || busy} onClick={() => { setAcknowledged(false); setConfirmGrant(eligible.find((user) => user.id === selectedUser) ?? null); }} className={`${primaryButton} shrink-0`}>Grant HR role</button>
      </div>
      <h3 className="mt-6 font-semibold">Active HR accounts</h3>
      {grants.length === 0 ? <p className="mt-3 text-sm text-neutral-600">No active HR accounts.</p> : <ul className="mt-3 divide-y divide-neutral-200">{grants.map((item) => <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
        <span className="min-w-0 break-words">{item.user.name || item.user.email || "Unnamed account"} · {roleLabel(item.user.accountStatus)}</span>
        <span className="flex gap-2"><button type="button" disabled={busy} onClick={() => mfaCode(item)} className={secondaryButton}>MFA code</button><button type="button" disabled={busy} onClick={() => revoke(item)} className="min-h-11 rounded-lg border border-red-300 px-4 text-sm font-semibold text-red-800 disabled:opacity-50">Revoke</button></span>
      </li>)}</ul>}
    </SectionCard>}

    {confirmGrant && <Modal title="Convert this account to HR?" onClose={() => setConfirmGrant(null)}>
      <p className="break-words text-sm font-medium">{confirmGrant.name || confirmGrant.email} · currently {roleLabel(confirmGrant.role)}</p>
      <ul className="mt-3 list-disc space-y-1 pl-5 text-sm leading-6">
        <li>The account loses its {roleLabel(confirmGrant.role)} role and all admin workspace access. An account holds one role only.</li>
        <li>All of its current sessions are revoked immediately.</li>
        <li>It signs in at /hr/login, and MFA remains mandatory.</li>
        <li>It can read, download and delete applicants’ private data and resumes.</li>
        <li>Revoking HR access restores the previous role and signs the account out again.</li>
      </ul>
      <label className="mt-3 flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} />I understand these consequences.</label>
      <div className="mt-4 flex flex-wrap justify-end gap-2"><button type="button" onClick={() => setConfirmGrant(null)} className={secondaryButton}>Cancel</button><button type="button" disabled={!acknowledged} onClick={() => grant(confirmGrant)} className={primaryButton}>Convert to HR</button></div>
    </Modal>}
  </div>;
}
