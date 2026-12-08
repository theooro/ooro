# OORO vehicle studio

For the targeted camera/material/model-slot follow-up and current asset-quality limitation, see [FIDELITY_FIXES.md](FIDELITY_FIXES.md).

## Scope and implementation manifest

Built from `origin/main` at `44545511103ea89b72b1d0ab986f159235092e30` in the isolated worktree `/home/varneeth/Documents/ooro-vehicle-studio-20261208`. The original `/home/varneeth/Documents/oodo` checkout, index and local changes are preserved. No API, Android, dashboard, shared font, logo, existing metadata, robots or sitemap changes are required.

```text
app/studio/page.tsx                         Server HTML, canonical, WebPage/breadcrumb graph
app/tools/campaign-brief-builder/page.tsx    Validated studio preferences, existing form
components/studio/
  studio-client.tsx                        Configuration state, UI, exports, local object URLs
  studio-config.ts                         Typed placements, defaults and brief serialization
  studio.css                               Route-scoped studio design tokens and layout
  studio-scene.tsx                         Demand-rendered R3F canvas, lights, camera, PNG capture
  vehicle-models.tsx                       Authored dimensional auto/cab preview geometry
  production-vehicle.tsx                   Local GLB loader, Draco, named-mesh material binding
  use-artwork-texture.ts                   CanvasTexture / image / VideoTexture lifecycle
  artwork-input.tsx                       Local creative validation and drag/drop
  use-viewport-activity.ts                 Intersection, visibility, motion and power policy
  graphics-boundary.tsx                    Graphics failure isolation
  hero-vehicle.tsx                         Deferred, decorative homepage vehicle reveal
components/marketing/landing/
  ooro-home.tsx                            Existing semantic homepage + vehicle enhancement
  flagship-home.css                       Scoped dark presentation; no shared CSS edits
public/studio/
  vehicle-preview.svg                     Lightweight, authored static configuration illustration
  draco/                                  Vendored Three glTF WASM decoder and licenses
tests/e2e/vehicle-studio.spec.ts            Studio browser and SSR checks
tests/e2e/homepage-hero-orbit.spec.ts        Vehicle hydration / lifecycle regression checks
.github/workflows/admin-phase2-ci.yml       Include studio in production browser CI
```

The stack remains Next.js 15 App Router, React 19, TypeScript, existing Tailwind/shared typography, Three.js r187, R3F 9 and GSAP. The follow-up adds Drei 10.7.9 for Environment/Lightformer/ContactShadows; it is loaded only with the deferred 3D scene. Three's existing OrbitControls implements camera interaction; projected HTML buttons implement spatial pins without adding Drei. GSAP interpolates preset camera views. Native scrolling drives a curved hero approach; no Lenis, wheel remapping, pin spacers or scroll locks are installed.

```mermaid
flowchart LR
  SSR[Server HTML: copy, headings, links, schema, poster] --> Client[Small client controls]
  Client -->|explicit studio activation| GPU[Dynamic R3F / Three chunk]
  SSR -->|after paint, visible, eligible device| Hero[Deferred hero canvas]
  GPU --> BuiltIn[Dimensional preview models]
  GPU --> GLB[Optional local production GLB]
  Client --> Assets[Local image / MP4 object URLs]
  Assets --> Textures[Per-placement textures + UV transforms]
  Textures --> GPU
  GPU --> PNG[Local 2048px PNG capture]
  Client --> Brief[Validated campaign brief query + local text export]
```

## SSR and SEO guardrails

- Existing `/` metadata and JSON-LD are unchanged. Existing copy and H1–H6 sequence remain intact; the original navigation/footer destinations and real field media remain. The new studio link is additive.
- `/studio` has one server-rendered H1, meaningful server-rendered explanatory text, ordinary links and a self-referencing canonical. Existing organization IDs are referenced rather than inventing a new business entity. No fabricated LocalBusiness address, ratings, inventory or reach claims are emitted.
- The server wrapper is `app/studio/page.tsx`. It renders `<StudioClient />` alongside its own semantic content, `<noscript>` links and structured data. Client components are still pre-rendered by Next. Only `studio-scene.tsx` uses `dynamic(() => import(...), { ssr: false })` through the client entry; none of the scene is required to read the page.
- Studio 3D loads only on request. Homepage 3D waits until after the initial poster/text paint and only loads on a visible, non-reduced-motion, non-economy device. A failed WebGL probe never imports the renderer.
- The viewport has a reserved height at each breakpoint. Canvas hydration does not change document geometry. The existing real passenger still keeps its descriptive alt text and priority image behavior.
- Robots, sitemap partitions, canonical policy, old route slugs, metadata and shared schema are not changed. `/studio` is discoverable through its server-rendered homepage link. No redirect is needed.
- The campaign brief keeps its canonical and existing content. Only allowlisted vehicle/placement/finish values and a validated paint hex are used for the optional prefill. No filenames or blob URLs travel in the query string.
- Tests check hydration geometry, fallback policies, native scrolling, semantic HTML and metadata. Laboratory tests cannot guarantee field Core Web Vitals, 0.00 CLS or 60 FPS on every device. Measure real LCP/CLS/INP after an authorized deployment before claiming those results.

## Performance and lifecycle

R3F runs `frameloop="demand"`, switching to `never` when hidden/offscreen. The DPR is capped at 1.25 on small viewports and 1.75 on desktop. Shadows use one 1024px map. There is no post-processing, remote HDR request or perpetual ambient render loop. Video invalidation is limited to about 30 draws per second and runs only for visible, enabled, playing placements. Reduced motion prevents automatic video and uses instant camera changes after explicit activation. The homepage remains static under reduced motion or economy policy.

OrbitControls wheel zoom is disabled. Its default `touch-action:none` is explicitly corrected to `pan-y`; vertical swipes remain browser gestures. Keyboard users can use view buttons, or focus the canvas and use arrows / plus / minus. The decorative homepage canvas is unfocusable and cannot receive pointer input.

Snapshots temporarily increase the drawing buffer to a maximum 2048px long edge, hide the floor and background for transparency, capture a PNG, and restore renderer dimensions/alpha/background. `preserveDrawingBuffer` remains disabled. Text exports work without WebGL.

Uploaded assets are decoded locally, bounded by file size and dimensions, and referenced only via object URLs. Video is muted and inline. Object URLs, video callbacks, media sources, Three textures, models, materials, controls, observers and GSAP transitions are released on replacement/unmount. Local GLBs must be self-contained; external resource references are rejected. Draco decoder files are served locally and loaded only for compressed production geometry. The decoders retain the upstream Apache-2.0 license.

## Model fidelity and release boundary

The repository contains no approved, photorealistic vehicle GLBs, baked AO maps or licensed Bengaluru HDR environments. The included models are genuine interactive 3D dimensional concepts, not product photographs, manufacturer CAD or proof of installed inventory. They are labeled accordingly. Analytical daylight/night lighting is provided; no HDR street environment is claimed. The existing actual installation photography/video is preserved.

The studio can already load artist-supplied, contract-compliant GLBs through **Use a production vehicle model**. The artist contract is in `ASSET_PREPARATION.md`. Shipping a DNEG-quality result still requires those approved assets, visual calibration against OORO's real installation, device profiling and field Core Web Vitals verification. Do not relabel the current concept geometry as photorealistic.

Exterior wraps, roof banners and topper concepts are planning preferences, not assertions that every fleet vehicle permits them. OORO must confirm vehicle suitability, operator consent, local permissions, print specifications and availability before booking. This tool neither submits local creative files nor reserves stock.
