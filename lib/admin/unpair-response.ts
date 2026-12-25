export function unpairOutcome(data: unknown): { pairingStatus: "REMOVAL_PENDING" | "UNPAIRED"; message: string } {
  if (!data || typeof data !== "object" || !("pendingDeviceCleanup" in data) || typeof data.pendingDeviceCleanup !== "boolean") {
    throw new Error("Unpair outcome could not be confirmed. Refresh the screen before retrying.");
  }
  return data.pendingDeviceCleanup
    ? { pairingStatus: "REMOVAL_PENDING", message: "Removed from campaign delivery. Device cleanup is pending; the player retains its local credential until it acknowledges unpair." }
    : { pairingStatus: "UNPAIRED", message: "Unpaired and removed from campaign delivery. No device cleanup is pending." };
}
