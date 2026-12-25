const paths = ["M10 45 H70 V15 H120 V45 H180", "M10 45 H55 Q75 45 75 25 Q75 10 100 10 H140 Q160 10 160 30 V45 H180", "M10 45 H70 V10 H150 V45 H180", "M10 45 H45 L80 15 L115 45 H180"];
/** Static, lightweight progress artwork; no animation library or visibility gating. */
export function RouteProgress({ step }: { step: number }) {
  return <svg className="account-route" viewBox="0 0 190 60" aria-hidden="true"><path d={paths[step % paths.length]} stroke="#dfff00" fill="none" strokeWidth="3"/><circle cx="10" cy="45" r="4" fill="#dfff00"/><circle cx="180" cy="45" r="4" fill="#dfff00"/></svg>;
}
