/** The device ingestion contract accepts fixes no older than ten minutes. */
export function isRecentMapLocation(point: { lastLatitude?: number | null; lastLongitude?: number | null; lastLocationAccuracy?: number | null; lastLocationAt?: string | null }, now = Date.now()): boolean {
  const { lastLatitude: lat, lastLongitude: lng, lastLocationAccuracy: accuracy, lastLocationAt: time } = point;
  const timestamp = time ? Date.parse(time) : NaN;
  return typeof lat === "number" && Number.isFinite(lat) && Math.abs(lat) <= 90
    && typeof lng === "number" && Number.isFinite(lng) && Math.abs(lng) <= 180
    && typeof accuracy === "number" && Number.isFinite(accuracy) && accuracy >= 0
    && Number.isFinite(timestamp) && timestamp <= now && timestamp >= now - 10 * 60_000;
}
