import type { MapScreen } from "./map-screens";

/** What the live stream may change on a screen that the ordinary list already holds. */
export type LivePosition = Pick<MapScreen, "id" | "lastLatitude" | "lastLongitude" | "lastLocationAccuracy" | "lastLocationAt" | "lastHeartbeatAt">;
export type LiveMessage =
  | { type: "snapshot"; at: string; screens: LivePosition[] }
  | { type: "positions"; at: string; screens: LivePosition[]; removed: string[] }
  | { type: "alive"; at: string };
export type LiveStatus = "off" | "connecting" | "live";

/** The server speaks at least every ten seconds; longer silence means the connection is dead. */
const SILENCE_MS = 25_000;
const RETRY_MS = [1_000, 2_000, 5_000, 15_000, 30_000];

const time = (value?: string | null) => Date.parse(value ?? "") || 0;

/** Position and heartbeat each move forward only, so a slow list reply cannot undo a newer live update. */
export function mergeLivePositions(screens: MapScreen[], updates: LivePosition[], removed: string[] = []): MapScreen[] {
  if (!updates.length && !removed.length) return screens;
  const byId = new Map(updates.map(update => [update.id, update]));
  const gone = new Set(removed);
  return screens.filter(screen => !gone.has(screen.id)).map(screen => {
    const update = byId.get(screen.id);
    if (!update) return screen;
    const next = { ...screen };
    if (time(update.lastLocationAt) > time(screen.lastLocationAt)) {
      next.lastLatitude = update.lastLatitude; next.lastLongitude = update.lastLongitude;
      next.lastLocationAccuracy = update.lastLocationAccuracy; next.lastLocationAt = update.lastLocationAt;
    }
    if (time(update.lastHeartbeatAt) > time(screen.lastHeartbeatAt)) next.lastHeartbeatAt = update.lastHeartbeatAt;
    return next;
  });
}

export function parseLiveMessage(data: unknown): LiveMessage | null {
  try {
    const message = JSON.parse(String(data)) as Partial<{ type: string; screens: unknown; removed: unknown }>;
    if (message.type === "alive") return message as LiveMessage;
    if (message.type === "snapshot" && Array.isArray(message.screens)) return message as LiveMessage;
    if (message.type === "positions" && Array.isArray(message.screens) && Array.isArray(message.removed)) return message as LiveMessage;
  } catch { /* Not ours. */ }
  return null;
}

/**
 * Keeps one live connection while the page is open, asking for a fresh ticket each time.
 * Stops for good when live tracking is not offered or access is refused; the page keeps polling either way.
 */
export function connectLiveTracking({ onMessage, onStatus }: { onMessage: (message: LiveMessage) => void; onStatus: (status: LiveStatus) => void }) {
  let stopped = false, attempt = 0;
  let socket: WebSocket | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined, silence: ReturnType<typeof setTimeout> | undefined;
  const again = () => {
    clearTimeout(silence);
    if (stopped) return;
    onStatus("connecting");
    retry = setTimeout(() => void open(), RETRY_MS[Math.min(attempt++, RETRY_MS.length - 1)]);
  };
  const open = async () => {
    let offer: { ticket: string; protocol: string; url: string };
    try {
      const response = await fetch("/api/admin/live-tracking/ticket", { method: "POST", cache: "no-store" });
      if (stopped) return;
      if ([401, 403, 404].includes(response.status)) { stopped = true; onStatus("off"); return; }
      if (!response.ok) return again();
      offer = (await response.json()).data;
    } catch { return again(); }
    if (stopped) return;
    try { socket = new WebSocket(offer.url, [offer.protocol, `ticket.${offer.ticket}`]); } catch { return again(); }
    const current = socket;
    const listen = () => { clearTimeout(silence); silence = setTimeout(() => current.close(), SILENCE_MS); };
    listen();
    current.onmessage = event => {
      const message = parseLiveMessage(event.data);
      if (stopped || !message) return;
      listen();
      if (message.type === "snapshot") { attempt = 0; onStatus("live"); }
      onMessage(message);
    };
    current.onclose = () => again();
  };
  onStatus("connecting");
  void open();
  return () => { stopped = true; clearTimeout(retry); clearTimeout(silence); socket?.close(); };
}
