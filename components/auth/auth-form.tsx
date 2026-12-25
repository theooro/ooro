"use client";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { safeWebReturnPath } from "@/lib/auth/safe-web-return";
import { draftIsCurrent, draftStrings } from "@/lib/onboarding/drafts";
import { normalizeIndianPhone } from "@/apps/api/src/domain/phone";
import { OfflineRegistration } from "./offline-registration";
import { RouteProgress } from "./route-progress";
import "./account-flow.css";

const choices = [
  ["BUSINESS", "I run a local business", "Shop, café or salon"],
  ["BRAND", "I work for a brand", "A marketing team"],
  ["AGENCY", "I manage ads for clients", "An advertising agency"],
  ["NETWORK", "I own vehicles", "Apply for a fleet partnership"],
  ["EXPLORER", "I am here to explore", "Discover OORO"],
];
const empty = { accountType: "", name: "", email: "", phone: "", password: "" };
const publicFields = ["accountType", "name", "email", "phone"];
const emailValid = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
export function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const signup = mode === "signup";
  const [values, setValues] = useState(empty);
  const [step, setStep] = useState(0);
  const [show, setShow] = useState(false);
  const [help, setHelp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [ready, setReady] = useState(false);
  const [online, setOnline] = useState(true);
  const pending = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const sync = () => setOnline(navigator.onLine);
    sync(); window.addEventListener("online", sync); window.addEventListener("offline", sync);
    if (signup) {
      try {
        const raw = sessionStorage.getItem("ooro.signup");
        if (raw) {
          const cached = JSON.parse(raw);
          if (draftIsCurrent(cached.at)) setValues({ ...empty, ...draftStrings(cached, publicFields) });
          else sessionStorage.removeItem("ooro.signup");
        }
      } catch { setSaved("This browser could not restore your answers."); }
      const requestedType = new URLSearchParams(location.search).get("type")?.toUpperCase();
      if (choices.some(([type]) => type === requestedType)) setValues(current => ({ ...current, accountType: requestedType! }));
    }
    setReady(true);
    return () => { window.removeEventListener("online", sync); window.removeEventListener("offline", sync); };
  }, [signup]);
  const { accountType, name, email, phone } = values;
  useEffect(() => {
    if (!ready || !signup) return;
    try {
      sessionStorage.setItem("ooro.signup", JSON.stringify({ at: Date.now(), accountType, name, email, phone }));
      setSaved("Saved in this browser session. Password is not saved.");
    } catch { setSaved("This browser could not save your answers. Keep this page open."); }
  }, [accountType, name, email, phone, ready, signup]);
  const update = (key: keyof typeof empty, value: string) => setValues(current => ({ ...current, [key]: value }));
  function move(next: number) { setError(""); setStep(next); requestAnimationFrame(() => heading.current?.focus()); }
  function fail(message: string) { setError(message); requestAnimationFrame(() => form.current?.querySelector<HTMLInputElement>("input")?.focus()); }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    if (signup && step === 0) { if (!choices.some(([type]) => type === values.accountType)) return fail("Choose how you want to use OORO."); return move(1); }
    if (signup && step === 1) { if (!values.name.trim()) return fail("Enter your name."); return move(2); }
    if (signup && step === 2) {
      if (!emailValid(values.email)) return fail("Enter an email like name@example.com.");
      if (!normalizeIndianPhone(values.phone)) return fail("Enter a valid Indian phone number.");
      return move(3);
    }
    if (!emailValid(values.email)) return fail("Enter an email like name@example.com.");
    if (values.password.length < 8) return fail("Use a password with at least 8 characters.");
    if (!navigator.onLine) return fail("You are offline. Your answers remain here. Reconnect, then submit manually.");
    pending.current = true; setBusy(true); setError("");
    const timeout = setTimeout(() => setError("Still connecting to OORO. Keep this page open."), 10000);
    try {
      const response = await fetch("/api/auth", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...values, email: values.email.trim(), accountType: signup ? values.accountType : "" }), signal: AbortSignal.timeout(20000) });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        fail(response.status === 503 ? "OORO is unavailable right now. Your answers are still here." : response.status === 409 ? "An account uses this email. Log in or contact OORO for help." : typeof payload?.error === "string" ? payload.error : payload?.error?.message || "Check your details and try again.");
        return;
      }
      if (signup) try { sessionStorage.removeItem("ooro.signup"); } catch { /* Account creation is authoritative. */ }
      const requested = new URLSearchParams(location.search).get("next");
      const next = safeWebReturnPath(requested);
      location.assign("/welcome" + (requested ? "?next=" + encodeURIComponent(next) : ""));
    } catch { fail(signup ? "We could not confirm whether your account was created. Try logging in before creating it again." : "We could not connect. Keep your details here and tap Log in to retry."); }
    finally { clearTimeout(timeout); pending.current = false; setBusy(false); }
  }
  const field = (key: "name" | "email" | "phone" | "password", label: string) => <label key={key}>{label}<div className="account-input-wrap"><input aria-label={label} name={key} value={values[key]} onChange={event => update(key, event.target.value)} type={key === "password" ? show ? "text" : "password" : key === "email" ? "email" : key === "phone" ? "tel" : "text"} autoComplete={key === "password" ? signup ? "new-password" : "current-password" : key === "phone" ? "tel" : key} aria-describedby={error ? "auth-error" : undefined}/>{key === "password" && <button type="button" onClick={() => setShow(!show)} aria-pressed={show}>{show ? "Hide" : "Show"}</button>}</div></label>;
  return <div className="account-flow">
    {signup && <OfflineRegistration/>}<RouteProgress step={step}/>
    <p className="account-stage">{signup ? "Your account → Your details" : "Welcome back"}{signup && <span className="account-step">Step {step + 1} of 4</span>}</p>
    <h1 ref={heading} tabIndex={-1}>{!signup ? "Log in to OORO." : ["Who are you?", "What is your name?", "How can we reach you?", "Create a password."][step]}</h1>
    <p>{!signup ? "Open your workspace and follow your application." : step === 0 ? "Choose what sounds like you. You can change it before creating your account." : step === 1 ? "Use your name. We ask for your organisation name later." : step === 2 ? "Use an email you can access and a phone number for application follow-up." : "Use at least 8 characters. Password managers and paste are welcome."}</p>
    {!online && <p role="status" className="account-error">You are offline. Reconnect and submit manually; nothing will be sent automatically.</p>}
    <form ref={form} onSubmit={submit} noValidate aria-busy={busy}>
      {signup && step === 0 && <><fieldset><legend className="sr-only">How you want to use OORO</legend>{choices.map(([type, title, example]) => <button key={type} type="button" className="account-choice" aria-pressed={values.accountType === type} onClick={() => update("accountType", type)}><strong>{title}</strong><span>{example}</span>{values.accountType === type && <span>✓ Selected</span>}</button>)}</fieldset><button type="button" className="account-help" aria-expanded={help} onClick={() => setHelp(!help)}>Help me choose</button>{help && <p>Choose local business for your own shop, brand for your organisation, agency for client work, or vehicles for a fleet you own. Choose Explorer to learn about OORO.</p>}</>}
      {signup && step === 1 && field("name", "Your name")}
      {((signup && step === 2) || !signup) && field("email", "Email")}
      {signup && step === 2 && field("phone", "Phone")}
      {((signup && step === 3) || !signup) && field("password", "Password")}
      {error && <p id="auth-error" role="alert" className="account-error">{error}</p>}
      <button type="submit" className="account-primary" disabled={busy}>{busy ? signup ? "Creating your account…" : "Signing you in…" : signup ? step === 3 ? "Create account" : "Continue" : "Log in"}</button>
      {signup && step > 0 && <button type="button" className="account-back" disabled={busy} onClick={() => move(step - 1)}>← Back</button>}
    </form>
    {signup && <p role="status" className="account-save">{saved}</p>}
    {!signup && <p><Link href="/contact">Get password help</Link>. Ask OORO to reset your account password. Share your email, never your password.</p>}
    {!signup && <p>Staff access: <Link href="/admin/login">Admin sign in</Link> · <Link href="/hr/login">Hiring sign in</Link></p>}
    <p>{signup ? "Already have an account?" : "New to OORO?"} <Link href={signup ? "/login" : "/signup"}>{signup ? "Log in" : "Create account"}</Link></p>
  </div>;
}
