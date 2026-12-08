# Targeted fidelity pass — 8 December 2026

The existing dark palette, fonts, public copy, navigation/footer and studio controls are retained. Prior uncommitted work is preserved; a local pre-edit source archive is under ignored `tmp/fidelity-before/`. No API, dashboard, canonical, robots or sitemap changes belong to this pass.

## Implemented

- Native CSS sticky hero stage with **225vh** of scroll travel. The page retains ordinary document scrolling; no wheel/touch cancellation or ScrollTrigger pin spacer is used. Reduced motion collapses the extended track and keeps a static view.
- Camera choreography: front three-quarter orbit from 0–0.45, a curved passage through the +X passenger doorway from 0.45–0.85, then a centred LCD hold from 0.85–1. Camera position and look target damp with a 60 Hz base factor **0.08** (refresh-rate corrected), including in reverse. The vehicle transform remains stationary. Screen framing adapts to viewport aspect and measured LCD geometry.
- A local 1600×900 OORO sample creative loop plays muted during the screen hold. The original installation video/field photography are unchanged. The loop is sample artwork, not a live campaign.
- Canonical named-mesh contract, with compatibility for earlier local exports: `Body_Paint`, `Canopy_Roof`, `Glass_Windshield`, `Glass_Windows`, `Screen_Passenger_Display`, `Slot_Rear_Panel`, `Slot_Roof_Branding`, `Slot_Side_Left`, `Slot_Side_Right`.
- Paint clearcoat 1.0 / clearcoat roughness 0.12; glass transmission 0.9 / roughness 0.05 / IOR 1.5. A locally served 1K studio HDRI and one-shot softbox lightformers add reflection structure; one-shot contact shadows ground the wheels. Added `@react-three/drei@10.7.9` for these requested scene features. It remains behind the deferred scene boundary.
- Physical surface aspect is derived from UV tangents (or authored `artworkAspect` metadata). GPU letterboxing preserves image/video proportions without copying each video frame through a CPU canvas. Existing artwork scale, rotation and offset controls remain.
- Server-side discovery of genuine `/public/models/auto.glb`, `/public/models/cab.glb` and the four model-derived `/public/studio/posters/{auto,cab}-{day,night}.png` files. There are no speculative asset requests or fake GLB files.
- `node scripts/studio/render-posters.mjs` captures real imported models with the same renderer/materials/lighting, outputs transparent **1600×900** PNGs, and refuses to publish a partial set or silently render fallback geometry. Run it against a local build via `STUDIO_RENDER_URL`, then rebuild Next.js to discover the new files.

- `NoScriptFallback` reveals the existing server-rendered content if the inherited React streaming reveal script cannot run. Its inline `<noscript>` styles target only the homepage/studio roots; shared loading/layout files are untouched. The homepage also collapses the scroll chapter with JavaScript disabled. Both routes have browser checks with JavaScript disabled.
- The night floor stays in the existing dark palette rather than picking up a broad grey reflection. Contact shadows and vehicle HDRI reflections remain; day mode keeps its lit studio floor.

## Vehicle assets and actual previews

Both genuine source GLBs were obtained from the public AllenAI Objaverse dataset. The source listings and the embedded GLB metadata identify the authors and CC-BY-4.0 licences; no authenticated Sketchfab download gate was bypassed, no purchase was made, and no procedural/test fixture was repackaged as a production vehicle. Complete attribution is distributed in `public/models/CREDITS.md`, linked from the studio, and retained inside each GLB.

- `auto.glb`: **Autorickshaw1 by IanWhittaker**, 9,368 triangles including added OORO hardware/slots. This is a curved, textured Indian auto with canopy, glazing, seating, controls, headlamp and three wheels. Its original approximately 7.6k-triangle geometry is substantially less detailed than the requested photorealistic Bajaj RE model. **That art-quality requirement remains incomplete.**
- `cab.glb`: **Suzuki Swift by Casacade Models**, 425,940 triangles including added OORO hardware/slots. Authored curves, interior, wipers, grille, lamps, wheels and glazing remain. Both models use Draco-compressed geometry, embedded materials, exact canonical slot names and metre-scale orientation.
- `scripts/studio/prepare-vehicles.py` provides reproducible Blender 4.5 preparation. A temporary portable Blender was used from the local tool cache; it is not a project runtime dependency.
- Four transparent 1600×900 PNGs are rendered from these exact runtime models and lighting variants. They replace the wireframe before activation and remain visible until actual GLB readiness. The same vehicles appear after activation; the previews do not imply photography or production dimensional certification.
- The auto/cab source quality, source UVs, material/draw-call budgets and hardware mounting still need review against OORO's real installations before calling them final VFX assets. The high-detail cab needs a carefully authored mobile LOD; low-power users retain the deferred/static flow.

The visual render check caught and fixed a single-material binding bug that made Three skip painted surfaces after a material was incorrectly wrapped in an array. The corrected binding preserves glTF primitive material shape.

## HDRI provenance

Imported **Studio Small 03** by **Greg Zaal**, from [Poly Haven](https://polyhaven.com/a/studio_small_03), whose asset page identifies its [CC0 licence](https://polyhaven.com/license).

- Source file: `https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/studio_small_03_1k.hdr`
- Local file: `public/studio/env/studio-small-03-1k.hdr`
- SHA-256: `30933d55e45f0795daf49f3cbefbe0e5ebcb821ee04fb0a2818c02ffc3938817`
- Size: 1,686,299 bytes. This is a photographic studio environment, not a Bengaluru street capture.

No exact LCP/CLS/INP or frame-rate guarantee is inferred from code. SSR semantic HTML and existing metadata remain intact. The extended scroll track is CSS-reserved before hydration, and reduced-motion users receive the short static presentation.

The complete verification receipt and file manifest are in [FIDELITY_VERIFICATION.md](FIDELITY_VERIFICATION.md).
