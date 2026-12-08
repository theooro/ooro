# Targeted 3D fidelity verification — 8 December 2026

Worktree: `/home/varneeth/Documents/ooro-vehicle-studio-20261208`
Branch: `feature/vehicle-branding-studio-20261208`, based on `4454551`.
All work remains uncommitted and unpublished. The original dirty checkout at `/home/varneeth/Documents/oodo` remains on `sprint16/driver-real-app`; it was not reset, cleaned, stashed or edited during this pass.

## Results

| Check | Result |
| --- | --- |
| Homepage / studio / SEO production-browser suite | **81 passed**, 5.0 minutes |
| Final physical-material guard: desktop/mobile hydration + canonical GLB rendering | **3 passed**, 38.8 seconds |
| `pnpm typecheck` | Passed |
| Targeted ESLint for changed entries, studio components, tests and poster script | Passed, no warnings |
| Full source ESLint excluding generated `tmp/**` artifacts | 0 errors, 33 existing warnings |
| `pnpm build` | Passed, including the API build invoked by the existing script |
| `git diff --check` | Passed |
| Actual-model poster rendering | Four transparent RGBA PNGs, each **1600×900**, validated and generated from the runtime models |

The final material guard restores Three's physical shader defines after copying Standard material properties. The three render tests were rerun against the final production build after this guard. The complete suite command was:

```sh
SEO_TEST_PUBLISH_SECRET=ooro-local-studio-test-secret-1234567890 \
pnpm exec playwright test \
  tests/e2e/seo-engine.spec.ts \
  tests/e2e/homepage.spec.ts \
  tests/e2e/homepage-hero-orbit.spec.ts \
  tests/e2e/homepage-restoration.spec.ts \
  tests/e2e/bengaluru-search-landing.spec.ts \
  tests/e2e/vehicle-studio.spec.ts \
  tests/e2e/vehicle-fidelity.spec.ts \
  --config=tmp/studio.playwright.config.ts --workers=1
```

The ignored local config runs a production server on `127.0.0.1:3141`, with a disposable publishing-test secret and IndexNow disabled. CI runs the same public test files against its production server. No indexing submission, production mutation or deployment was performed.

Logs are under ignored `tmp/`: `fidelity-browser-final.log`, `fidelity-material-final.log`, `fidelity-build.log`, `fidelity-typecheck.log`, `fidelity-lint.log`, and `fidelity-source-lint.log`. Screenshot evidence includes `tmp/studio-checks/home-{390,1440}.png`, `studio-static-{390,768,1440}.png`, `auto-3d.png`, `cab-3d.png`, `cab-transparent.png`, and `tmp/fidelity-checks/hero-screen-hold.png`.

## Coverage and corrections found during verification

- Responsive homepage checks at 320, 360, 390, 430, 768, 1024, 1280 and 1440 pixels; studio checks at 390, 768 and 1440 pixels.
- Actual camera movement through the doorway, measured LCD framing, 225vh of native sticky travel, reverse scroll and release into hardware. No model spinning, wheel interception or pin spacer.
- No-JavaScript semantic content and posters on both routes. Scoped noscript styles reveal existing server-rendered streaming content without editing the shared loading/layout files.
- Reduced motion, low-power/static fallback, unavailable WebGL, context loss, offscreen/tab pause, buffer release and no browser-console errors.
- The pause test drains an already submitted frame before requiring a sustained interval with zero GPU draws. It does not permit a continuous offscreen render loop.
- Dark night floor, unchanged content bounds before/after hydration, unobscured CTAs and field photography, native wheel/touch scrolling, existing navbar/footer destinations, keyboard controls and WCAG A/AA checks.
- Real default models and local model imports, named slot binding, physical paint/glass, HDR lighting, creative uploads, video pause/play, transparent PNG export and campaign-brief handoff.
- Metadata, canonicals, structured data, robots/sitemaps, eligible/noindex routes, internal links and the publishing endpoint's validation behavior.

## File manifest for this pass

| Files | Purpose |
| --- | --- |
| `app/page.tsx`, `app/studio/page.tsx` | Pass server-discovered assets; scoped no-script fallback. Existing metadata, copy and structured data retained. |
| `components/marketing/landing/ooro-home.tsx` | Add the native-scroll hero chapter wrapper and asset props. |
| `components/marketing/landing/flagship-home.css` | Append scoped native sticky rules, reduced-motion behavior and loading visibility. Approved styles remain intact. |
| `components/studio/hero-camera-path.ts`, `hero-vehicle.tsx`, `studio-scene.tsx` | Camera orbit/dolly/hold, measured screen framing, refresh-rate-corrected 0.08 damping, playback, lifecycle and dark floor. |
| `components/studio/studio-lighting.tsx` | Local HDRI, one-shot softbox environment and contact shadows. |
| `components/studio/production-vehicle.tsx`, `vehicle-contract.ts`, `vehicle-models.tsx` | Canonical mesh slots, compatible fallback/imports, validated Draco loading, physical materials and resource disposal. |
| `components/studio/artwork-fit.ts`, `use-artwork-texture.ts` | Physical UV aspect and GPU letterboxing for image/video creatives. |
| `components/studio/vehicle-assets.server.ts`, `no-script-fallback.tsx` | Genuine-file discovery, content-versioned poster URLs and scoped no-JS visibility. |
| `components/studio/studio-client.tsx`, `studio.css` | Matching vehicle/light poster, retain it until GLB readiness, attribution link; existing controls retained. |
| `public/models/auto.glb`, `cab.glb`, `CREDITS.md`, `README.md` | Credited source models, canonical surfaces, Draco compression and preparation details. |
| `public/studio/posters/*`, `env/studio-small-03-1k.hdr`, `ooro-sample-ad.mp4` | Actual-model previews, licensed studio environment and authored sample creative. |
| `scripts/studio/prepare-vehicles.py`, `render-posters.mjs` | Reproducible Blender preparation and verified model-derived poster capture. |
| `tests/e2e/vehicle-fidelity.spec.ts`, `homepage-hero-orbit.spec.ts`, `fixtures/studio-model.ts` | Focused geometry, camera, fallback, lifecycle, UV, dark-floor and SSR checks. |
| `.github/workflows/admin-phase2-ci.yml` | Include the fidelity tests in the existing public production-browser job. |
| `package.json`, `pnpm-lock.yaml` | Add `@react-three/drei@10.7.9` for the requested Environment/Lightformer/ContactShadows features. |
| `docs/studio/*` | Asset contract, provenance, implementation and verification records. |

Earlier uncommitted campaign-brief-builder, homepage-test and studio work remains preserved. It is not attributed to this follow-up. Diff inspection found no changes to APIs, Android, dashboard routes, shared fonts/styles, shared navigation/footer, field media, robots or sitemaps in this pass.

Untouched logo SHA-256: `d128703d234b26739957fc06189a11d0a0394b9d28f3269adc0b3c7e2421c356`.

## Remaining limitations

The auto source is a lower-detail textured Indian auto-rickshaw: **9,368 triangles** including OORO hardware and advertising overlays. It is genuine artist-authored geometry, but does **not** satisfy the requested photorealistic, high-poly Bajaj RE standard. A higher-quality licensed source or automotive-artist pass is still required. The Swift cab contains **425,940 triangles** and needs a carefully authored mobile LOD before claiming universal device performance.

Both vehicles remain advertising concepts; mounting positions and dimensions need comparison with actual OORO installations. The original creators and licences are listed in `public/models/CREDITS.md` and embedded in the GLBs. No physical-device 60-FPS certification or deployed LCP/CLS/INP result is claimed. Initial JavaScript remains approximately 130 kB for `/` and 119 kB for `/studio`; Three/Drei and models are deferred.
