import {
  units,
  type AdminUnit,
} from "../../data/seo/admin-hierarchy";
import { getCity, getLocality } from "../../data/seo/locations-registry";
import { locationQuality, type QualityDecision } from "./quality-gate";
const normalize = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const owners = new Map<string, Set<string>>();
for (const u of units.values()) {
  const key = normalize(u.commuterProfile);
  if (!owners.has(key)) owners.set(key, new Set());
  owners.get(key)!.add(u.slug);
}
export function adminIndexGate(u: AdminUnit): QualityDecision {
  const decision = (index: boolean, reason: string): QualityDecision => ({
    index,
    follow: true,
    reason,
  });
  // Imported villages and towns stay out of search until a review enriches them.
  if (u.level === "VILLAGE") return decision(false, "Unreviewed village record");
  const city = u.metro && getCity(u.metro);
  const key = normalize(u.commuterProfile);
  const unique =
    key.length >= 70 &&
    owners.get(key)?.size === 1 &&
    owners.get(key)?.has(u.slug);
  if (city && u.path.startsWith("/ads-in/")) {
    const l = getLocality(city.slug, u.slug);
    return unique && l
      ? locationQuality(city, l)
      : decision(false, "Incomplete locality");
  }
  if (city && city.slug === u.slug)
    return unique ? locationQuality(city) : decision(false, "Incomplete city");
  if (u.level === "COUNTRY")
    return decision(u.children.length === 36, "National directory");
  // A directory entry with one planning sentence and a list of names has no
  // independent value. It returns to search when a review adds local evidence.
  if (unique && (u.demandEvidence?.trim() || u.inventoryEvidence?.trim()))
    return decision(true, "Reviewed local evidence");
  return decision(false, "Directory only; no local evidence yet");
}
