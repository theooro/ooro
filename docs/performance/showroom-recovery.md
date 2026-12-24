# Showroom performance recovery

This branch starts at approved dashboard commit 8804809.

The showroom originally used a 230,560-byte 1280 × 853 WebP as a CSS background. At 412px and DPR 1.75, it occupies 372 × 232.5 CSS pixels. Its discovery depended on CSS and a script revealing the root loading boundary. The initial page also requested an oversized logo, hidden film poster and lower-page video poster.

The branch renders the same artwork with picture, AVIF and WebP variants in initial HTML. High fetch priority applies to the selected image. The layout preserves the original frame and object fit. The root loading fallback now lives in the customer route group, with a separate onboarding fallback for useSearchParams. The homepage renders directly with JavaScript disabled.

Logo preload and sizing can be configured by homepage consumers. Hidden film media mounts on demand. The lower film poster loads as its video approaches the viewport. Below-fold editorial sections use native content visibility with reserved sizes. The telemetry font uses lossless WOFF2 compression and a Latin subset, with the full font available for other glyphs. Campaign canvases draw near the viewport at their displayed pixel size. The hidden WebGL texture draws when its view is active.

The shared Brand defaults retain the existing customer shell behavior. Dashboard source, API contracts, authentication handlers and database schema are unchanged.

The complete measurement report, traces, viewport screenshots and logs are stored locally in /home/varneeth/Documents/ooro-homepage-performance-evidence. Measurements use Lighthouse 13.2.0 and Chromium 146. The mobile profile uses 412 × 823, DPR 1.75, 4× CPU and simulated 150ms RTT / 1,638.4 Kbps throughput. Desktop uses 1440 × 900, DPR 1 and provided throttling.

Some existing homepage tests target removed .flagship-product elements or obsolete copy. Their failures were reproduced on the approved baseline. Current showroom checks cover all four requested mobile widths, no-JavaScript rendering, one selected poster request, native scrolling, showroom views, accessibility, public metadata and layout. Test logs distinguish the baseline failures from candidate checks.

## Final controlled measurements

The retained runtime implementation is a5d6ab6, with a245674 beneath it. The final acceptance batch is `reviewed` (production build 17), measured after restoring the higher-quality image variants. Runtime files and all showroom asset checksums remained unchanged through this batch. This is the current showroom homepage, not the earlier PR #74 auto-photo version.

### Mobile

| Build | Run | Score | LCP ms | CLS | TBT ms | FCP ms |
|---|---:|---:|---:|---:|---:|---:|
| Baseline 8804809 | 1 | 59.00 | 5290.65 | 0.00 | 933.50 | 1220.32 |
| Baseline 8804809 | 2 | 66.00 | 5223.84 | 0.00 | 590.10 | 1274.21 |
| Baseline 8804809 | 3 | 64.00 | 5219.55 | 0.00 | 657.57 | 1241.14 |
| Baseline 8804809 | 4 | 66.00 | 5217.36 | 0.00 | 530.29 | 1681.77 |
| Baseline 8804809 | 5 | 67.00 | 5221.21 | 0.00 | 537.00 | 1248.55 |
| Baseline 8804809 | Median | 66.00 | 5221.21 | 0.00 | 590.10 | 1248.55 |
| Retained candidate | 1 | 94.00 | 2964.77 | 0.00 | 61.50 | 1530.92 |
| Retained candidate | 2 | 94.00 | 2948.42 | 0.00 | 47.00 | 1535.30 |
| Retained candidate | 3 | 95.00 | 2929.06 | 0.00 | 43.00 | 1522.88 |
| Retained candidate | 4 | 95.00 | 2932.09 | 0.00 | 40.00 | 1524.11 |
| Retained candidate | 5 | 95.00 | 2933.50 | 0.00 | 38.00 | 1528.80 |
| Retained candidate | Median | 95.00 | 2933.50 | 0.00 | 43.00 | 1528.80 |

### Desktop

| Build | Run | Score | LCP ms | CLS | TBT ms | FCP ms |
|---|---:|---:|---:|---:|---:|---:|
| Baseline 8804809 | 1 | 98.00 | 387.14 | 0.00 | 134.64 | 344.81 |
| Baseline 8804809 | 2 | 97.00 | 433.58 | 0.00 | 148.61 | 343.51 |
| Baseline 8804809 | 3 | 80.00 | 810.96 | 0.00 | 438.35 | 129.42 |
| Baseline 8804809 | 4 | 97.00 | 387.22 | 0.00 | 140.87 | 327.26 |
| Baseline 8804809 | 5 | 97.00 | 375.74 | 0.00 | 146.61 | 334.13 |
| Baseline 8804809 | Median | 97.00 | 387.22 | 0.00 | 146.61 | 334.13 |
| Retained candidate | 1 | 100.00 | 328.22 | 0.00 | 0.00 | 328.22 |
| Retained candidate | 2 | 100.00 | 365.89 | 0.00 | 0.00 | 365.89 |
| Retained candidate | 3 | 100.00 | 360.69 | 0.00 | 0.00 | 360.69 |
| Retained candidate | 4 | 100.00 | 333.94 | 0.00 | 0.00 | 333.94 |
| Retained candidate | 5 | 100.00 | 352.93 | 0.00 | 0.00 | 352.93 |
| Retained candidate | Median | 100.00 | 352.93 | 0.00 | 0.00 | 352.93 |

## Findings and acceptance

**FAIL — mobile LCP remains above 2.5 seconds.** The final median is 2.934 seconds, down from 5.221 seconds. Desktop passes at 0.353 seconds, with score 100. Both modes retain CLS 0. These are lab results, not production p75 measurements.

At 412px / DPR 1.75, the retained image is `/showroom-768.avif`, 768 × 512, 46,212 bytes, displayed in the unchanged 372 × 232.5px frame. At 360/390px it selects the 640px variant (37,224 bytes). The original `/ride.webp` is 1280 × 853, 230,560 bytes, and remains unchanged.

Median observed mobile trace phases: baseline TTFB 15.72ms, discovery delay 159.79ms, transfer 6.20ms, render delay 195.64ms; candidate TTFB 8.92ms, discovery delay 21.15ms, transfer 18.81ms, render delay 205.22ms. These observed loopback phases are not a decomposition of the separately simulated mobile LCP. Critical style/layout work remains; image transfer alone does not explain the remaining modeled delay. Modeled FCP increased from 1.249s to 1.529s and is not claimed improved.

Extra image preload hints (including earlier React resource registration), lower-quality AVIF encoding, a 672px variant, footer content visibility, full CSS inlining and font preloads did not establish a reliably passing median. The extra runtime experiments were reverted. An earlier five-run batch of the retained runtime had a 2.592s median; the latest 2.934s batch is used for acceptance rather than selecting the better historical result. The shared workstation and trace/scheduling sensitivity limit repeatability. All raw experiment reports are retained locally.

The footer experiment's desktop results and browser check were invalidated when its generated asset was removed before teardown finished. Those results are excluded from acceptance evidence. The final restored build started with a fixed asset set and passed a checksum comparison after Lighthouse completed.

Validation on the final build: 22 current homepage checks, 63 client-workspace checks and two native film/keyboard navigation checks passed. The API suite passed 210 tests, skipped 21 and failed zero. TypeScript and production build passed; ESLint has zero errors and 38 existing warnings. Homepage and in-view footer axe checks report zero violations. Before/after hero screenshots cover 360, 390, 412, 430 and 1440px, with separate section viewport captures. Full-page screenshots with blank offscreen content-visibility regions are excluded from visual acceptance.

Legacy homepage assertions targeting removed hero selectors and obsolete copy fail on the approved baseline too. This work does not claim the entire historical homepage suite or GitHub CI is green. No CI run was triggered because pushing is not authorized. No API, authentication, database, payment, billing, admin, R2 or Android source was changed. Client dashboard components and routing are unchanged; the shared Brand component retains its default behavior.

No push, merge or deployment was performed. The mobile target remains a release blocker. Full reports, traces, screenshots, experiment notes, logs and the changed-file list are in the local `ooro-homepage-performance-evidence/final-acceptance` directory beside this worktree.
