"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

export type Conflict = { id: string; name: string | null; email: string | null; phone: string | null; role: string; accountStatus: string };
export type Account = Conflict & { deactivatedAt?: string | null; deletedAt?: string | null; isPrimaryOwner?: boolean };
export type AccountAction = "view" | "edit" | "password-reset" | "revoke-sessions" | "mfa-reset" | "deactivate" | "restore" | "delete" | "purge";

const roles = ["ADMIN", "SUPER_ADMIN", "OPERATIONS", "FINANCE", "SUPPORT"];
const field = "mt-1.5 block min-h-11 w-full rounded-lg border border-neutral-300 bg-white px-3 text-base outline-none focus:border-black focus:ring-2 focus:ring-black/10 disabled:opacity-50";
const titles: Record<AccountAction, string> = {
  view: "Account details", edit: "Edit account", "password-reset": "Send password reset link", "revoke-sessions": "Revoke sessions",
  "mfa-reset": "Reset MFA", deactivate: "Deactivate account", restore: "Restore account", delete: "Delete account", purge: "Delete permanently",
};
const effects: Partial<Record<AccountAction, string>> = {
  "password-reset": "A one-time reset link is emailed to the account. You will not see it.",
  "revoke-sessions": "Every active session for this account ends now.",
  "mfa-reset": "Their sessions end and you get a one-time code they need to enrol again.",
  deactivate: "Sign-in is blocked and sessions end. All records are kept and the account can be restored.",
  restore: "The account returns to the status it had before it was closed.",
  delete: "The account is closed and marked deleted. Records, campaign history and audit logs are kept, and it can be restored.",
  purge: "This cannot be undone. It is refused if any record still depends on the account.",
};
type Details = {
  user: Account & { createdAt: string; emailVerifiedAt: string | null; phoneVerifiedAt: string | null };
  activeSessions: number;
  dependencies: Record<string, number>;
  history: { id: string; action: string; createdAt: string; after: { reason?: string } | null }[];
};

export function AccountDialog({ user, action, onClose, onDone }: { user: Account; action: AccountAction; onClose: () => void; onDone: (message: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [details, setDetails] = useState<Details | null>(null);
  const [error, setError] = useState("");
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState("");
  const isAdmin = roles.includes(user.role);

  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    if (action !== "view") return;
    void fetch(`/api/admin/users/${user.id}`, { cache: "no-store" }).then(async (response) => {
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message);
      setDetails(result.data);
    }).catch(() => setError("Unable to load this account."));
  }, [action, user.id]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(""); setConflicts([]);
    const form = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    let body: Record<string, string> = { reason: form.reason ?? "" };
    if (action === "edit") {
      const current: Record<string, string> = { name: user.name ?? "", email: user.email ?? "", phone: user.phone ?? "", role: user.role, accountStatus: user.accountStatus };
      // Send only what changed, so untouched sign-in details keep their sessions.
      for (const [key, value] of Object.entries(form)) if (key !== "reason" && value !== current[key]) body[key] = value;
      if (Object.keys(body).length === 1) return setError("Nothing has changed.");
    }
    if (action === "purge") body = { ...body, confirm: form.confirm ?? "" };
    setBusy(true);
    const path = `/api/admin/users/${user.id}${action === "edit" || action === "delete" ? "" : `/${action}`}`;
    try {
      const response = await fetch(path, { method: action === "edit" ? "PATCH" : action === "delete" ? "DELETE" : "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok) {
        setConflicts(result.error?.conflicts ?? []);
        throw new Error(result.error?.message ?? "Request failed. Please try again.");
      }
      if (result.data?.enrollmentCode) setCode(result.data.enrollmentCode);
      else onDone(action === "password-reset" ? "Password reset link sent." : "Changes saved successfully.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Request failed. Please try again.");
    } finally { setBusy(false); }
  }

  const shown = details?.user;
  return <dialog ref={dialog} aria-labelledby="account-dialog-title" onCancel={(event) => { event.preventDefault(); onClose(); }} className="m-auto max-h-[90vh] w-[min(94vw,32rem)] overflow-y-auto rounded-xl bg-white p-6 text-neutral-900 backdrop:bg-black/60">
    <h2 id="account-dialog-title" className="text-lg font-semibold">{titles[action]}</h2>
    <p className="mt-1 break-all text-sm text-neutral-500">{user.name || "Unnamed account"} · {user.email || user.phone}</p>
    {error && <p role="alert" className="mt-4 text-sm text-red-700">{error}</p>}
    {conflicts.map((other) => <p key={other.id} className="mt-2 break-all rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs">Already used by {other.name || "an unnamed account"} · {[other.email, other.phone, other.role, other.accountStatus].filter(Boolean).join(" · ")}</p>)}
    {code ? <div className="mt-4 space-y-4"><p role="status" className="text-sm">One-time enrolment code: <strong className="font-mono">{code}</strong>. Give it to the account owner directly. It expires in 24 hours and is not shown again.</p><button type="button" className="min-h-11 rounded-lg bg-black px-4 text-sm font-medium text-white" onClick={() => onDone("Multi-factor sign-in reset.")}>Done</button></div>
      : action === "view" ? <div className="mt-4 space-y-4 text-sm">
        {!shown ? !error && <p>Loading…</p> : <>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">{[
            ["Email", shown.email ? `${shown.email}${shown.emailVerifiedAt ? " (verified)" : ""}` : "—"],
            ["Mobile", shown.phone ? `${shown.phone}${shown.phoneVerifiedAt ? " (verified)" : ""}` : "—"],
            ["Role", shown.role], ["Status", shown.accountStatus], ["Created", new Date(shown.createdAt).toLocaleString()],
            ["Active sessions", String(details.activeSessions)],
            ["Linked records", Object.entries(details.dependencies).filter(([, count]) => count).map(([key, count]) => `${key}: ${count}`).join(", ") || "None"],
          ].map(([label, value]) => <div key={label} className="contents"><dt className="text-neutral-500">{label}</dt><dd className="break-all">{value}</dd></div>)}</dl>
          {details.history.length > 0 && <ul className="space-y-1 border-t border-neutral-100 pt-3 text-xs text-neutral-600">{details.history.map((entry) => <li key={entry.id}>{new Date(entry.createdAt).toLocaleString()} · {entry.action.replaceAll("_", " ")}{entry.after?.reason ? ` · ${entry.after.reason}` : ""}</li>)}</ul>}
        </>}
        <button type="button" onClick={onClose} className="min-h-11 rounded-lg border border-neutral-300 px-4">Close</button>
      </div>
      : <form onSubmit={submit} className="mt-4 space-y-4">
        {effects[action] && <p className="text-sm text-neutral-600">{effects[action]}</p>}
        {action === "edit" && <>
          <label className="block text-sm font-medium">Full name<input name="name" required maxLength={120} defaultValue={user.name ?? ""} className={field} /></label>
          <label className="block text-sm font-medium">Email address<input name="email" type="email" required={Boolean(user.email)} defaultValue={user.email ?? ""} className={field} /></label>
          <label className="block text-sm font-medium">Mobile number<input name="phone" required={Boolean(user.phone)} defaultValue={user.phone ?? ""} className={field} /></label>
          <label className="block text-sm font-medium">Assigned role<select name="role" defaultValue={user.role} disabled={!isAdmin || user.isPrimaryOwner} className={field}>{(isAdmin ? roles : [user.role]).map((role) => <option key={role} value={role}>{role.replaceAll("_", " ")}</option>)}</select></label>
          {!user.deactivatedAt && !user.isPrimaryOwner && (isAdmin || user.role === "HR") && <label className="block text-sm font-medium">Account status<select name="accountStatus" defaultValue={user.accountStatus} className={field}>{[...new Set([user.accountStatus, "ACTIVE", "SUSPENDED"])].map((status) => <option key={status} value={status}>{status}</option>)}</select></label>}
        </>}
        {action === "purge" && <label className="block text-sm font-medium">Type <span className="break-all font-mono">{user.email || user.phone || user.id}</span> to confirm<input name="confirm" required autoComplete="off" className={field} /></label>}
        <label className="block text-sm font-medium">Reason (recorded in the audit log)<input name="reason" required minLength={3} maxLength={500} className={field} /></label>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="min-h-11 rounded-lg border border-neutral-300 px-4 text-sm">Cancel</button>
          <button type="submit" disabled={busy} className={`min-h-11 rounded-lg px-4 text-sm font-medium text-white disabled:opacity-50 ${action === "delete" || action === "purge" ? "bg-red-700" : "bg-black"}`}>{busy ? "Working…" : action === "edit" ? "Save changes" : titles[action]}</button>
        </div>
      </form>}
  </dialog>;
}
