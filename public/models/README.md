# Production vehicle inputs

`auto.glb` and `cab.glb` are modified, Draco-compressed CC-BY-4.0 source models. See [CREDITS.md](CREDITS.md) for mandatory attribution and source links. The Swift retains detailed authored body/interior geometry. The auto is a lower-detail textured model, not a photorealistic Bajaj RE scan; final automotive art direction remains outstanding.

Both files must use metres, +Y up, front −Z, wheels on Y=0, and the following mesh names:

`Body_Paint`, `Canopy_Roof`, `Glass_Windshield`, `Glass_Windows`, `Screen_Passenger_Display`, `Slot_Rear_Panel`, `Slot_Roof_Branding`, `Slot_Side_Left`, `Slot_Side_Right`.

The loader supports embedded textures and Draco compression. It rejects missing meshes, missing placement UVs, external texture references, unit mistakes and excessive triangle counts. Older local mesh names remain supported for existing uploads. See `docs/studio/ASSET_PREPARATION.md` for preparation requirements and `docs/studio/FIDELITY_FIXES.md` for the current asset-acquisition status.

To regenerate the model-derived previews, run the local site and `node scripts/studio/render-posters.mjs`. This renders four genuine model-derived transparent 1600×900 PNGs under `public/studio/posters`. The renderer refuses to substitute fallback geometry. Rebuild Next.js afterwards; the existing server wrapper discovers both GLBs and the matching vehicle/lighting posters without speculative 404 requests.

Record the source URLs, creator credits, commercial-use licences and any modifications alongside the actual files before distribution.

Reproduce the vehicle preparation with Blender 4.5: `blender -b --threads 2 --python scripts/studio/prepare-vehicles.py -- auto input.glb public/models/auto.glb` (or `cab`). Use the original credited sources, not an already modified output.
