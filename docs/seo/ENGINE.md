# OORO public search engine

## Architecture and publication

Next.js App Router renders the public guides on the server using the existing `PublicPage`, navbar and footer. The approved homepage and its media are unchanged. The backend uses Prisma and there is also a Mongo-backed public-order model; neither is treated as an unrestricted public inventory feed. Public geography is intentionally an editorial registry rather than a database of live vehicle positions.

The source of truth is `src/data/seo/locations-registry.ts`. Add a city record and locality seeds using the typed tuple format. Each seed supplies its own commuter context, destination references, planning advice, related localities and relevant use cases. Nearby links are editorial comparisons, not actual fleet corridors. `next.config.ts` imports the registry-derived alias manifest so redirects happen before HTML streaming. Canonical dynamic routes reject unknown parameters. City aliases and alternate route patterns redirect permanently to the canonical `/advertising/{city}` and `/ads-in/{city}/{locality}` URLs. Unknown slugs return 404.

Bengaluru's `ACTIVE_PILOT` identifies the launch focus documented by the existing field journal. It does not confirm available screens at any locality. `inventoryEvidence` references installation documentation; it is not a stock count. Every campaign requires inventory review. Chennai, Hyderabad and Mumbai are enriched `ACTIVE_WAITLIST` editorial guides and are explicitly labelled as expansion interest with no confirmed inventory or dates. Pune and Delhi NCR remain `EXPANSION_WAITLIST` and noindex.

`locationQuality` checks editorial completeness and related-link integrity. Rich waitlist guides may be indexed under the requested editorial policy; indexing is not a declaration of operating coverage. Empty or incomplete records remain noindex and are excluded from sitemaps. These automated checks supplement editorial review: do not publish generic duplicate text merely to pass a length threshold. Keep government/transit sources as geographic references only, without implying affiliation, media rights, traffic estimates or OORO routes.

When editing content, update the appropriate stable content-review date in `src/lib/seo/sitemaps.ts`; never use request-time timestamps. Build and review the generated page before publication. Sitemap partitions include only canonical, index-eligible pages. Existing editorial guides retain their URLs.

## Estimator and brief

The calculator applies the already-published methodology benchmark of 12 rides × 2 estimated passengers per vehicle-day. Its result is hypothetical passenger opportunities including repeat passengers. It does not infer unique reach, impressions, CPM, ROI, prices or screen availability from a budget. Inputs are bounded. INR 500 is the existing planner input minimum, not an advertising rate.

The campaign brief preserves validated city/locality preferences. Bengaluru enquiries can continue to the existing `/advertise` planner with initial area and budget; speculative screen counts are not submitted as inventory assignments. Expansion enquiries open a prepared mailto for the existing operations contact. No enquiry is sent automatically.

## Entities and metadata

Organization, Brand and three Person entities share stable `@id` references. Founder ProfilePages link to those same Person entities. Only the two LinkedIn URLs already in `/about` are used. No founding date, street address, unverified social identity, customer rating, product price or locality coordinates are invented. City/locality FAQ markup describes the visible answers. Rich-result eligibility is controlled by search engines; FAQ markup does not promise FAQ search features. Waitlist pages do not advertise a locally available Service in JSON-LD.

Titles and descriptions have conservative width estimates (580px / 920px). Actual SERP fonts, device widths and title rewrites vary; these are editorial guards, not guarantees of search rendering. All new routes have self-referencing canonical URLs on `theooro.com`. `llms.txt` is generated from the same registries, not an authority or ranking signal guarantee.

## Indexing webhook

Configure on the production deployment only:

- `SEO_PUBLISH_SECRET`: a random bearer secret of at least 32 characters, kept server-side.
- `INDEXNOW_KEY`: an 8–128 character alphanumeric/hyphen IndexNow ownership key.
- `SEO_INDEXNOW_ENABLED=true`: explicit enablement of outbound notifications. Default is disabled.

`GET /indexnow-key.txt` serves the configured key only when enabled. IndexNow receives this URL as `keyLocation`. It is a public ownership verification token, not the private publishing secret. Confirm this URL is reachable on the canonical domain before enabling notifications.

After the updated content or registry has actually been deployed, the publishing/deployment system calls `POST https://theooro.com/api/seo/publish` with `Authorization: Bearer <SEO_PUBLISH_SECRET>` and `Content-Type: application/json`. Supported bodies are:

```json
{"kind":"location","city":"bengaluru","locality":"madiwala"}
```

```json
{"kind":"journal"}
```

A city-only event omits `locality`. The webhook cannot change availability flags, launch a city or publish arbitrary URLs. It validates the deployed registry and quality gate, revalidates relevant pages and sitemap caches, then notifies IndexNow using canonical allowlisted URLs. It bounds input size and request duration. A 202 from IndexNow is reported as pending key verification, not confirmed indexing. On downstream failure it returns 502 so the publisher can retry with bounded backoff. Repeating an event is safe; no campaign or inventory state is mutated. The endpoint does not maintain a durable job queue; the invoking publishing system owns retries. Apply normal deployment rate limits to this authenticated endpoint.

There is currently no public city/journal CMS publishing transaction to attach to. The webhook is the integration contract for deployment or a future publisher, not a background database watcher. A database update alone cannot silently publish SEO coverage. No live notifications were sent during implementation.

Google's Indexing API is restricted to JobPosting or BroadcastEvent embedded in VideoObject. Advertising/locality/founder/journal pages are ineligible and are deliberately not submitted. Google discovery uses the XML sitemap exposed in robots.txt and normal internal links. Add/verify the sitemap in the site's Search Console property through the owner's account. This implementation cannot guarantee crawling, indexing, rich results, citations or rankings.

References: [Google Indexing API eligibility](https://developers.google.com/search/apis/indexing-api/v3/using-api), [IndexNow protocol](https://www.indexnow.org/documentation).

## Verification

`tests/e2e/seo-engine.spec.ts` covers registry integrity, indexation gates, metadata budgets, entity links, XML discovery, canonical redirects, webhook input/authentication, mocked outbound notifications, estimator handoff and responsive browsing. Run it against a fresh production build, alongside the existing homepage checks. The outbound protocol tests use a mock transport and never contact search engines.
