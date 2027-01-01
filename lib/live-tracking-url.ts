/** Public address of the API's live socket. Plain ws is accepted only for a developer's own machine. */
export function liveTrackingUrl(value = process.env.OORO_LIVE_TRACKING_PUBLIC_URL): string | null {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim());
    const local = ["localhost", "127.0.0.1"].includes(url.hostname);
    if (!(url.protocol === "wss:" || (url.protocol === "ws:" && local)) || url.username || url.password || url.search || url.hash) return null;
    return url.toString();
  } catch { return null; }
}
