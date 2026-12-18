export type VehicleKind = "auto" | "cab";
export type Placement = "screen" | "rear" | "roof" | "side";
export type View = Placement | "overview";
export type Lighting = "day" | "night";
export type Finish = "satin" | "metallic" | "matte";
export interface Artwork {
  url: string;
  name: string;
  kind: "image" | "video";
}
export interface Mapping { scale: number; x: number; y: number; rotation: number }
export interface PlacementConfig { artwork: Artwork | null; mapping: Mapping; enabled: boolean }
export type Placements = Record<Placement, PlacementConfig>;
export const placementLabels: Record<Placement, string> = {
  screen: "Passenger screen", rear: "Rear panel", roof: "Roof branding", side: "Side panels",
};
export const placements = Object.keys(placementLabels) as Placement[];
export const paints = [
  { name: "Bengaluru green", color: "#186346" },
  { name: "Fleet white", color: "#eeeae0" },
  { name: "Matte black", color: "#18191c" },
  { name: "Taxi yellow", color: "#e2b928" },
] as const;
export function initialPlacements(): Placements {
  return Object.fromEntries(placements.map(key => [key, {
    artwork: null, mapping: { scale: 1, x: 0, y: 0, rotation: 0 }, enabled: key === "screen",
  }])) as Placements;
}
export function configurationBrief(vehicle: VehicleKind, color: string, finish: Finish, zones: Placements, lighting: Lighting): string {
  return [
    `Vehicle: ${vehicle === "auto" ? "Auto-rickshaw" : "City cab"} configuration concept`,
    `Paint: ${color}; finish: ${finish}; lighting: ${lighting}`,
    ...placements.filter(key => zones[key].enabled).map(key => {
      const zone = zones[key];
      return `${placementLabels[key]}: ${zone.artwork?.name ?? "Sample creative"}; scale ${zone.mapping.scale.toFixed(2)}, offset ${zone.mapping.x.toFixed(2)}/${zone.mapping.y.toFixed(2)}, rotation ${zone.mapping.rotation}°`;
    }),
    "Concept only. Vehicle, screen, wrap permissions, dimensions and availability require OORO confirmation. No inventory is reserved.",
  ].join("\n");
}
export function inquiryUrl(vehicle: VehicleKind, zones: Placements, color: string, finish: Finish, lighting: Lighting): string {
  const query = new URLSearchParams({ city: "bengaluru", vehicle, placements: placements.filter(key => zones[key].enabled).join(","), paint: color, finish, lighting });
  return `/tools/campaign-brief-builder?${query}`;
}
