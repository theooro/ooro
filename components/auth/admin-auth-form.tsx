"use client";
import { useRef, useState, type FormEvent } from "react";
import { safeStaffReturnPath } from "@/lib/auth/safe-staff-return";
export function AdminAuthForm() {
  const [error, setError] = useState(""); const [busy, setBusy] = useState(false); const [show, setShow] = useState(false); const pending = useRef(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (pending.current) return;
    const form = new FormData(event.currentTarget);
    pending.current = true; setBusy(true); setError("");
    try {
      const response = await fetch("/api/auth/admin/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: form.get("email"), password: form.get("password") }), signal: AbortSignal.timeout(20000) });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.data?.user) { setError(payload?.error?.message || "Invalid email or password."); return; }
      location.assign(safeStaffReturnPath(new URLSearchParams(location.search).get("next")));
    } catch { setError("Unable to connect. Your details remain here; retry sign in manually."); }
    finally { pending.current = false; setBusy(false); }
  }
  return <form onSubmit={submit} className="space-y-5" aria-busy={busy}>
    <label className="block text-sm font-medium">Admin email<input required type="email" name="email" autoComplete="username" maxLength={254} className="mt-2 block min-h-12 w-full rounded-[9px] border border-neutral-300 bg-white px-4 py-3 text-sm"/></label>
    <label className="block text-sm font-medium">Password<div className="relative mt-2"><input required maxLength={128} type={show ? "text" : "password"} name="password" autoComplete="current-password" className="block min-h-12 w-full rounded-[9px] border border-neutral-300 bg-white px-4 py-3 pr-20 text-sm"/><button type="button" className="absolute right-1 top-1 min-h-10 px-3" aria-pressed={show} onClick={() => setShow(!show)}>{show ? "Hide" : "Show"}</button></div></label>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <button disabled={busy} className="min-h-12 w-full rounded-[9px] bg-black px-4 py-3.5 text-sm font-medium text-white disabled:opacity-60">{busy ? "Signing in…" : "Sign in"}</button>
    <a href="/admin/reset-password" className="flex min-h-11 items-center justify-center text-sm text-neutral-500 underline underline-offset-4">Forgot password?</a>
  </form>;
}
