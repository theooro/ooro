/** Coalesce concurrent requests only; resolved refresh tokens are never replay-cached. */
const state = globalThis as typeof globalThis & { ooroPendingRefreshes?: Map<string, Promise<unknown>> };
const pending = state.ooroPendingRefreshes ??= new Map();
export async function singleFlightRefresh<T>(key: string, run: () => Promise<T>): Promise<T> {
  let job = pending.get(key) as Promise<T> | undefined;
  if (!job) {
    job = Promise.resolve().then(run);
    pending.set(key, job);
    const clean = () => { if (pending.get(key) === job) pending.delete(key); };
    void job.then(clean, clean);
  }
  return job;
}
