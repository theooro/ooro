# Initial vehicle studio verification — 8 December 2026

Historical record of the initial implementation. The subsequent targeted fidelity pass is documented in [FIDELITY_FIXES.md](FIDELITY_FIXES.md); genuine GLBs and matching previews are now present, while final auto-rickshaw art quality remains incomplete.

Source: isolated branch `feature/vehicle-branding-studio-20261208`, based on merged main `4454551`, in `/home/varneeth/Documents/ooro-vehicle-studio-20261208`. Changes are uncommitted and unpublished. The original dirty checkout was not edited, reset, cleaned or stashed.

## Final checks

| Check | Result |
| --- | --- |
| `pnpm build` | Passed: API compilation and Next.js production build; 220 static pages generated |
| `pnpm typecheck` | Passed after the final build |
| Full ESLint | Zero errors, 33 existing warnings |
| Focused landing/studio/test lint | Passed without warnings |
| Production browser suite | **73 passed** in 2.2 minutes |
| Reduced-motion/context-loss repeat | **3 passed** in 22.3 seconds |
| `git diff --check` | Passed |
| Protected source/assets comparison | All 12 checked files byte-identical to base |

Production checks ran with one Playwright worker, a disposable local Next production server, a synthetic local SEO webhook secret and IndexNow disabled. The ignored `tmp/studio.playwright.config.ts` gives Playwright ownership of the server lifecycle; it does not change the shipped config. The committed CI workflow now includes the new studio suite in its existing production-browser step.

```sh
pnpm build
pnpm typecheck
pnpm lint
# Start a local production server, then use the repo's existing configuration:
PLAYWRIGHT_BASE_URL=http://127.0.0.1:3141 pnpm exec playwright test \
  tests/e2e/vehicle-studio.spec.ts \
  tests/e2e/homepage-hero-orbit.spec.ts \
  tests/e2e/homepage.spec.ts \
  tests/e2e/homepage-restoration.spec.ts \
  tests/e2e/bengaluru-search-landing.spec.ts \
  tests/e2e/seo-engine.spec.ts --workers=1
```

For the publishing-webhook positive-path test, set the same disposable `SEO_PUBLISH_SECRET` on the local server and `SEO_TEST_PUBLISH_SECRET` on Playwright, and keep `SEO_INDEXNOW_ENABLED=false`. No live inventory, campaign delivery, search submission, production database or deployment was used.

## Coverage and visual inspection

- Homepage responsive checks at 320, 360, 390, 430, 768, 1024, 1280 and 1440px. Studio checks at 390, 768 and 1440px.
- Hero hydration does not move existing text, CTAs, media or sections; text and real field media stay unobscured.
- Reduced motion, low-power policy, missing WebGL, offscreen/tab visibility, ambient pause, runtime preference changes, context loss and GPU-buffer release.
- Native wheel scrolling, vertical mobile touch behavior, PageDown/End/Home, existing mobile menu, simulator, journey, map, gallery and footer destinations.
- Studio auto/cab switching, camera presets, per-surface image upload and UV transforms, original-field-film video texture/play/pause, day/night lighting, PNG capture and brief handoff.
- PNG export inspected as RGBA at 2048 × 1382 with alpha range 0–255. This verifies real transparency, not a dark background baked into the export.
- Valid self-contained GLB loading and rejection of missing placement meshes; fallback planner survives invalid assets.
- Server-rendered content with JavaScript disabled, canonical/schema checks, WCAG A/AA scans and keyboard controls.
- All existing focused SEO registry, quality-gate, redirect, sitemap, publication, estimator and responsive checks.
- Desktop/mobile screenshots and studio vehicle/interior/export renders inspected. These verify layout and functional previews; they do not certify photorealism or physical fleet hardware.

The previous renderer's readiness state was incorrectly reusable after a reduced-motion unmount. It now resets with the renderer's motion policy, and the context-loss regression passed repeated runs. The native keyboard test now waits for Chromium's End-key animation to settle before issuing Home; no page keyboard/scroll interception was introduced.

## Preserved boundaries

Byte comparisons confirm unchanged `app/page.tsx`, `app/layout.tsx`, robots, sitemap index, llms route, global CSS, shared footer, shared Brand, original SVG and all three real field-media files. Original SVG SHA-256: `d128703d234b26739957fc06189a11d0a0394b9d28f3269adc0b3c7e2421c356`.

No existing URL, metadata export, heading copy or section order was changed. The homepage's studio link is additive. The campaign brief's existing canonical/content remains; studio preferences are optional, validated prefill. CI changes only add the studio suite to the production-browser step. The only vendored code is the existing Three package's Draco decoder with upstream licences and a file-scoped ESLint suppression.

## Remaining limitations

The included vehicle geometry is explicitly labeled a dimensional concept. Approved photorealistic vehicle GLBs, measured mounts, baked AO and licensed HDR environments are not present in this repository. The local GLB importer and [artist contract](ASSET_PREPARATION.md) support that next asset stage. Current daylight/night lighting is analytical studio lighting.

No physical device acceptance or field Core Web Vitals/60-FPS guarantee is claimed. The production build reports 119 kB initial JavaScript for `/studio` and 129 kB for `/`; the renderer loads separately. Real LCP/CLS/INP and GPU budgets still need measurements on the deployed site and representative devices. Existing Next.js negative-404 SEO tests can emit `NoFallbackError` server diagnostics while returning the expected response; those unchanged routes pass their assertions.

Local logs and screenshots are under ignored `tmp/studio-*` paths and are not source changes. No commit, push, PR, merge or deployment was performed for this task.
