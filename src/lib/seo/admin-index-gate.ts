import {
  admin,
  type AdminUnit,
  type Branch,
} from "../../data/seo/admin-hierarchy";
import type { QualityDecision } from "./quality-gate";
const result = (index: boolean, reason: string): QualityDecision => ({
  index,
  follow: true,
  reason,
});
const clean = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
// Compare content independently of the name, numbers and repeated locality substitutions.
function fingerprint(u: AdminUnit) {
  let text = clean(u.commuterProfile);
  for (const term of [
    u.name,
    ...u.keyLandmarks,
    ...u.aliases,
    ...u.majorCorridors,
  ].sort((a, b) => b.length - a.length))
    if (term) text = text.replaceAll(clean(term), "@");
  return text.replace(/\d+/g, "#");
}
export function decisions(tree: typeof admin) {
  const frequency = new Map<string, number>();
  const fingerprints = new Map<string, string>();
  for (const u of tree.nodes) {
    const fp = fingerprint(u);
    fingerprints.set(u.slug, fp);
    frequency.set(fp, (frequency.get(fp) ?? 0) + 1);
  }
  const verdicts = new Map<string, QualityDecision>();
  function visit(u: Branch): QualityDecision {
    const children = u.children.map(visit);
    const unique = frequency.get(fingerprints.get(u.slug)!) === 1;
    const editorial =
      unique &&
      u.commuterProfile.trim().length >= 100 &&
      new Set(clean(u.commuterProfile).split(" ")).size >= 14 &&
      u.majorCorridors.some((x) => x.trim().length > 5) &&
      new Set(u.keyLandmarks.map(clean).filter(Boolean)).size >= 2;
    const measured =
      unique &&
      u.commuterProfile.length >= 90 &&
      Boolean(u.inventoryEvidence || u.demandEvidence) &&
      u.keyLandmarks.length > 0 &&
      u.majorCorridors.length > 0;
    const aggregate =
      ["DISTRICT", "MUNICIPAL_CORPORATION", "ZONE", "STATE"].includes(
        u.level,
      ) && children.filter((c) => c.index).length >= 2;
    const decision =
      u.level === "COUNTRY" || u.level === "STATE"
        ? result(true, "National planning directory")
        : editorial || measured
          ? result(true, "Distinct local planning evidence")
          : aggregate
            ? result(true, "Multiple independently eligible child guides")
            : result(false, "Directory entry only");
    verdicts.set(u.slug, decision);
    return decision;
  }
  visit(tree.bySlug.get("india")!);
  return verdicts;
}
const verdicts = decisions(admin);
export const adminIndexGate = (unit: AdminUnit) =>
  verdicts.get(unit.slug) ?? result(false, "Unregistered unit");
export const publishedUnits = admin.nodes.filter(
  (u) => adminIndexGate(u).index,
);
export function townShards(units: readonly AdminUnit[], size = 25000) {
  if (!Number.isInteger(size) || size < 1 || size > 25000)
    throw Error("Invalid shard size");
  const paths = units
    .filter((u) => u.level === "TOWN_CENSUS" || u.level === "TOWN_STATUTORY")
    .map((u) => u.path)
    .sort();
  return Array.from(
    { length: Math.max(1, Math.ceil(paths.length / size)) },
    (_, i) => paths.slice(i * size, (i + 1) * size),
  );
}
