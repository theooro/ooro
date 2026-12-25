"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  AlertCircle,
  ArrowUpRight,
  Check,
  LoaderCircle,
  RefreshCw,
  X,
} from "lucide-react";

export class WorkspaceError extends Error {
  constructor(
    message: string,
    public status = 0,
  ) {
    super(message);
  }
}

export async function workspaceFetch<T>(
  url: string,
  init?: RequestInit,
): Promise<T> {
  const response = await fetch(url, {
    ...init,
    cache: "no-store",
    headers: { ...init?.headers },
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok)
    throw new WorkspaceError(
      typeof payload?.error === "string"
        ? payload.error
        : payload?.error?.message ||
          "This information could not load. Please try again.",
      response.status,
    );
  if (!payload || !("data" in payload))
    throw new WorkspaceError(
      "The response could not be read. Please try again.",
    );
  return payload.data as T;
}

/** Authenticated responses live in memory only. A failed refresh preserves the last successful read. */
export function useWorkspaceResource<T>(url: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<WorkspaceError | null>(null);
  const [loading, setLoading] = useState(Boolean(url));
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);
  const [revision, setRevision] = useState(0);
  const epoch = useRef(0);
  const reload = useCallback(() => setRevision((value) => value + 1), []);
  const clear = useCallback(() => {
    epoch.current += 1;
    setData(null);
    setLoadedAt(null);
    setLoading(false);
  }, []);
  useEffect(() => {
    if (!url) {
      setLoading(false);
      setData(null);
      setError(null);
      setLoadedAt(null);
      return;
    }
    const controller = new AbortController();
    const readEpoch = ++epoch.current;
    let active = true;
    const timer = window.setTimeout(() => controller.abort(), 20_000);
    setLoading(true);
    setError(null);
    workspaceFetch<T>(url, { signal: controller.signal })
      .then((value) => {
        if (!active || readEpoch !== epoch.current) return;
        setData(value);
        setLoadedAt(new Date());
      })
      .catch((cause) => {
        if (!active || readEpoch !== epoch.current) return;
        const failure =
          cause instanceof WorkspaceError
            ? cause
            : new WorkspaceError(
                controller.signal.aborted
                  ? "This is taking too long. Please try again."
                  : "Could not connect. Check your connection and try again.",
              );
        setError(failure);
        if (failure.status === 401 || failure.status === 403) {
          setData(null);
          setLoadedAt(null);
        }
      })
      .finally(() => {
        if (active && readEpoch === epoch.current) setLoading(false);
        window.clearTimeout(timer);
      });
    return () => {
      active = false;
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [url, revision]);
  return { data, error, loading, loadedAt, reload, clear };
}

export function useOnline() {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return online;
}

export const humanize = (value: string) =>
  value
    .toLowerCase()
    .replaceAll("_", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
export function formatTime(
  value: string | Date | null | undefined,
  full = false,
) {
  if (!value) return "Not reported";
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return "Not reported";
  return new Intl.DateTimeFormat(
    "en-IN",
    full
      ? { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }
      : { hour: "numeric", minute: "2-digit" },
  ).format(date);
}

export function WorkspaceButton({
  children,
  onClick,
  href,
  secondary = false,
  disabled,
  type = "button",
}: {
  children: ReactNode;
  onClick?: () => void;
  href?: string;
  secondary?: boolean;
  disabled?: boolean;
  type?: "button" | "submit";
}) {
  const className = `ws-button ${secondary ? "ws-button-secondary" : "ws-button-primary"}`;
  return href ? (
    <Link className={className} href={href}>
      {children}
    </Link>
  ) : (
    <button
      className={className}
      type={type}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </button>
  );
}

export function WorkspaceBadge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "good" | "warning" | "bad";
}) {
  return (
    <span className={`ws-badge ws-badge-${tone}`}>
      <span aria-hidden="true" className="ws-status-dot" />
      {children}
    </span>
  );
}

export function WorkspaceNotice({
  children,
  title,
  onRetry,
  busy,
  tone = "error",
}: {
  children?: ReactNode;
  title: string;
  onRetry?: () => void;
  busy?: boolean;
  tone?: "error" | "info" | "success";
}) {
  return (
    <div
      className={`ws-notice ws-notice-${tone}`}
      role={tone === "error" ? "alert" : "status"}
    >
      {tone === "success" ? (
        <Check size={20} aria-hidden="true" />
      ) : (
        <AlertCircle size={20} aria-hidden="true" />
      )}
      <div>
        <strong>{title}</strong>
        {children && <div className="ws-notice-detail">{children}</div>}
      </div>
      {onRetry && (
        <button className="ws-text-button" disabled={busy} onClick={onRetry}>
          <RefreshCw size={16} aria-hidden="true" />
          {busy ? "Refreshing…" : "Try again"}
        </button>
      )}
    </div>
  );
}

export function WorkspaceLoading({
  label = "Loading your workspace",
}: {
  label?: string;
}) {
  return (
    <div className="ws-loading" role="status">
      <LoaderCircle size={22} className="ws-spin" aria-hidden="true" />
      {label}…
    </div>
  );
}

export function WorkspaceEmpty({
  icon,
  title,
  children,
  action,
}: {
  icon: ReactNode;
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="ws-empty">
      <div className="ws-empty-icon" aria-hidden="true">
        {icon}
      </div>
      <h3>{title}</h3>
      <p>{children}</p>
      {action}
    </div>
  );
}

export function WorkspacePanel({
  title,
  eyebrow,
  children,
  action,
  className = "",
  id,
}: {
  title: string;
  eyebrow?: string;
  children: ReactNode;
  action?: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <section className={`ws-panel ${className}`} id={id}>
      <div className="ws-panel-heading">
        <div>
          {eyebrow && <p className="ws-eyebrow">{eyebrow}</p>}
          <h2>{title}</h2>
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export function WorkspaceLink({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  return (
    <Link className="ws-inline-link" href={href}>
      {children}
      <ArrowUpRight size={16} aria-hidden="true" />
    </Link>
  );
}

export function WorkspaceDialog({
  open,
  title,
  children,
  onClose,
  busy = false,
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  onClose: () => void;
  busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = `ws-dialog-${title.toLowerCase().replace(/[^a-z0-9]/g, "-")}`;
  useEffect(() => {
    const dialog = ref.current;
    if (open && dialog && !dialog.open) dialog.showModal();
    if (!open && dialog?.open) dialog.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="ws-dialog"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div className="ws-dialog-header">
        <h2 id={titleId}>{title}</h2>
        <button
          className="ws-icon-button"
          aria-label="Close dialog"
          disabled={busy}
          onClick={onClose}
        >
          <X size={20} />
        </button>
      </div>
      <div className="ws-dialog-body">{open && children}</div>
    </dialog>
  );
}

export function WorkspaceAccess({ status }: { status: number }) {
  return (
    <WorkspaceNotice
      title={
        status === 401
          ? "Please sign in again"
          : "This workspace is not available to this account"
      }
    >
      <p>
        {status === 401
          ? "Your session has ended. Sign in to continue."
          : "Your access may have changed. Check your application status or contact OORO."}
      </p>
      <WorkspaceButton href={status === 401 ? "/login" : "/welcome"}>
        {status === 401 ? "Log in" : "View account status"}
      </WorkspaceButton>
    </WorkspaceNotice>
  );
}
