"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, KeyRound, MailPlus, RefreshCw, Users, X } from "lucide-react";
import { PageHeader, SectionCard, StatusBadge } from "@/components/app/app-ui";
import { AccountDialog, type Account, type AccountAction, type Conflict } from "./account-dialog";

const roles = ["ADMIN", "SUPER_ADMIN", "OPERATIONS", "FINANCE", "SUPPORT"] as const;
type Invite = { id: string; email: string; name: string; role: string; expiresAt: string; acceptedAt: string | null; revokedAt: string | null; conflicts?: Conflict[] };
const PAGE_SIZE = 100;
const smallButton = "min-h-10 rounded-lg border border-neutral-300 bg-white px-3 text-xs font-medium transition hover:border-neutral-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-black disabled:opacity-50";

function invitationStatus(invite: Invite) {
  if (invite.acceptedAt) return "Accepted";
  if (invite.revokedAt) return "Revoked";
  return new Date(invite.expiresAt) < new Date() ? "Expired" : "Pending";
}

export function AdminUsersPage({ actorId, isOwner }: { actorId: string; isOwner: boolean }) {
  const [users, setUsers] = useState<Account[]>([]);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<{ user: Account; action: AccountAction } | null>(null);
  const [existing, setExisting] = useState<Conflict | null>(null);
  const [totalUsers, setTotalUsers] = useState(0);
  const [pageIndex, setPageIndex] = useState(0);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [totalInvites, setTotalInvites] = useState(0);
  const [pendingInviteTotal, setPendingInviteTotal] = useState(0);
  const [invitePageIndex, setInvitePageIndex] = useState(0);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<string>("OPERATIONS");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [userResponse, inviteResponse] = await Promise.all([
        fetch(`/api/admin/users?skip=${pageIndex * PAGE_SIZE}&take=${PAGE_SIZE}${query ? `&search=${encodeURIComponent(query)}` : ""}`, { cache: "no-store" }),
        fetch(`/api/admin/users/invitations?skip=${invitePageIndex * PAGE_SIZE}&take=${PAGE_SIZE}`, { cache: "no-store" }),
      ]);
      if (!userResponse.ok || !inviteResponse.ok) throw new Error("Unable to load administrator accounts. Confirm Super Admin access and try again.");
      const [userPayload, invitePayload] = await Promise.all([userResponse.json(), inviteResponse.json()]);
      setUsers(userPayload.data?.users ?? []);
      setTotalUsers(userPayload.data?.total ?? 0);
      setInvites(invitePayload.data?.items ?? []);
      setTotalInvites(invitePayload.data?.total ?? 0);
      setPendingInviteTotal(invitePayload.data?.pendingTotal ?? 0);
      setLoaded(true);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "Unable to load administrator accounts.";
      setError(message);
      throw reason;
    } finally {
      setLoading(false);
    }
  }, [pageIndex, invitePageIndex, query]);

  useEffect(() => { void load().catch(() => undefined); }, [load]);

  const activeAdmins = useMemo(() => users.filter((user) => user.accountStatus === "ACTIVE").length, [users]);

  async function request(path: string, method: string, body?: unknown) {
    setBusy(true);
    setError("");
    setNotice("");
    setExisting(null);
    try {
      const response = await fetch(path, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok) {
        const conflict: Conflict | undefined = result.error?.conflicts?.[0];
        if (conflict) setExisting(conflict);
        throw new Error(result.error?.message ?? "Request failed. Please try again.");
      }
      const invited = method === "POST" && path.endsWith("/invitations");
      setNotice(invited ? "Invitation sent. After setting a password the recipient also needs an enrolment code: use Reset MFA on their account." : "Changes saved successfully.");
      if (invited) { setName(""); setEmail(""); }
      try { await load(); }
      catch { setError("Changes saved, but the list could not refresh. Use Refresh to load the latest accounts before making another change."); }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Request failed. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  function reissue(invite: Invite) {
    setName(invite.name); setEmail(invite.email); setRole(invite.role);
    void request(`/api/admin/users/invitations/${invite.id}/revoke`, "POST").then(() => setNotice("Invitation revoked. Check the details below, then send it again."));
  }

  const refresh = () => { setNotice(""); void load().catch(() => undefined); };
  const summary = [
    { label: isOwner ? "All accounts" : "Administrators", value: loading && !loaded ? "—" : totalUsers },
    { label: "Active on this page", value: loading && !loaded ? "—" : activeAdmins },
    { label: "Invitations pending", value: loading && !loaded ? "—" : pendingInviteTotal },
  ];

  return <div className="space-y-7 sm:space-y-8" aria-busy={loading || busy}>
    <PageHeader title="Team access" description={isOwner ? "Invite administrators and manage every registered account." : "Invite administrators. Only the primary owner can change accounts."} action={<button type="button" onClick={refresh} disabled={loading || busy} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-neutral-300 bg-white px-4 py-2.5 text-sm font-medium text-neutral-800 transition hover:border-neutral-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-black focus-visible:ring-offset-2 disabled:cursor-wait disabled:opacity-50"><RefreshCw size={15} className={loading ? "animate-spin" : ""} />Refresh</button>} />

    <section aria-label="Access overview" className="grid grid-cols-1 divide-y divide-neutral-200 overflow-hidden rounded-xl border border-neutral-200 bg-white sm:grid-cols-3 sm:divide-x sm:divide-y-0">
      {summary.map(({ label, value }) => <div key={label} className="flex min-h-16 items-center justify-between gap-4 px-4 py-3 sm:px-5"><p className="text-sm text-neutral-600">{label}</p><p className="text-lg font-semibold tabular-nums text-neutral-950">{value}</p></div>)}
    </section>

    {error && <div role="alert" className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900"><X size={17} className="mt-0.5 shrink-0 text-red-700" /><div className="min-w-0 flex-1">{error}<button type="button" className="ml-3 font-medium underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-black" onClick={() => void load().catch(() => undefined)}>Try again</button></div></div>}
    {notice && <div role="status" className="flex items-start gap-2 rounded-xl border border-[#d9e8a4] bg-[#f7fadf] px-4 py-3 text-sm text-neutral-800"><Check size={16} className="mt-0.5 shrink-0 text-[#53651a]" />{notice}</div>}

    <SectionCard title="Invite a team member" description="Send a secure activation link and assign only the access they need.">
      <form onSubmit={(event) => { event.preventDefault(); void request("/api/admin/users/invitations", "POST", { name, email, role }); }} className="grid gap-4 sm:grid-cols-2 xl:grid-cols-[1fr_1.2fr_1fr_auto] xl:items-end">
        <label className="block text-sm font-medium text-neutral-800">Full name<input required value={name} onChange={(event) => setName(event.target.value)} placeholder="Name" autoComplete="name" className="mt-2 block min-h-12 w-full rounded-lg border border-neutral-300 bg-white px-4 py-3 text-base outline-none transition placeholder:text-neutral-400 focus:border-black focus:ring-2 focus:ring-black/10" /></label>
        <label className="block text-sm font-medium text-neutral-800">Work email<input type="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@company.com" autoComplete="email" className="mt-2 block min-h-12 w-full rounded-lg border border-neutral-300 bg-white px-4 py-3 text-base outline-none transition placeholder:text-neutral-400 focus:border-black focus:ring-2 focus:ring-black/10" /></label>
        <label className="block text-sm font-medium text-neutral-800">Access role<select value={role} onChange={(event) => setRole(event.target.value)} className="mt-2 block min-h-12 w-full rounded-lg border border-neutral-300 bg-white px-4 py-3 text-base outline-none transition focus:border-black focus:ring-2 focus:ring-black/10">{roles.map((item) => <option key={item} value={item}>{item.replaceAll("_", " ")}</option>)}</select></label>
        <button type="submit" disabled={busy || loading} className="inline-flex min-h-12 self-end justify-self-start items-center justify-center gap-2 rounded-lg bg-[var(--brand-yellow)] px-5 py-3 text-sm font-semibold text-black transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-black focus-visible:ring-offset-2 disabled:cursor-wait disabled:opacity-50 xl:min-w-44">{busy ? <RefreshCw size={15} className="animate-spin" /> : <MailPlus size={16} />}{busy ? "Sending…" : "Send invitation"}</button>
      </form>
      {isOwner && existing && <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
        <p><strong>{existing.name || "Unnamed account"}</strong> already uses these details: {existing.email || "no email"} · {existing.phone || "no mobile"} · {existing.role.replaceAll("_", " ")} · {existing.accountStatus}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className={smallButton} onClick={() => setOpen({ user: existing, action: "edit" })}>Correct this account</button>
          {existing.email?.toLowerCase() === email.trim().toLowerCase() && <button type="button" className={smallButton} disabled={busy} onClick={() => void request("/api/admin/users/invitations", "POST", { name, email, role, existingUserId: existing.id })}>Invite this existing account as {role.replaceAll("_", " ")}</button>}
        </div>
      </div>}
      <p className="mt-4 flex items-start gap-2 border-t border-neutral-100 pt-4 text-xs leading-5 text-neutral-500"><KeyRound size={14} className="mt-0.5 shrink-0" />Invitation links expire in 48 hours. New administrators create their password from the secure link.</p>
    </SectionCard>

    <SectionCard title={isOwner ? "Accounts" : "Administrators"} description={isOwner ? "Changes to sign-in details, roles or status end that account’s sessions." : "Read only."}>
      {isOwner && <form role="search" className="mb-4 flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); setPageIndex(0); setQuery(search.trim()); }}><input type="search" aria-label="Search accounts" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Name, email or mobile" className="min-h-11 min-w-0 flex-1 rounded-lg border border-neutral-300 bg-white px-4 text-base outline-none focus:border-black focus:ring-2 focus:ring-black/10" /><button type="submit" className={smallButton}>Search</button></form>}
      {totalUsers > PAGE_SIZE && <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#f7f7f4] px-3 py-2.5 text-sm"><p className="text-neutral-600">Showing {pageIndex * PAGE_SIZE + 1}–{Math.min((pageIndex + 1) * PAGE_SIZE, totalUsers)} of {totalUsers} accounts</p><div className="flex gap-2"><button type="button" disabled={pageIndex === 0 || loading} onClick={() => setPageIndex((page) => Math.max(0, page - 1))} className={smallButton}>Previous</button><button type="button" disabled={(pageIndex + 1) * PAGE_SIZE >= totalUsers || loading} onClick={() => setPageIndex((page) => page + 1)} className={smallButton}>Next</button></div></div>}
      {loading && !loaded ? <div className="space-y-3 py-3" aria-label="Loading accounts"><div className="h-14 animate-pulse rounded-lg bg-neutral-100" /><div className="h-14 animate-pulse rounded-lg bg-neutral-100" /></div> : users.length === 0 ? <div className="rounded-xl border border-dashed border-neutral-300 bg-[#fafaf8] px-6 py-12 text-center"><Users className="mx-auto text-neutral-400" size={24} /><p className="mt-3 text-sm font-medium">No accounts found</p></div> :
        <ul aria-label="Accounts" className="divide-y divide-neutral-100 rounded-xl border border-neutral-200">{users.map((user) => <li key={user.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="min-w-0"><p className="text-sm font-semibold text-neutral-900">{user.name || "Unnamed account"}{user.id === actorId && <span className="ml-2 text-xs font-normal text-neutral-500">You</span>}{user.isPrimaryOwner && <span className="ml-2 text-xs font-normal text-neutral-500">Primary owner</span>}</p><p className="mt-1 break-all text-xs text-neutral-500">{[user.email, user.phone, user.role.replaceAll("_", " ")].filter(Boolean).join(" · ")}</p></div>
          <div className="ml-auto flex items-center gap-3"><StatusBadge tone={user.accountStatus === "ACTIVE" ? "yellow" : "neutral"}>{user.accountStatus.replaceAll("_", " ")}</StatusBadge>{isOwner && <ActionsMenu user={user} isSelf={user.id === actorId} onSelect={(action) => setOpen({ user, action })} />}</div>
        </li>)}</ul>}
    </SectionCard>

    <SectionCard title="Invitations" description="Track pending, accepted, expired, and revoked access links.">
      {totalInvites > PAGE_SIZE && <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#f7f7f4] px-3 py-2.5 text-sm"><p className="text-neutral-600">Showing {invitePageIndex * PAGE_SIZE + 1}–{Math.min((invitePageIndex + 1) * PAGE_SIZE, totalInvites)} of {totalInvites} invitations</p><div className="flex gap-2"><button type="button" disabled={invitePageIndex === 0 || loading} onClick={() => setInvitePageIndex((page) => Math.max(0, page - 1))} className="min-h-10 rounded-lg border border-neutral-300 bg-white px-3 font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-black disabled:opacity-40">Previous</button><button type="button" disabled={(invitePageIndex + 1) * PAGE_SIZE >= totalInvites || loading} onClick={() => setInvitePageIndex((page) => page + 1)} className="min-h-10 rounded-lg border border-neutral-300 bg-white px-3 font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-black disabled:opacity-40">Next</button></div></div>}
      {loading && !loaded ? <div className="h-16 animate-pulse rounded-lg bg-neutral-100" aria-label="Loading invitations" /> : invites.length === 0 ? <p className="rounded-xl bg-[#fafaf8] px-4 py-8 text-center text-sm text-neutral-500">No invitations have been sent yet.</p> : <ul className="divide-y divide-neutral-100">{invites.map((invite) => { const status = invitationStatus(invite); return <li key={invite.id} className="flex flex-wrap items-center justify-between gap-4 py-4 first:pt-0 last:pb-0"><div className="min-w-0"><p className="truncate text-sm font-semibold text-neutral-900">{invite.name || invite.email}</p><p className="mt-1 break-all text-xs text-neutral-500">{invite.email} · {invite.role.replaceAll("_", " ")}</p></div><div className="flex items-center gap-3"><StatusBadge tone={status === "Pending" ? "yellow" : "neutral"}>{status}</StatusBadge>{isOwner && !invite.acceptedAt && !invite.revokedAt && <button type="button" disabled={busy} className={smallButton} onClick={() => { if (confirm(`Revoke and reissue the invitation for ${invite.email}?`)) reissue(invite); }}>Reissue</button>}{status === "Pending" && <button type="button" disabled={busy} className="min-h-10 rounded-lg border border-neutral-300 px-3 text-xs font-medium transition hover:border-red-300 hover:bg-red-50 hover:text-red-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-700 disabled:opacity-50" onClick={() => { if (confirm(`Revoke the invitation for ${invite.email}?`)) void request(`/api/admin/users/invitations/${invite.id}/revoke`, "POST"); }}>Revoke invitation</button>}</div>{invite.conflicts?.map((conflict) => <div key={conflict.id} className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950"><span className="min-w-0 break-all">Conflicts with {conflict.name || "an unnamed account"} · {[conflict.email, conflict.phone, conflict.role.replaceAll("_", " "), conflict.accountStatus].filter(Boolean).join(" · ")}</span><button type="button" className={smallButton} onClick={() => setOpen({ user: conflict, action: "view" })}>View account</button></div>)}</li>; })}</ul>}
    </SectionCard>
    {isOwner && open && <AccountDialog key={`${open.user.id}-${open.action}`} user={open.user} action={open.action} onClose={() => setOpen(null)} onDone={(message) => { setOpen(null); setExisting(null); setNotice(message); void load().catch(() => undefined); }} />}
  </div>;
}

function ActionsMenu({ user, isSelf, onSelect }: { user: Account; isSelf: boolean; onSelect: (action: AccountAction) => void }) {
  const [open, setOpen] = useState(false);
  const closed = Boolean(user.deactivatedAt);
  const resettable = Boolean(user.email) && user.accountStatus === "ACTIVE" && (roles as readonly string[]).includes(user.role);
  const items: [AccountAction, string, boolean][] = [
    ["view", "View account details", true],
    ["edit", "Edit account", !user.deletedAt],
    ["password-reset", "Send password reset link", resettable],
    ["revoke-sessions", "Revoke sessions", !closed],
    ["mfa-reset", "Reset MFA", !closed && !isSelf && (user.role === "HR" || (roles as readonly string[]).includes(user.role))],
    ["deactivate", "Deactivate account", !closed && !user.isPrimaryOwner],
    ["restore", "Restore account", closed],
    ["delete", "Delete account", !user.deletedAt && !user.isPrimaryOwner],
    ["purge", "Delete permanently", Boolean(user.deletedAt)],
  ];
  return <div className="relative" onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
    <button type="button" aria-haspopup="true" aria-expanded={open} aria-label={`Actions for ${user.name || user.email || user.phone}`} className={smallButton} onClick={(event) => { event.currentTarget.focus(); setOpen((value) => !value); }}>Actions</button>
    {open && <ul className="absolute right-0 z-20 mt-1 w-60 rounded-xl border border-neutral-200 bg-white p-1 shadow-xl">{items.filter(([, , shown]) => shown).map(([action, label]) => <li key={action}><button type="button" className={`block min-h-11 w-full rounded-lg px-3 text-left text-sm hover:bg-neutral-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-black ${action === "delete" || action === "purge" ? "text-red-700" : "text-neutral-800"}`} onClick={() => { setOpen(false); onSelect(action); }}>{label}</button></li>)}</ul>}
  </div>;
}
