import type { Placement, VehicleKind } from "./studio-config";

/** Canonical artist contract first; older local exports remain supported. */
export const slotNames: Record<VehicleKind, Record<Placement, string[]>> = {
  auto: { screen: ["Mesh_Screen_Display", "Screen_Passenger_Display", "Mesh_Screen_Interior"], rear: ["Mesh_Rear_Panel", "Slot_Rear_Panel", "Mesh_Auto_Back"], roof: ["Mesh_Roof_Topper", "Slot_Roof_Branding", "Mesh_Auto_Roof"], side: ["Mesh_Side_Panels", "Slot_Side_Left", "Slot_Side_Right", "Mesh_Auto_Side_L", "Mesh_Auto_Side_R"] },
  cab: { screen: ["Screen_Passenger_Display", "Mesh_Screen_Interior", "Mesh_Screen_Interior_R"], rear: ["Slot_Rear_Panel", "Mesh_Cab_Trunk"], roof: ["Slot_Roof_Branding", "Mesh_Cab_Roof_Topper"], side: ["Slot_Side_Left", "Slot_Side_Right", "Mesh_Cab_Door_L", "Mesh_Cab_Door_R"] },
};
export const canonicalSlots = ["Screen_Passenger_Display", "Slot_Rear_Panel", "Slot_Roof_Branding", "Slot_Side_Left", "Slot_Side_Right"] as const;
export interface VehicleAssets {
  models: Record<VehicleKind, string | null>;
  posters: Record<VehicleKind, { day: string | null; night: string | null }>;
}
export const emptyVehicleAssets: VehicleAssets = {
  models: { auto: null, cab: null }, posters: { auto: { day: null, night: null }, cab: { day: null, night: null } },
};
