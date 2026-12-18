export const adminMapProviderEnvironment = {
  approved: "OORO_ADMIN_MAP_PROVIDER_APPROVED",
  providerType: "OORO_ADMIN_MAP_PROVIDER_TYPE",
  googleBrowserKey: "OORO_ADMIN_MAP_GOOGLE_BROWSER_KEY",
  googleMapId: "OORO_ADMIN_MAP_GOOGLE_MAP_ID",
  urlTemplate: "OORO_ADMIN_MAP_TILE_URL_TEMPLATE",
  apiKey: "OORO_ADMIN_MAP_TILE_API_KEY",
  authHeaderName: "OORO_ADMIN_MAP_TILE_AUTH_HEADER_NAME",
  authHeaderValue: "OORO_ADMIN_MAP_TILE_AUTH_HEADER_VALUE",
  attribution: "OORO_ADMIN_MAP_TILE_ATTRIBUTION",
  license: "OORO_ADMIN_MAP_TILE_LICENSE",
} as const;

export type GoogleMapsJsAdminProvider = {
  approved: true;
  providerType: "google-maps-js";
  delivery: "GOOGLE_MAPS_JS";
  browserKey: string;
  mapId?: string;
};

export type RasterAdminMapProvider = {
  approved: true;
  providerType: "raster";
  delivery: "DIRECT_OSM" | "SERVER_PROXY";
  urlTemplate: string;
  apiKey: string | null;
  authHeader: { name: "authorization" | "x-api-key" | "x-access-token"; value: string } | null;
  attribution: string;
  license: string;
};

export type AdminMapProvider = GoogleMapsJsAdminProvider | RasterAdminMapProvider;

export type PublicAdminMapProvider = {
  configured: boolean;
  providerType?: "google-maps-js" | "raster";
  googleBrowserKey?: string;
  googleMapId?: string;
  tileUrlTemplate?: string;
  attribution?: string;
  license?: string;
  message?: string;
};

const publicFallbackMessage = "Approved map tiles are not configured. Screen records remain available below.";
const allowedPlaceholders = new Set(["z", "x", "y", "API_KEY"]);

export function readAdminMapProvider(env: Record<string, string | undefined> = process.env): AdminMapProvider | null {
  if (env[adminMapProviderEnvironment.approved] !== "true") return null;
  const providerType = env[adminMapProviderEnvironment.providerType]?.trim().toLowerCase() || "raster";
  if (providerType === "google-maps-js") {
    const browserKey = env[adminMapProviderEnvironment.googleBrowserKey]?.trim() ?? "";
    const mapId = env[adminMapProviderEnvironment.googleMapId]?.trim();
    if (!browserKey || browserKey.length > 256 || /[\r\n\s]/.test(browserKey)) return null;
    if (mapId && (!/^[A-Za-z0-9_-]{1,256}$/.test(mapId))) return null;
    return { approved: true, providerType, delivery: "GOOGLE_MAPS_JS", browserKey, ...(mapId ? { mapId } : {}) };
  }
  if (providerType !== "raster") return null;
  const urlTemplate = env[adminMapProviderEnvironment.urlTemplate]?.trim() ?? "";
  const attribution = env[adminMapProviderEnvironment.attribution]?.trim() ?? "";
  const license = env[adminMapProviderEnvironment.license]?.trim() ?? "";
  const apiKey = env[adminMapProviderEnvironment.apiKey]?.trim() || null;
  const rawHeaderName = env[adminMapProviderEnvironment.authHeaderName]?.trim().toLowerCase() ?? "";
  const rawHeaderValue = env[adminMapProviderEnvironment.authHeaderValue] ?? "";
  if (!urlTemplate || !attribution || !license) return null;
  if (Boolean(rawHeaderName) !== Boolean(rawHeaderValue.trim()) || /[\r\n]/.test(rawHeaderValue)) return null;
  if (rawHeaderName && !["authorization", "x-api-key", "x-access-token"].includes(rawHeaderName)) return null;
  if (apiKey && rawHeaderName) return null;

  const placeholders = [...urlTemplate.matchAll(/\{([^}]+)\}/g)].map(match => match[1]);
  if (placeholders.some(value => !allowedPlaceholders.has(value))) return null;
  if (!["z", "x", "y"].every(value => placeholders.includes(value))) return null;
  const usesKeyPlaceholder = placeholders.includes("API_KEY");
  if (usesKeyPlaceholder !== Boolean(apiKey)) return null;

  const validationTemplate = urlTemplate.replaceAll("{z}", "1").replaceAll("{x}", "0").replaceAll("{y}", "0").replaceAll("{API_KEY}", "validation-key");
  let parsed: URL;
  try { parsed = new URL(validationTemplate); } catch { return null; }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.hash) return null;
  const sensitiveQueryKeys = new Set(["key", "api_key", "apikey", "token", "access_token", "auth", "authorization"]);
  for (const [name, value] of parsed.searchParams) {
    if (sensitiveQueryKeys.has(name.toLowerCase()) && value !== "validation-key") return null;
  }

  const isOsmHost = parsed.hostname === "openstreetmap.org" || parsed.hostname.endsWith(".openstreetmap.org");
  if (isOsmHost && (apiKey || rawHeaderName)) return null; // Do not proxy or credential-wrap OSM public tiles.
  if (isOsmHost && urlTemplate !== "https://tile.openstreetmap.org/{z}/{x}/{y}.png") return null;
  return { approved: true, providerType: "raster", delivery: isOsmHost ? "DIRECT_OSM" : "SERVER_PROXY", urlTemplate, apiKey, authHeader: rawHeaderName ? { name: rawHeaderName as "authorization" | "x-api-key" | "x-access-token", value: rawHeaderValue } : null, attribution, license };
}

export function publicAdminMapProvider(provider: AdminMapProvider | null): PublicAdminMapProvider {
  if (!provider) return { configured: false, message: publicFallbackMessage };
  if (provider.delivery === "GOOGLE_MAPS_JS") {
    return {
      configured: true,
      providerType: "google-maps-js",
      googleBrowserKey: provider.browserKey,
      ...(provider.mapId ? { googleMapId: provider.mapId } : {}),
    };
  }
  return {
    configured: true,
    providerType: "raster",
    tileUrlTemplate: provider.delivery === "SERVER_PROXY" ? "/api/admin/map-tiles/{z}/{x}/{y}" : provider.urlTemplate,
    attribution: provider.attribution,
    license: provider.license,
  };
}

export function resolveAdminMapTileUrl(provider: RasterAdminMapProvider, zText: string, xText: string, yText: string): string | null {
  if (!/^(?:0|[1-9]\d?)$/.test(zText) || !/^(?:0|[1-9]\d*)$/.test(xText) || !/^(?:0|[1-9]\d*)$/.test(yText)) return null;
  const z = Number(zText); const x = Number(xText); const y = Number(yText);
  if (z > 22 || x >= 2 ** z || y >= 2 ** z) return null;
  return provider.urlTemplate.replaceAll("{z}", zText).replaceAll("{x}", xText).replaceAll("{y}", yText).replaceAll("{API_KEY}", encodeURIComponent(provider.apiKey ?? ""));
}

export function adminMapProviderAuthHeaders(provider: RasterAdminMapProvider): Record<string, string> {
  return provider.authHeader ? { [provider.authHeader.name]: provider.authHeader.value } : {};
}

export function isBlockedAdminMapTile(status: number, contentType: string | null, blockedHeader: string | null): boolean {
  if (status < 200 || status >= 300 || blockedHeader !== null) return true;
  return !/^image\/(?:png|jpeg|webp|avif)(?:\s*;|$)/i.test(contentType ?? "");
}

export function escapeMapAttribution(value: string): string {
  return value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}
