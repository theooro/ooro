# OORO public homepage

Only `app/page.tsx` imports the landing experience. Shared navigation/footer sources, other routes, APIs, dependency manifests and existing public brand/media files are unchanged.

## Brand and hardware

Colors are sampled from the untouched `public/ooro-mark.svg`: `#b5d42d` and `#161a0b`, with carbon `#08090c`. The original logo is rendered without recoloring or changing its proportions.

`media/passenger-display.webp` is an unaltered frame at 8 seconds from the existing `public/field/ooro-installation-01.mp4`, encoded as WebP. It shows OORO's passenger-facing display secured inside an auto-rickshaw. The hero and simulator use this view instead of a desktop screen or stand. The simulator overlays explicitly simulated content on that installed display; it does not represent a live feed. Both existing field photographs and the original on-demand video remain in use. No uploaded/rejected photographs have been added.

The older `scene.tsx` and vendored Lenis source are retained to preserve prior work, but the homepage no longer imports them. Three.js, GSAP and Lenis are not loaded by the homepage. The shared font fallback remains unchanged. Only the homepage display and telemetry faces use existing local font files with their OFL licenses; body copy uses the shared system stack.

## Scroll diagnosis and correction

Before: a 700px wheel movement moved document scroll from 3343px to 4043px while the journey stayed near 88px from the viewport top. GSAP pinning consumed vertical travel to animate horizontal content. Lenis also intercepted wheel input, and the map's `touch-action: none` blocked ordinary vertical gestures. Menu-link focus restoration could return attention to the fixed header after navigating to an anchor.

After: native vertical scrolling, no pin spacers or document scroll locks, and a native horizontal journey with visible step controls. The map does not intercept wheel or touch input; touch panning/zoom uses explicit buttons. Mouse dragging is optional. Mobile navigation is a nonmodal disclosure with Escape, outside-click and focus-leave dismissal. It does not cycle focus or lock the page. Link navigation keeps the selected anchor location instead of refocusing the header. The optional marquee pauses offscreen via IntersectionObserver; reduced motion disables it.

## Map, navigation and search

The four neighborhood examples (Indiranagar, Koramangala, Marathahalli, BTM Layout) come from existing `/bengaluru` copy. The map is schematic and continuously labeled illustrative/demo data. No live vehicle, inventory, impression or geographic routing claims are made.

The navbar preserves the existing destinations. The homepage renders the existing shared Footer directly: all four information groups, link labels, destinations, company copy and location are unchanged. Footer source is not edited. The operations email is the existing contact published on `/contact`. The estimator calculates screen-days and opens an enquiry containing the selected preferences; it does not invent pricing or reach.

Homepage metadata uses one absolute title to avoid repeating the root title template, the existing description, canonical production URL, social preview and inherited index/follow directives. Homepage WebPage/Service structured data references the Organization and WebSite already emitted by the root layout. No address, ratings, offers or fleet numbers are invented. Existing site-wide robots rules are reviewed and left unchanged.

## Verification

```sh
pnpm exec tsc --noEmit
pnpm exec eslint app/page.tsx components/marketing/landing --no-warn-ignored
pnpm build
PLAYWRIGHT_BASE_URL=http://127.0.0.1:3138 pnpm exec playwright test tests/e2e/homepage.spec.ts tests/e2e/homepage-restoration.spec.ts
```

The focused suite covers 320–1440px reflow, hardware, restored destinations and their responses, menu focus, simulator controls, map disclosure/labels, wheel and actual emulated touch scrolling, reduced motion, original video, SEO and automated WCAG A/AA checks. These are browser/automated checks, not a screen-reader or physical-device certification.

The public `tests/e2e/homepage.spec.ts` imports the dedicated landing suite. `homepage-restoration.spec.ts` additionally checks that the shared footer information and font fallback are retained. The prior calm implementation and previous local work remain on disk and are not reset or deleted.

## Scoped font exception

The Impeccable detector still reported `overused-font=Arial` in `app/globals.css`. Per the explicit user instruction, `.impeccable/config.json` adds a value-specific exception for `arial` restricted to that file. Existing email-font exceptions remain intact. No font declarations in `app/globals.css` are changed; no rule-wide or file-wide suppression is added. The unrelated existing global grid advisory is not changed.
