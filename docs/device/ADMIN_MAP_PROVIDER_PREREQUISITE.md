# Admin live-map provider setup and prerequisite

## Preferred option: Google Maps JavaScript API

The Admin map can use Google's official Maps JavaScript API for interactive browser rendering. OORO's existing authenticated `/api/admin/map` remains the only source of marker/GPS data; Google receives no driver/device GPS ingestion and does not decide OORO authorization, fleet ownership, or which markers may be shown. The browser key is intentionally public to the authorized Admin browser after the server-side approval/configuration gate. It must be restricted as described below.

The supported code configuration is:

| Variable | Visibility | Purpose |
| --- | --- | --- |
| `OORO_ADMIN_MAP_PROVIDER_APPROVED` | server-only | Must remain `false`/unset until the operator confirms account approval, billing, key restrictions, terms/privacy review, and attribution behavior. |
| `OORO_ADMIN_MAP_PROVIDER_TYPE` | server-only | Set to `google-maps-js` to use the Maps JavaScript API, or `raster` for an independently approved XYZ raster provider. |
| `OORO_ADMIN_MAP_GOOGLE_BROWSER_KEY` | browser key, served only to authorized Admin browsers | Google Maps JavaScript API key. It is visible in the browser by design; use HTTP referrer restrictions and API restrictions. Never reuse a server credential here. |
| `OORO_ADMIN_MAP_GOOGLE_MAP_ID` | non-secret config, served to authorized Admin browsers | Optional Google Cloud Map ID for a cloud-managed map style. Omit until an operator provisions one. |

Google's Maps JavaScript API renders its Google Maps logo and copyright/third-party attribution inside the Google map. The implementation deliberately does not ask for or synthesize an attribution/license string for Google and must not hide, restyle, or cover Google's in-map attribution. Generic raster providers continue to require `OORO_ADMIN_MAP_TILE_ATTRIBUTION` and `OORO_ADMIN_MAP_TILE_LICENSE`; do not put Google endpoints in the raster adapter and do not proxy Google map tiles.

The browser loader is deferred until an authenticated Admin visits the map and the server returns an approved Google configuration. It loads only the Maps JavaScript API (`loading=async`, `auth_referrer_policy=origin`) and creates a normal map with OORO's backend-provided markers. It does not load Places, Geocoding, Routes, Street View, Static Maps, or Map Tiles API. No such service is currently required by the existing product. See Google's [Maps JavaScript API policies](https://developers.google.com/maps/documentation/javascript/policies), [loading guidance](https://developers.google.com/maps/documentation/javascript/load-maps-js-api), [security guidance](https://developers.google.com/maps/api-security-best-practices), and [usage/billing documentation](https://developers.google.com/maps/documentation/javascript/usage-and-billing) before approval.

## Operator actions before enabling Google

1. Select/approve an OORO Google Cloud project and account, enable billing, and enable only **Maps JavaScript API**. Review current regional pricing, map-load SKUs, quotas, budgets/alerts, and expected Admin map usage. Maps are pay-as-you-go; each map load may incur Dynamic Maps usage. No usage estimate or price is set in this repository.
2. Create a dedicated browser API key. Apply an **HTTP referrer** application restriction for the exact authorized Admin origins (include local development only in a separate development key if needed). Apply an **API restriction** allowing only Maps JavaScript API. Use separate keys for development and production; monitor usage. Rotate by creating and testing a replacement restricted key, update the deployment secret, then revoke the old key.
3. If a cloud style is desired, create the map in the approved project and set its Map ID using `OORO_ADMIN_MAP_GOOGLE_MAP_ID`; otherwise omit it. Do not supply or invent a Map ID/style.
4. Before production enablement, have the operator/legal owner verify the public Terms of Use and Privacy Policy meet Google's current Maps requirements and OORO's location/privacy policy. Google's Maps JS policy requires publicly accessible terms/privacy that incorporate the applicable Google Maps terms and privacy policy.
5. Deliver the browser key through local `.env.local` for local verification and through the deployment platform's protected environment configuration for the web app runtime. Set `OORO_ADMIN_MAP_PROVIDER_TYPE=google-maps-js` and set `OORO_ADMIN_MAP_PROVIDER_APPROVED=true` only after the preceding checks. The server route returns the restricted browser key only to an Admin with `device:read`; it never logs it. Do not put it in source control or a general-purpose `NEXT_PUBLIC_*` variable. It is still observable to that authorized browser, so the Google restrictions are essential.

Environment placeholders are in the root `.env.example`. The current checkout has no Google Cloud project, billing, browser key, Map ID, or approval evidence configured. Google rendering has not been enabled or verified.

## Generic raster provider (existing alternative)

The earlier Admin live map used OpenStreetMap's public raster tiles directly from `https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png`. The code and inspected local environment files contain no pre-existing approved provider/account configuration. Environment inspection checked variable names only and did not print values.

On 2026-12-11, a local tile request returned HTTP 200 with an image containing “403 Access blocked — App is not following the tile usage policy” and an `x-blocked` response header. The HTTP status is 200, so Leaflet treats this policy message image as a successfully loaded tile; its normal `tileerror` handler cannot detect this response shape. Do not work around the block, proxy/scrape these tiles, or rotate subdomains to evade provider policy.

Live tiles are disabled unless the server environment explicitly sets `OORO_ADMIN_MAP_PROVIDER_APPROVED=true` and supplies all of the following:

- `OORO_ADMIN_MAP_TILE_URL_TEMPLATE`: the authorized HTTPS XYZ URL template containing `{z}`, `{x}`, and `{y}`. If a private provider key is needed, use the `{API_KEY}` placeholder instead of embedding a key in the URL.
- `OORO_ADMIN_MAP_TILE_API_KEY`: the provider-issued key for an `{API_KEY}` URL placeholder, delivered through the deployment's server-side secret mechanism only. It is never returned to the browser. Credentialed providers are fetched through an authenticated same-origin proxy. The proxy refuses redirects, limits tile size, rejects non-image/error responses, and turns an `x-blocked`, `x-policy-blocked`, or `x-tile-error` response into a tile failure.
- Alternatively, for providers that require an HTTP credential header, use `OORO_ADMIN_MAP_TILE_AUTH_HEADER_NAME` (`Authorization`, `X-API-Key`, or `X-Access-Token`) and `OORO_ADMIN_MAP_TILE_AUTH_HEADER_VALUE`. Deliver the value through the server-side secret mechanism only. The header option cannot be combined with the URL API-key option and is never returned to the browser. Do not configure cookie headers or arbitrary header names.
- `OORO_ADMIN_MAP_TILE_ATTRIBUTION`: the provider's exact required attribution text.
- `OORO_ADMIN_MAP_TILE_LICENSE`: the applicable license/usage text.

For public OSM, first confirm that the intended production usage complies with the OSM tile usage policy and obtain any required approval. Only the fixed direct template `https://tile.openstreetmap.org/{z}/{x}/{y}.png` is accepted; OSM endpoints are never proxied or credential-wrapped. Because browser image requests cannot reliably inspect cross-origin response headers, an OSM HTTP-200 policy image may not trigger a tile error. The existing screen-record list and provider notice remain available. For another approved service, the operator must supply its provider/account approval, authorized HTTPS endpoint/template, secret-delivery method if applicable (URL key placeholder or one of the supported credential headers), and exact attribution/license text. Do not invent these values. The code currently has no approved provider/account documented, so actual authorized live tile rendering is unverified.

When required configuration is absent or invalid, the Admin UI renders the accessible keyboard-operable screen-record fallback and makes no tile request. Synthetic browser tests cover missing configuration, configured attribution, tile failure behavior, and fallback. This does not establish live provider delivery or physical GPS acceptance.
