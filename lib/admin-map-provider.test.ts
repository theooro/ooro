import assert from "node:assert/strict";
import test from "node:test";
import { adminMapProviderAuthHeaders, adminMapProviderEnvironment as envNames, adminMapProviderProblems, escapeMapAttribution, isBlockedAdminMapTile, publicAdminMapProvider, readAdminMapProvider, resolveAdminMapTileUrl } from "./admin-map-provider";

const validEnv = {
  [envNames.approved]: "true",
  [envNames.urlTemplate]: "https://tiles.example.test/tiles/{z}/{x}/{y}.png?key={API_KEY}",
  [envNames.apiKey]: "synthetic-provider-key",
  [envNames.attribution]: "Synthetic Tiles contributors",
  [envNames.license]: "Synthetic test license",
};

test("map tiles stay disabled until the provider is explicitly approved and fully configured", () => {
  assert.equal(readAdminMapProvider({}), null);
  assert.equal(readAdminMapProvider({ ...validEnv, [envNames.approved]: "false" }), null);
  assert.equal(readAdminMapProvider({ ...validEnv, [envNames.attribution]: "" }), null);
  assert.equal(publicAdminMapProvider(null).configured, false);
});

test("Google Maps JavaScript config is disabled by default and exposes only its browser-restricted key", () => {
  const googleEnv = {
    [envNames.approved]: "true",
    [envNames.providerType]: "google-maps-js",
    [envNames.googleBrowserKey]: "synthetic-browser-key-for-tests",
    [envNames.googleMapId]: "synthetic_map_id",
  };
  assert.equal(readAdminMapProvider({ ...googleEnv, [envNames.approved]: undefined }), null);
  assert.equal(readAdminMapProvider({ ...googleEnv, [envNames.googleBrowserKey]: "" }), null);
  const provider = readAdminMapProvider(googleEnv);
  assert.ok(provider);
  assert.equal(provider.delivery, "GOOGLE_MAPS_JS");
  assert.deepEqual(publicAdminMapProvider(provider), {
    configured: true,
    providerType: "google-maps-js",
    googleBrowserKey: "synthetic-browser-key-for-tests",
    googleMapId: "synthetic_map_id",
  });
  assert.equal(JSON.stringify(publicAdminMapProvider(provider)).includes("OORO_ADMIN_MAP_GOOGLE"), false);
  assert.equal(readAdminMapProvider({ ...googleEnv, [envNames.googleMapId]: "bad/map/id" }), null);
  assert.equal(readAdminMapProvider({ ...googleEnv, [envNames.providerType]: "google-map-tiles" }), null);
});

test("an approved credentialed provider is server proxied without returning its key", () => {
  const provider = readAdminMapProvider(validEnv);
  assert.ok(provider);
  assert.equal(provider.delivery, "SERVER_PROXY");
  assert.equal(resolveAdminMapTileUrl(provider, "4", "8", "6"), "https://tiles.example.test/tiles/4/8/6.png?key=synthetic-provider-key");
  assert.deepEqual(publicAdminMapProvider(provider), {
    configured: true,
    providerType: "raster",
    tileUrlTemplate: "/api/admin/map-tiles/{z}/{x}/{y}",
    attribution: "Synthetic Tiles contributors",
    license: "Synthetic test license",
  });
  assert.equal(resolveAdminMapTileUrl(provider, "4", "16", "6"), null);
  assert.equal(resolveAdminMapTileUrl(provider, "../4", "0", "0"), null);
});

test("server-side authorization headers stay private and are sent only by the proxy", () => {
  const headerEnv = {
    [envNames.approved]: "true",
    [envNames.urlTemplate]: "https://tiles.example.test/tiles/{z}/{x}/{y}.png",
    [envNames.authHeaderName]: "Authorization",
    [envNames.authHeaderValue]: "Bearer synthetic-provider-secret",
    [envNames.attribution]: "Synthetic Tiles contributors",
    [envNames.license]: "Synthetic test license",
  };
  const provider = readAdminMapProvider(headerEnv);
  assert.ok(provider);
  if (provider.delivery === "GOOGLE_MAPS_JS") assert.fail("Expected a raster provider configuration.");
  assert.deepEqual(adminMapProviderAuthHeaders(provider), { authorization: "Bearer synthetic-provider-secret" });
  assert.deepEqual(publicAdminMapProvider(provider), {
    configured: true,
    providerType: "raster",
    tileUrlTemplate: "/api/admin/map-tiles/{z}/{x}/{y}",
    attribution: "Synthetic Tiles contributors",
    license: "Synthetic test license",
  });
  assert.equal(JSON.stringify(publicAdminMapProvider(provider)).includes("synthetic-provider-secret"), false);
  assert.equal(readAdminMapProvider({ ...headerEnv, [envNames.authHeaderValue]: "   " }), null);
  assert.equal(readAdminMapProvider({ ...headerEnv, [envNames.authHeaderName]: "Cookie" }), null);
  assert.equal(readAdminMapProvider({ ...headerEnv, [envNames.apiKey]: "another-secret" }), null);
});

test("public OSM tiles are direct only and credential wrapping is rejected", () => {
  const osm = readAdminMapProvider({
    [envNames.approved]: "true",
    [envNames.urlTemplate]: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    [envNames.attribution]: "© OpenStreetMap contributors",
    [envNames.license]: "Open Database License",
  });
  assert.equal(osm?.delivery, "DIRECT_OSM");
  assert.equal(readAdminMapProvider({ ...validEnv, [envNames.urlTemplate]: "https://tile.openstreetmap.org/{z}/{x}/{y}.png?key={API_KEY}" }), null);
  assert.equal(readAdminMapProvider({ ...validEnv, [envNames.apiKey]: undefined, [envNames.urlTemplate]: "https://tile.openstreetmap.org/provider-secret/{z}/{x}/{y}.png" }), null);
  assert.equal(readAdminMapProvider({ ...validEnv, [envNames.apiKey]: undefined, [envNames.urlTemplate]: "https://tiles.example.test/{z}/{x}/{y}.png?token=embedded-secret" }), null);
});

test("tile errors, non-image blocked responses, and x-blocked policy responses are rejected", () => {
  assert.equal(isBlockedAdminMapTile(403, "image/png", null), true);
  assert.equal(isBlockedAdminMapTile(200, "text/html", null), true);
  assert.equal(isBlockedAdminMapTile(200, "image/png", "policy"), true);
  assert.equal(isBlockedAdminMapTile(200, "image/webp", null), false);
  assert.equal(escapeMapAttribution("<img src=x onerror=alert(1)> & map"), "&lt;img src=x onerror=alert(1)&gt; &amp; map");
});

test("configuration gaps are reported as variable names and never as values", () => {
  assert.deepEqual(adminMapProviderProblems({}), { missing: [envNames.approved, envNames.providerType, envNames.googleBrowserKey], invalid: [] });
  assert.deepEqual(adminMapProviderProblems({ [envNames.providerType]: "google-maps-js", [envNames.googleBrowserKey]: "synthetic-browser-key" }), { missing: [envNames.approved], invalid: [] });
  assert.deepEqual(adminMapProviderProblems({ [envNames.approved]: "yes", [envNames.providerType]: "google-maps-js", [envNames.googleBrowserKey]: "has space", [envNames.googleMapId]: "bad/id" }),
    { missing: [], invalid: [envNames.approved, envNames.googleBrowserKey, envNames.googleMapId] });
  assert.deepEqual(adminMapProviderProblems({ [envNames.approved]: "true", [envNames.urlTemplate]: validEnv[envNames.urlTemplate] }), { missing: [envNames.attribution, envNames.license, envNames.apiKey], invalid: [] });
  assert.deepEqual(adminMapProviderProblems({ [envNames.approved]: "true", [envNames.providerType]: "other" }), { missing: [], invalid: [envNames.providerType] });
  assert.deepEqual(adminMapProviderProblems({ ...validEnv, [envNames.apiKey]: undefined }), { missing: [envNames.apiKey], invalid: [] });
  assert.deepEqual(adminMapProviderProblems(validEnv), { missing: [], invalid: [] });

  const env = { [envNames.approved]: "true", [envNames.providerType]: "google-maps-js", [envNames.googleBrowserKey]: "secret value" };
  const published = publicAdminMapProvider(readAdminMapProvider(env), env);
  assert.equal(published.configured, false);
  assert.deepEqual(published.invalid, [envNames.googleBrowserKey]);
  assert.equal(JSON.stringify(published).includes("secret value"), false);
});
