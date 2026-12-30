import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { siteUrl } from "@/lib/site";
import { getCity, getLocality } from "@/src/data/seo/locations-registry";
import { marketFor, stateFor } from "../../data/seo/india-geo-registry";
import { locationQuality } from "./quality-gate";
import { indexablePaths } from "./sitemaps";
export const publicationSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("location"),
      city: z.string().regex(/^[a-z0-9-]+$/),
      locality: z
        .string()
        .regex(/^[a-z0-9-]+$/)
        .optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("activation"),
      state: z.string(),
      city: z.string().optional(),
      from: z.enum(["WAITLIST", "ONBOARDING"]),
      to: z.literal("ACTIVE_FLEET"),
    })
    .strict(),
  z.object({ kind: z.literal("journal") }).strict(),
]);
export type PublicationEvent = z.infer<typeof publicationSchema>;
export function authorizedPublication(
  header: string | null,
  secret: string | undefined,
): boolean {
  if (
    !secret ||
    secret.length < 32 ||
    !header?.startsWith("Bearer ") ||
    header.length > 512
  )
    return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(header.slice(7)), digest(secret));
}
export function publicationPaths(event: PublicationEvent): string[] {
  if (event.kind === "journal") return ["/field-journal"];
  if (event.kind === "activation") {
    const state = stateFor(event.state);
    if (state?.status !== "ACTIVE_FLEET") throw new Error("Unverified state");
    const active = state.markets.filter(
      (m) =>
        m.status === "ACTIVE_FLEET" && (!event.city || m.slug === event.city),
    );
    if (!active.length) throw new Error("Unverified city");
    return [
      state.path,
      "/commute-ads/" + state.stateSlug,
      "/coverage",
      "/commute-ads",
      ...active.flatMap((m) => [
        m.path,
        ...m.areas.map((a) => m.path + "/" + a.slug),
      ]),
    ];
  }
  const city = getCity(event.city);
  if (!city) throw new Error("Unknown city");
  const area = event.locality
    ? getLocality(city.slug, event.locality)
    : undefined;
  if (event.locality && !area) throw new Error("Unknown locality");
  if (!locationQuality(city, area).index)
    throw new Error("Publication is not indexable");
  const path = marketFor(city.slug)!.path;
  return area ? [path, path + "/" + area.slug] : [path];
}
export function indexNowKey(): string | undefined {
  const key = process.env.INDEXNOW_KEY;
  return key && /^[a-zA-Z0-9-]{8,128}$/.test(key) ? key : undefined;
}
export interface IndexingResult {
  indexNow: "disabled" | "accepted" | "key-verification-pending";
  google: "sitemap-discovery-only";
}
/** Google Indexing API excludes ordinary advertising and journal pages. Do not submit them. */
export async function notifyPublication(
  paths: readonly string[],
  fetcher: typeof fetch = fetch,
): Promise<IndexingResult> {
  const allowed = indexablePaths();
  if (
    !paths.length ||
    paths.length > 100 ||
    paths.some((path) => !allowed.has(path))
  )
    throw new Error("Only published canonical SEO paths may be submitted");
  if (process.env.SEO_INDEXNOW_ENABLED !== "true")
    return { indexNow: "disabled", google: "sitemap-discovery-only" };
  const key = indexNowKey();
  if (!key) throw new Error("IndexNow key is missing or invalid");
  const response = await fetcher("https://api.indexnow.org/indexnow", {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({
      host: new URL(siteUrl).host,
      key,
      keyLocation: `${siteUrl}/indexnow-key.txt`,
      urlList: [...new Set(paths)].map((path) => `${siteUrl}${path}`),
    }),
    signal: AbortSignal.timeout(8000),
    redirect: "error",
  });
  if (response.status !== 200 && response.status !== 202)
    throw new Error(`IndexNow rejected notification (${response.status})`);
  return {
    indexNow: response.status === 202 ? "key-verification-pending" : "accepted",
    google: "sitemap-discovery-only",
  };
}
