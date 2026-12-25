export type FleetVehicle = {
  id: string;
  registrationNumber: string;
  type: string;
  city: string | null;
  status: string;
};
export type FleetScreen = {
  id: string;
  name: string;
  state: string;
  vehicle: { id: string; registrationNumber: string; type: string };
  connectivity: string;
  lastSeenAt: string | null;
  connectionMessage: string | null;
  gps: {
    state: string;
    fixTime: string | null;
    accuracyMeters: number | null;
    message: string | null;
  };
};
export type FleetRequestRow = {
  id: string;
  requestType: string;
  status: string;
  details: { description?: string; vehicleId?: string; displayId?: string };
  reviewNotes: string | null;
  scheduledFor: string | null;
  completedAt?: string | null;
  createdAt: string;
  history: Array<{
    fromStatus: string | null;
    toStatus: string;
    note: string | null;
    actorType: string;
    createdAt: string;
  }>;
};
export type FleetData = {
  fleet: { id: string; name: string };
  counts: { vehicles: number; drivers: number; screens: number };
  vehicles: FleetVehicle[];
  screens: FleetScreen[];
  locationPolicy: { coordinatesAvailable: false; message: string };
};
export const requestTypes = {
  SCREEN_REPAIR: "Screen repair",
  VEHICLE_ISSUE: "Vehicle issue",
  GENERAL_REQUEST: "General operational request",
  VEHICLE_ONBOARDING: "Add a vehicle",
  SCREEN_INSTALLATION: "Install a screen",
  DEVICE_ISSUE: "Report a screen issue",
  DRIVER_ONBOARDING: "Driver onboarding",
} as const;
export type FleetRequestType = keyof typeof requestTypes;
export const openRequest = (status: string) =>
  ["SUBMITTED", "UNDER_REVIEW", "APPROVED", "SCHEDULED"].includes(status);
export const screenLabel = (state: string) =>
  ({
    ONLINE: "Online",
    STALE: "Report delayed",
    OFFLINE: "Offline",
    NEVER_CONNECTED: "Not reported",
  })[state] ?? "Not reported";
export const screenTone = (
  state: string,
): "good" | "warning" | "bad" | "neutral" =>
  state === "ONLINE"
    ? "good"
    : state === "OFFLINE"
      ? "bad"
      : state === "STALE"
        ? "warning"
        : "neutral";
export function vehicleScreen(screens: FleetScreen[]) {
  return (
    screens.find((screen) => screen.connectivity === "OFFLINE") ??
    screens.find((screen) => screen.connectivity === "STALE") ??
    screens[0]
  );
}
