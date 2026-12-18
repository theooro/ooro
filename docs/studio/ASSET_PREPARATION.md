# Blender → OORO WebGL asset contract

Supply two licensed, production-approved GLB 2.0 exports: an Indian three-wheel auto-rickshaw with a real passenger cabin, and a city sedan/compact cab with headrest mounts. Work from OORO's actual installation measurements and field photography. Do not add manufacturer logos or claim dimensional certification without approval.

## Coordinates and scale

- Metres; +Y up; front faces −Z; vehicle centred on X/Z, wheels at Y=0. Apply transforms before export.
- Auto envelope roughly 1.3m wide × 2m high × 2.8m long; cab approximately 1.8m × 1.6m × 4.3m. These are preview envelopes, not installation specifications. The runtime rejects out-of-range unit mistakes rather than guessing a scale.
- Existing camera presets assume the auto screen centre near `(0, 1.2, -0.1)` and cab passenger screen near `(-0.38, 1.2, -0.09)`, screen normal +Z. Recalibrate camera/pin coordinates to measured production geometry when supplying assets; don’t distort the asset to make it fit an inaccurate preset.

## Separate named meshes

Every placement below must be a mesh with clean UVs. Use a separate surface overlay so replacing its material does not turn an entire canopy or rear shell into an advertisement. The screen mesh is the active LCD face; keep the bezel, mounting bracket, cable and status light separate.

| Purpose | Canonical mesh name (both vehicles) |
| --- | --- |
| Recolourable body | `Body_Paint` |
| Canopy/roof | `Canopy_Roof` |
| Front glazing | `Glass_Windshield` |
| Other glazing | `Glass_Windows` |
| Passenger LCD | `Screen_Passenger_Display` |
| Rear graphic overlay | `Slot_Rear_Panel` |
| Roof graphic overlay | `Slot_Roof_Branding` |
| Side graphic overlays | `Slot_Side_Left`, `Slot_Side_Right` |

Repaintable material slots are also named `Body_Paint`. Older `Paint_Body` / `Mesh_…` imports remain compatible. Keep canvas, rubber, upholstery, chrome, window seals and glazing independent. A missing required placement or UV map produces an error rather than silently treating the source as complete.

## Surface preparation

Unwrap each placement into non-overlapping 0–1 UVs with consistent orientation. Match a physical panel's aspect ratio to the approved creative template; the UI's scale/offset/rotation controls are an art-direction aid, not a substitute for proper UVs. Avoid mirrored lettering between left and right doors. Apply mild physical separation/polygon offset to overlays to avoid z-fighting. Set inward/outward normals correctly; do not rely on double-sided LCDs.

Use metallic/roughness PBR: measured base colour, normal, roughness and baked ambient occlusion. Bake AO into the second UV channel for supported materials. Use tangent-space normal maps and preserve sharp edges where manufactured surfaces meet. Add small, physically plausible bevels; do not bake strong directional lighting into base colour. Thin vehicle glass should use an economical transparent material; avoid multiple overlapping transmission passes on mobile. Interior geometry must exist and be visible from the rear passenger camera, including seats, mounts and cab headrests.

## Export and delivery

1. Remove hidden construction geometry, unused materials and cameras. Reuse wheel/fastener geometry and materials. Prefer instancing/reuse for genuinely repeated parts; do not add instancing merely to inflate a checklist.
2. Keep a source Blender file and a high-quality master. Create a mobile LOD targeting 50–100k triangles and a small material/draw-call budget. Measure actual frame times on target devices.
3. Embed all textures in the GLB. Prefer ≤2k textures and a compressed file around 2–5MB per vehicle; the local importer caps files at 25MB. No remote texture URLs are permitted by the loader.
4. Enable Draco mesh compression in Blender's glTF exporter. Preserve names, normals, UVs and PBR materials. The repo supplies a local Draco WASM decoder; no third-party decoder CDN is required.
5. Import into `/studio`, check every camera view and placement, body paint, transparent image edges, MP4 playback, exports and mobile scrolling. Photograph/compare actual display position before approving realism.
6. Supply asset provenance/licence and a measured dimensions/mesh-name manifest. Include licensed daylight and night HDR environments separately if desired; the renderer uses a local 1K CC0 studio HDRI, one-shot white softboxes and contact shadows, not a captured street environment.

Production default asset selection and HDR environment art direction should be reviewed with the approved files before replacing the labeled built-in geometry. Do not point a production loader at unverified external model URLs.
