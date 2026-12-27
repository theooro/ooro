import { getLocalities, type City, type Locality } from "@/src/data/seo/locations-registry";
import { localityGuide } from "@/src/data/seo/locality-guides";
import { cityHubs } from "@/src/data/seo/city-hubs";
export interface QualityDecision { index: boolean; follow: true; reason: string }
/** Editorial readiness is independent of operational availability. Waitlist pages never assert inventory. */
export function locationQuality(city: City, locality?: Locality): QualityDecision {
  const areas = getLocalities(city.slug);
  const rich = (area: Locality) => area.commuterProfile.length >= 140 && area.planningAdvice.length >= 100 && area.keyLandmarks.length >= 2 && area.recommendedUseCases.length >= 2 && area.nearbyLocalitySlugs.every(slug => areas.some(candidate => candidate.slug === slug));
  const ready = city.context.length >= 160 && city.planningAdvice.length >= 140 && (locality ? locality.citySlug === city.slug && rich(locality) : areas.length >= 3 && areas.every(rich));
  if (!ready) return { index: false, follow: true, reason: "Insufficient distinct editorial planning content." };
  if (city.status === "EXPANSION_WAITLIST") return { index: false, follow: true, reason: "Expansion research is not ready for search publication." };
  // No operations there, so a waitlist page has to earn its place with its own writing.
  if (city.status !== "ACTIVE_PILOT" && !(locality ? localityGuide(city.slug, locality.slug) : cityHubs[city.slug])) return { index: false, follow: true, reason: "Waitlist page awaiting local content." };
  if (city.status === "ACTIVE_PILOT" && !city.inventoryEvidence) return { index: false, follow: true, reason: "Pilot requires a public field-evidence reference." };
  return { index: true, follow: true, reason: city.status === "ACTIVE_PILOT" ? "Launch-market planning guide with field documentation; availability checked per request." : "Enriched expansion planning guide; explicitly waitlisted without confirmed inventory." };
}

export interface DensityProfile {
  profile: string;
  references: readonly string[];
  pricingContext: boolean;
  statusLabelled: boolean;
  /** Share of rendered main-content shingles not repeated on other indexable pages (0-1). */
  uniqueShare: number;
}
export const MIN_UNIQUE_SHARE = 0.45;
/** Publication requirements for any newly added geography. All must hold. */
export function densityGate(p: DensityProfile): QualityDecision {
  const missing = [
    p.profile.trim().length < 140 && "local transit profile",
    p.references.filter(Boolean).length < 2 && "two corridors or landmarks",
    !p.pricingContext && "local pricing context",
    !p.statusLabelled && "availability status",
    !(p.uniqueShare >= MIN_UNIQUE_SHARE) && "45% unique content",
  ].filter(Boolean);
  return { index: missing.length === 0, follow: true, reason: missing.length ? "Missing: " + missing.join(", ") : "Passed density gate" };
}
