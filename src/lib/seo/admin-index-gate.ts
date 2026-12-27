import {
  coverage,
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
  const references = new Set(
    [...u.keyLandmarks, ...u.majorCorridors].map(normalize).filter(Boolean),
  );
  if (
    unique &&
    (references.size >= 2 ||
      u.demandEvidence?.trim() ||
      u.inventoryEvidence?.trim())
  )
    return decision(true, "Distinct local planning context");
  if (
    ["DISTRICT", "MUNICIPAL_CORPORATION", "ZONE", "CORRIDOR"].includes(u.level)
  ) {
    const rows = coverage(u);
    const measured = rows.filter(
      (r) => r.level === "WARD" && r.areaSqKm,
    ).length;
    const guides = rows.filter(
      (r) => r.commuterProfile.length >= 100 && r.keyLandmarks.length > 0,
    );
    if (
      measured >= 5 ||
      new Set(guides.map((r) => normalize(r.commuterProfile))).size >= 3
    )
      return decision(true, "Detailed coverage directory");
  }
  return decision(false, "Insufficient distinct planning data");
}
