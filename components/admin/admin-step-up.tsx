"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";

/**
 * Sensitive admin actions answer MFA_REAUTH_REQUIRED after ten minutes. This asks
 * for a code and repeats the original request once, so no page has to handle it.
 */
export function AdminStepUp() {
  const dialog = useRef<HTMLDialogElement>(null);
  const waiting = useRef<((verified: boolean) => void)[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    const original = window.fetch;
    window.fetch = async (input, init) => {
      const response = await original(input, init);
      if (response.status !== 403) return response;
      const payload = await response.clone().json().catch(() => null);
      if (payload?.error?.code !== "MFA_REAUTH_REQUIRED") return response;
      const verified = await new Promise<boolean>((resolve) => {
        waiting.current.push(resolve);
        if (!dialog.current?.open) dialog.current?.showModal();
      });
      return verified ? original(input, init) : response;
    };
    return () => { window.fetch = original; };
  }, []);

  function finish(verified: boolean) {
    setError("");
    dialog.current?.close();
    waiting.current.splice(0).forEach((resolve) => resolve(verified));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const response = await fetch("/api/auth/admin/mfa/step-up", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: new FormData(form).get("code") }) }).catch(() => null);
    form.reset();
    if (response?.ok) return finish(true);
    const payload = await response?.json().catch(() => null);
    setError(payload?.error?.message || "Unable to verify. Try again.");
  }

  return <dialog ref={dialog} onCancel={(event) => { event.preventDefault(); finish(false); }} aria-labelledby="step-up-title" className="m-auto w-[min(92vw,24rem)] rounded-xl bg-white p-6 text-neutral-900 backdrop:bg-black/60">
    <form onSubmit={submit} className="space-y-4">
      <h2 id="step-up-title" className="text-lg font-semibold">Confirm it is you</h2>
      <label className="block text-sm">Code from your authenticator app
        <input required name="code" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} className="mt-2 block min-h-12 w-full rounded-lg border border-neutral-300 px-4" />
      </label>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => finish(false)} className="min-h-11 rounded-lg border border-neutral-300 px-4 text-sm">Cancel</button>
        <button type="submit" className="min-h-11 rounded-lg bg-black px-4 text-sm font-medium text-white">Verify</button>
      </div>
    </form>
  </dialog>;
}
