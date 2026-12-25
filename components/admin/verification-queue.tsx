"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { isVerificationStatus, verificationStatuses, type VerificationStatus } from "@/lib/verification-status";
import "./verification-workspace.css";

type History = { id: string; fromStatus?: string | null; toStatus: string; reviewerId?: string | null; notes?: string | null; createdAt: string };
type VerificationItem = { id: string; status: string; requestedAt?: string; notes?: string | null; metadata?: Record<string, unknown> | null; history?: History[]; organization: { name: string; type: string; website?: string | null } };
const label = (status: string) => ({ PENDING_REVIEW: "Pending review", NEEDS_INFORMATION: "Needs information", VERIFIED: "Verified", REJECTED: "Rejected" } as Record<string, string>)[status] ?? status.replaceAll("_", " ");
const metadataLabels: Record<string, string> = { applicantName: "Contact person", email: "Account email", phone: "Phone", companyName: "Company", businessName: "Business", agencyName: "Agency", website: "Website", workEmail: "Contact email", companyEmail: "Company email", industry: "Industry", category: "Category", city: "City", address: "Address", role: "Role", vehicleType: "Vehicle type", registration: "Registration", fleetSize: "Vehicles", existingScreens: "Existing screens", operatingAreas: "Operating areas", operatingDays: "Operating days", operatingHours: "Operating hours", screenInstallation: "Installation capability", goals: "Advertising goals", objective: "Objective", notes: "Supporting information", primaryMarkets: "Markets served", clientCount: "Clients", gstDetails: "GST information" };
const display = (value: unknown): string => value === true ? "Yes" : value === false ? "No" : Array.isArray(value) ? value.filter(item => typeof item === "string").join(", ") : typeof value === "string" || typeof value === "number" ? String(value) : "Not provided";
export function VerificationQueue({ canReview = false, initialType = "ALL" }: { canReview?: boolean; initialType?: string }) {
  const [items, setItems] = useState<VerificationItem[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("ALL");
  const [organizationType, setOrganizationType] = useState(initialType);
  const [pending, setPending] = useState<Record<string, VerificationStatus>>({});
  const [action, setAction] = useState<{ id: string; status?: "NEEDS_INFORMATION" | "REJECTED" } | null>(null);
  const [reason, setReason] = useState("");
  const inFlight = useRef(new Set<string>());
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const openerFallback = useRef<HTMLElement | null>(null);
  const restoreTarget = useRef<HTMLElement | null>(null);
  const loadController = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    loadController.current?.abort();
    const controller = new AbortController(); loadController.current = controller;
    setLoading(true); setError("");
    try {
      const response = await fetch("/api/admin/verifications", { cache: "no-store", signal: controller.signal });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) { setItems([]); setAction(null); }
        throw new Error(payload?.error?.message || "Unable to load the verification queue.");
      }
      if (!Array.isArray(payload?.data)) throw new Error("The server did not return the verification queue.");
      if (!controller.signal.aborted) { setItems(payload.data); setLoaded(true); }
    } catch (caught) { if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : "Unable to load queue."); }
    finally { if (!controller.signal.aborted) setLoading(false); }
  }, []);
  useEffect(() => { void load(); return () => loadController.current?.abort(); }, [load]);
  const prepareClose = () => {
    restoreTarget.current = opener.current?.isConnected && !opener.current.matches(":disabled") ? opener.current : openerFallback.current;
    setAction(null);
  };
  useEffect(() => {
    if (action && !dialog.current?.open) dialog.current?.showModal();
    if (!action && dialog.current?.open) dialog.current.close();
  }, [action]);
  const restoreFocus = () => {
    const target = restoreTarget.current;
    restoreTarget.current = null;
    window.requestAnimationFrame(() => {
      if (target?.isConnected && !target.matches(":disabled")) target.focus();
      else root.current?.focus();
    });
  };
  function open(item: VerificationItem, source: HTMLElement, next?: "NEEDS_INFORMATION" | "REJECTED") {
    opener.current = source; openerFallback.current = source.parentElement?.querySelector<HTMLElement>("button:not(:disabled)") ?? root.current; setReason(""); setError(""); setAction({ id: item.id, status: next });
  }
  async function update(id: string, next: VerificationStatus, notes?: string) {
    const item = items.find(row => row.id === id);
    if (!canReview || loading || !item || !isVerificationStatus(item.status) || inFlight.current.has(id) || (next === "VERIFIED" && item.status === "VERIFIED")) return;
    if (["NEEDS_INFORMATION", "REJECTED"].includes(next) && !notes?.trim()) { setError("Add a reason before sending this review."); return; }
    inFlight.current.add(id); setPending(current => ({ ...current, [id]: next })); setError(""); setNotice("");
    try {
      const response = await fetch("/api/admin/verifications", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, status: next, notes }) });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) { setItems([]); setAction(null); }
        throw new Error(payload?.error?.message || "Verification update failed. The saved status has not been changed here.");
      }
      const saved = payload?.data;
      if (saved?.id !== id || !isVerificationStatus(saved.status)) throw new Error("The server did not confirm the saved application status. Refresh before retrying.");
      setItems(current => current.map(row => row.id === id ? { ...row, ...saved } : row));
      setNotice("Application saved as " + label(saved.status) + "."); setAction(null);
      // Read the committed history; never synthesize review records in the browser.
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Verification update failed."); }
    finally { inFlight.current.delete(id); setPending(current => { const copy = { ...current }; delete copy[id]; return copy; }); }
  }
  const filtered = items.filter(item => (status === "ALL" || item.status === status) && (organizationType === "ALL" || (organizationType === "NETWORK_AND_FLEET" ? ["NETWORK", "FLEET"].includes(item.organization.type) : item.organization.type === organizationType)) && [item.organization.name, item.id, display(item.metadata?.email), display(item.metadata?.city)].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  const selected = items.find(item => item.id === action?.id);
  return <div className="verification-workspace" ref={root} tabIndex={-1}>
    {!canReview && <p className="vq-readonly">Read-only access. Review decisions require an administrator.</p>}
    <div className="vq-summary" aria-label="Application counts">{verificationStatuses.map(value => <button type="button" key={value} aria-pressed={status === value} onClick={() => setStatus(status === value ? "ALL" : value)}><span>{label(value)}</span><strong>{items.filter(item => item.status === value).length}</strong></button>)}</div>
    <div className="vq-filters"><label>Search applications<input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Organization, email or city"/></label><label>Review status<select value={status} onChange={event => setStatus(event.target.value)}><option value="ALL">All statuses</option>{verificationStatuses.map(value => <option key={value} value={value}>{label(value)}</option>)}</select></label><label>Application type<select value={organizationType} onChange={event => setOrganizationType(event.target.value)}>{["ALL", "BRAND", "BUSINESS", "AGENCY", "NETWORK", "FLEET", "NETWORK_AND_FLEET"].map(value => <option key={value} value={value}>{value === "ALL" ? "All applications" : value === "NETWORK_AND_FLEET" ? "Network and fleet" : value.charAt(0) + value.slice(1).toLowerCase()}</option>)}</select></label><button type="button" onClick={() => void load()} disabled={loading || Object.keys(pending).length > 0}>Refresh applications</button></div>
    {notice && <p role="status">{notice}</p>}
    {error && <div role="alert" className="vq-error"><p>{error}</p><p>Refresh applications to confirm the saved status, then retry manually.</p></div>}
    {loading && <p role="status">Loading verification requests…</p>}
    <p className="vq-count" role="status">{loaded ? filtered.length + " of " + items.length + " applications" : "Waiting for authoritative records"}</p>
    <div className="vq-list">{filtered.map(item => <article key={item.id} aria-label={item.organization.name}>
      <header><div><p className="vq-type">{item.organization.type === "FLEET" ? "Fleet access eligibility" : item.organization.type === "NETWORK" ? "Network application" : item.organization.type + " application"}</p><h2>{item.organization.name}</h2><p>{item.requestedAt ? new Date(item.requestedAt).toLocaleString() : "Submission time unavailable"}</p></div><span className="vq-status" data-status={item.status}>{label(item.status)}</span></header>
      <dl className="vq-preview"><div><dt>Contact</dt><dd>{display(item.metadata?.email)}</dd></div><div><dt>City</dt><dd>{display(item.metadata?.city)}</dd></div><div><dt>Applicant</dt><dd>{display(item.metadata?.applicantName)}</dd></div></dl>
      {item.notes && <p className="vq-notes">Latest review: {item.notes}</p>}
      <div className="vq-actions"><button type="button" onClick={event => open(item, event.currentTarget)}>Application details</button>{canReview && isVerificationStatus(item.status) && <>
        {item.status !== "VERIFIED" && <button type="button" className="vq-primary" disabled={loading || Boolean(pending[item.id])} onClick={() => void update(item.id, "VERIFIED")}>{pending[item.id] === "VERIFIED" ? "Approving…" : "Approve"}</button>}
        <button type="button" disabled={loading || Boolean(pending[item.id])} onClick={event => open(item, event.currentTarget, "NEEDS_INFORMATION")}>Request information</button>
        <button type="button" className="vq-danger" disabled={loading || Boolean(pending[item.id])} onClick={event => open(item, event.currentTarget, "REJECTED")}>Reject</button>
      </>}</div>
    </article>)}</div>
    {!filtered.length && loaded && !loading && !error && <p className="vq-empty">{items.length ? "No applications match these filters." : "No verification requests."}</p>}
    <dialog ref={dialog} aria-labelledby="verification-dialog-title" className="vq-dialog" onCancel={event => { event.preventDefault(); prepareClose(); }} onClose={restoreFocus} onClick={event => { if (event.target === dialog.current) prepareClose(); }}>
      {selected && <><header><h2 id="verification-dialog-title">{action?.status ? action.status === "REJECTED" ? "Reject application" : "Request information" : "Application details"}</h2><button type="button" aria-label="Close application" onClick={prepareClose}>Close ×</button></header><h3>{selected.organization.name}</h3><p>{label(selected.status)} · {selected.organization.type === "FLEET" ? "Fleet access review, separate from network approval" : selected.organization.type}</p>
        {action?.status ? <form onSubmit={event => { event.preventDefault(); void update(selected.id, action.status!, reason); }}><label>Reason or requested information<textarea required maxLength={4000} value={reason} onChange={event => setReason(event.target.value)} autoFocus/></label>{error && <p role="alert" className="vq-error">{error}</p>}<button type="submit" className="vq-primary" disabled={Boolean(pending[selected.id]) || !reason.trim()}>{pending[selected.id] ? "Saving review…" : action.status === "REJECTED" ? "Confirm rejection" : "Send information request"}</button></form> : <>
          <dl className="vq-details">{Object.entries(metadataLabels).filter(([key]) => selected.metadata?.[key] !== undefined && selected.metadata[key] !== "").map(([key, title]) => <div key={key}><dt>{title}</dt><dd>{display(selected.metadata?.[key])}</dd></div>)}</dl>
          <h3>Review history</h3>{selected.history?.length ? <ol className="vq-history">{selected.history.map(event => <li key={event.id}><strong>{label(event.toStatus)}</strong><time dateTime={event.createdAt}>{new Date(event.createdAt).toLocaleString()}</time><p>{event.notes || "No review note"}</p><small>{event.reviewerId ? "Reviewer " + event.reviewerId : "Application submission"}</small></li>)}</ol> : <p>No review events were returned.</p>}
        </>}
      </>}
    </dialog>
  </div>;
}
