# Mobile and placement follow-up

The CC-BY auto and Swift sources were regenerated using `scripts/studio/prepare-vehicles.py`. The cab display is centred at Blender `(-.38, -.54, 1.20)` with a slim mount toward the seat; the rear-seat camera looks at glTF `(-.38, 1.20, .56)` from `(-.38, 1.28, 1.18)`. The screen view was visually inspected at desktop size with reduced motion; the bezel and sample creative were unobstructed. The mount is a visual concept, not a measured installation. The Swift seat surface was probed along the rear-to-front axis; real-world headrest dimensions still need validation.

The auto uses dedicated rear and left/right framed rectangular ad faces with separate 0–1 UVs rather than projected patches across gaps. High-contrast grid captures show continuous side and rear artwork; the rear face is close to existing canopy and plate geometry and still needs an automotive artist's alignment review. Both roof units use a downward ray against the roof for vertical placement. A single contact sample cannot certify that all corners or mounting feet fit a curved roof. The available auto source is a low-detail licensed concept, not a Bajaj RE product model; a detailed commercially licensed and measured asset remains needed for photorealism.

Below 768px the sticky viewport is 46svh (300–440px), with the vehicle and camera controls together. The configuration content stays in normal document flow; sliders have 44px minimum targets. A combined sticky Save PNG / Continue bar uses the existing snapshot and campaign-handoff handlers, including the selected lighting, paint and placements. Touch remains `pan-y`; existing mobile DPR is capped at 1.25. No shared styles, URL, SEO metadata or structured data were changed.

## Real-device profiling checklist

No physical mobile device was available for this pass. Desktop software-renderer timing is not a mobile FPS or thermal result. Before production acceptance:

1. On representative low/mid-range Android and iPhone devices, record model, OS, browser version, viewport, DPR, battery level, ambient conditions and power-saving mode. Use a fresh load and normal network conditions.
2. Use Chrome DevTools remote Performance recording or Safari Web Inspector Timeline to record cold load through the static poster, on-demand model activation, ten camera changes, scroll through the controls, a 60-second creative video and PNG export. Record frame-time distribution, dropped frames, long tasks and memory before load, after activation, after 5 minutes, and after unloading 3D.
3. Repeat with reduced motion, data saver, background/foreground, screen lock/unlock, slow network and low battery. Check touch scrolling, keyboard/screen-reader navigation, readable creative and browser console/context-loss behavior.
4. Run a 15-minute interaction/video loop; record surface temperature or device thermal warning, throttling, battery loss, frame-time trend and recovery after stopping. Do not extrapolate FPS from desktop software rendering.
5. Capture field Web Vitals on the deployed build for LCP, CLS and INP using real-user data and compare to the current baseline; confirm poster and initial HTML render before the WebGL bundle loads. Retain traces and screenshots with the device details.
