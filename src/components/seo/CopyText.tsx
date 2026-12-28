"use client";
import { useState } from "react";
export function CopyText({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);
  return <div className="mt-6"><h3 className="font-semibold">{label}</h3>
    <pre className="mt-3 overflow-x-auto whitespace-pre-wrap break-all rounded-lg border border-black/20 bg-white p-4 text-xs leading-6">{text}</pre>
    <button type="button" className="mt-3 min-h-11 rounded-lg border border-black px-4 text-sm font-semibold" onClick={() => navigator.clipboard.writeText(text).then(() => setCopied(true), () => setCopied(false))}>{copied ? "Copied" : "Copy"}</button>
    <span role="status" className="sr-only">{copied ? "Copied to clipboard" : ""}</span>
  </div>;
}
