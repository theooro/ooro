"use client";
import { useRef, useState, type FormEvent } from "react";
import { toDataURL } from "qrcode";
import { safeStaffReturnPath } from "@/lib/auth/safe-staff-return";
type Challenge = { challengeToken: string; enrollmentRequired?: boolean; secret?: string; otpauthUri?: string; qr?: string };
const button = "min-h-12 w-full rounded-[9px] bg-black px-4 py-3.5 text-sm font-medium text-white disabled:opacity-60";

export function AdminAuthForm({ hiring = false }: { hiring?: boolean }) {
  const next = () => location.assign(hiring ? "/hr" : safeStaffReturnPath(new URLSearchParams(location.search).get("next")));
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [error, setError] = useState(""); const [busy, setBusy] = useState(false); const [show, setShow] = useState(false); const pending = useRef(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (pending.current) return;
    const form = new FormData(event.currentTarget);
    pending.current = true; setBusy(true); setError("");
    try {
      const response = await fetch(hiring ? "/api/auth/hr/login" : "/api/auth/admin/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: form.get("email"), password: form.get("password") }), signal: AbortSignal.timeout(20000) });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.data?.challengeToken) { setError(payload?.error?.message || "Invalid email or password."); return; }
      setChallenge(payload.data as Challenge);
    } catch { setError("Unable to connect. Your details remain here; retry sign in manually."); }
    finally { pending.current = false; setBusy(false); }
  }
  async function unlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (pending.current || !challenge) return;
    const enrollmentCode = String(new FormData(event.currentTarget).get("enrollmentCode")).replace(/[\s-]/g, "");
    pending.current = true; setBusy(true); setError("");
    try {
      const response = await fetch("/api/auth/admin/mfa/enroll", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ challengeToken: challenge.challengeToken, enrollmentCode }), signal: AbortSignal.timeout(20000) });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.data?.secret) { setError(payload?.error?.message || "That code was not accepted."); return; }
      const data = payload.data as Challenge;
      setChallenge({ ...challenge, ...data, qr: await toDataURL(data.otpauthUri!, { margin: 2, width: 208 }) });
    } catch { setError("Unable to connect. Retry the code."); }
    finally { pending.current = false; setBusy(false); }
  }
  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (pending.current || !challenge) return;
    const code = String(new FormData(event.currentTarget).get("code")).trim();
    pending.current = true; setBusy(true); setError("");
    try {
      const response = await fetch("/api/auth/admin/mfa", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ challengeToken: challenge.challengeToken, code }), signal: AbortSignal.timeout(20000) });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.data?.user) { setError(payload?.error?.message || "That code was not accepted."); return; }
      if (payload.data.recoveryCodes) setRecoveryCodes(payload.data.recoveryCodes); else next();
    } catch { setError("Unable to connect. Retry the code."); }
    finally { pending.current = false; setBusy(false); }
  }
  if (recoveryCodes) return <div className="space-y-4">
    <h2 className="text-lg font-semibold">Save your recovery codes</h2>
    <p className="text-sm">Each code signs you in once if you lose your authenticator. They are not shown again.</p>
    <ul className="grid grid-cols-2 gap-2 font-mono text-sm">{recoveryCodes.map((code) => <li key={code}>{code}</li>)}</ul>
    <button type="button" className={button} onClick={next}>I have saved them</button>
  </div>;
  if (challenge?.enrollmentRequired && !challenge.secret) return <form key="enrol" onSubmit={unlock} className="space-y-5" aria-busy={busy}>
    <p className="text-sm">This account has no authenticator yet. Ask a Super Admin or your server operator for a one-time enrolment code.</p>
    <label className="block text-sm font-medium">Enrolment code<input required autoFocus name="enrollmentCode" autoComplete="off" minLength={16} maxLength={24} className="mt-2 block min-h-12 w-full rounded-[9px] border border-neutral-300 bg-white px-4 py-3 font-mono text-sm uppercase"/></label>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <button disabled={busy} className={button}>{busy ? "Checking…" : "Continue"}</button>
    <button type="button" className="flex min-h-11 w-full items-center justify-center text-sm text-neutral-500 underline underline-offset-4" onClick={() => { setChallenge(null); setError(""); }}>Start again</button>
  </form>;
  if (challenge) return <form key="verify" onSubmit={verify} className="space-y-5" aria-busy={busy}>
    {challenge.enrollmentRequired && <div className="space-y-3 text-sm">
      <p>Set up multi-factor sign-in: scan this with an authenticator app, or enter the key by hand.</p>
      {challenge.qr && <img src={challenge.qr} alt="Authenticator setup QR code" width={208} height={208} className="mx-auto" />}
      <p className="break-all text-center font-mono">{challenge.secret}</p>
    </div>}
    <label className="block text-sm font-medium">{challenge.enrollmentRequired ? "Six-digit code" : "Six-digit code or recovery code"}<input required autoFocus name="code" autoComplete="one-time-code" minLength={6} maxLength={16} className="mt-2 block min-h-12 w-full rounded-[9px] border border-neutral-300 bg-white px-4 py-3 text-sm"/></label>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <button disabled={busy} className={button}>{busy ? "Verifying…" : "Verify"}</button>
    <button type="button" className="flex min-h-11 w-full items-center justify-center text-sm text-neutral-500 underline underline-offset-4" onClick={() => { setChallenge(null); setError(""); }}>Start again</button>
  </form>;
  return <form key="password" onSubmit={submit} className="space-y-5" aria-busy={busy}>
    <label className="block text-sm font-medium">{hiring ? "Work email" : "Admin email"}<input required type="email" name="email" autoComplete="username" maxLength={254} className="mt-2 block min-h-12 w-full rounded-[9px] border border-neutral-300 bg-white px-4 py-3 text-sm"/></label>
    <label className="block text-sm font-medium">Password<div className="relative mt-2"><input required maxLength={128} type={show ? "text" : "password"} name="password" autoComplete="current-password" className="block min-h-12 w-full rounded-[9px] border border-neutral-300 bg-white px-4 py-3 pr-20 text-sm"/><button type="button" className="absolute right-1 top-1 min-h-10 px-3" aria-pressed={show} onClick={() => setShow(!show)}>{show ? "Hide" : "Show"}</button></div></label>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <button disabled={busy} className="min-h-12 w-full rounded-[9px] bg-black px-4 py-3.5 text-sm font-medium text-white disabled:opacity-60">{busy ? "Signing in…" : hiring ? "Sign in to hiring" : "Sign in"}</button>
    {!hiring && <a href="/admin/reset-password" className="flex min-h-11 items-center justify-center text-sm text-neutral-500 underline underline-offset-4">Forgot password?</a>}
  </form>;
}
