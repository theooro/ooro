import { getLocalities, type City, type Locality } from "@/src/data/seo/locations-registry";
export interface QualityDecision { index: boolean; follow: true; reason: string }
/** Editorial readiness is independent of operational availability. Waitlist pages never assert inventory. */
export function locationQuality(city: City, locality?: Locality): QualityDecision {
  const areas = getLocalities(city.slug);
  const rich = (area: Locality) => area.commuterProfile.length >= 140 && area.planningAdvice.length >= 100 && area.keyLandmarks.length >= 2 && area.recommendedUseCases.length >= 2 && area.nearbyLocalitySlugs.every(slug => areas.some(candidate => candidate.slug === slug));
  const ready = city.context.length >= 160 && city.planningAdvice.length >= 140 && (locality ? locality.citySlug === city.slug && rich(locality) : areas.length >= 3 && areas.every(rich));
  if (!ready) return { index: false, follow: true, reason: "Insufficient distinct editorial planning content." };
  if (city.status === "EXPANSION_WAITLIST") return { index: false, follow: true, reason: "Expansion research is not ready for search publication." };
  if (city.status === "ACTIVE_PILOT" && !city.inventoryEvidence) return { index: false, follow: true, reason: "Pilot requires a public field-evidence reference." };
  return { index: true, follow: true, reason: city.status === "ACTIVE_PILOT" ? "Launch-market planning guide with field documentation; availability checked per request." : "Enriched expansion planning guide; explicitly waitlisted without confirmed inventory." };
}
