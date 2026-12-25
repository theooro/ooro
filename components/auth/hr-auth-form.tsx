"use client";

import { useRef, useState } from "react";

export function HrAuthForm() {
  const [message, setMessage] = useState("");
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if(pending.current)return; pending.current=true; setBusy(true); setMessage("");
    const data = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/auth/hr/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: data.get("email"), password: data.get("password") }), signal: AbortSignal.timeout(20000) });
      const payload = await response.json().catch(() => null) as { error?: { message?: string } } | null;
      if (!response.ok) throw new Error(payload?.error?.message ?? "Sign in failed.");
      window.location.assign("/hr");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Sign in failed."); }
    finally { pending.current=false; setBusy(false); }
  }
  return <form className="mt-8 grid gap-5" onSubmit={submit}>
    <label className="grid gap-2 text-sm font-medium">Work email<input className="min-h-12 rounded border border-neutral-700 bg-neutral-900 px-3" type="email" name="email" autoComplete="username" required maxLength={254} /></label>
    <label className="grid gap-2 text-sm font-medium">Password<input className="min-h-12 rounded border border-neutral-700 bg-neutral-900 px-3" type="password" name="password" autoComplete="current-password" required maxLength={128} /></label>
    <button className="min-h-12 rounded bg-[#dfff00] px-4 font-semibold text-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-60" disabled={busy}>{busy ? "Signing in…" : "Sign in to hiring"}</button>
    <p aria-live="polite" role="alert" className="min-h-6 text-sm text-red-300">{message}</p>
  </form>;
}
