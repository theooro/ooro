"use client";
import { useEffect, useRef, useState } from "react";
export function PassengerRequestForm() {
  const opened = useRef(false);
  const [token, setToken] = useState("");
  const [action, setAction] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  useEffect(() => { if (opened.current) return; opened.current = true; const params = new URLSearchParams(window.location.hash.slice(1)); setToken(params.get("token") ?? ""); setAction(params.get("action") ?? ""); window.history.replaceState(null, "", window.location.pathname); }, []);
  const valid = /^[a-f0-9]{64}$/.test(token) && ["LOST_ITEM", "ISSUE", "DIM_REQUEST"].includes(action);
  return <div className="mt-6 space-y-5">{sent ? <p role="status">Your request has been received. {action === "DIM_REQUEST" ? "The active driver will review the brightness request." : "OORO support will review your report."}</p> : !valid ? <p>Scan a current QR code on your OORO screen to send a request.</p> : <form className="space-y-5" onSubmit={async event => { event.preventDefault(); const data = new FormData(event.currentTarget); setBusy(true); setMessage(""); try { const result = await fetch("/api/passenger", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, ...(action === "DIM_REQUEST" ? {} : { description: data.get("description"), contact: data.get("contact") }) }) }); const body = await result.json(); if (!result.ok) throw new Error(body.error?.message ?? "The link has expired or has already been used. Scan a current screen QR."); setSent(true); setToken(""); } catch (error) { setMessage(error instanceof Error ? error.message : "Unable to send request"); } finally { setBusy(false); } }}>
    <p>{action === "LOST_ITEM" ? "Report a lost item" : action === "DIM_REQUEST" ? "Ask the active driver to lower screen brightness" : "Report a screen or passenger support issue"}</p>
    {action !== "DIM_REQUEST" && <><label className="block">Description<textarea required name="description" maxLength={1000} className="mt-2 w-full rounded border p-3"/></label><label className="block">Your contact information<input required name="contact" minLength={3} maxLength={150} className="mt-2 w-full rounded border p-3"/></label><p className="text-sm">OORO support uses these details to respond to this report. Do not include identity documents or payment details.</p></>}
    <button disabled={busy} className="rounded bg-black px-5 py-3 text-white">{busy ? "Sending…" : "Send request"}</button>
  </form>}{message && <p role="alert">{message}</p>}</div>;
}
