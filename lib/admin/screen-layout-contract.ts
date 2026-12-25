// Explains what a selected screen can actually be sent. Mirrors the delivery rules in
// apps/api/src/domain/campaign-eligibility.ts; the server stays authoritative.
export type ScreenCapability = {
  appVersion: string | null;
  lastHeartbeatAt: string | null;
  supportsSponsoredSlot: boolean;
  savedContractVersion: number | null;
  studio: { name: string; revision: number; mode: string; state: string } | null;
};
export type LayoutIssue = { code: string; message: string };

const HEARTBEAT_ONLINE_MS = 90_000;

function atLeast034(version: string | null) {
  const [major = 0, minor = 0, patch = 0] = version?.match(/^(\d+)\.(\d+)\.(\d+)/)?.slice(1).map(Number) ?? [];
  return major > 0 || minor > 3 || (minor === 3 && patch >= 4);
}

export function screenLayoutContract(screen: ScreenCapability, now = Date.now()) {
  const issues: LayoutIssue[] = [];
  const add = (code: string, message: string) => issues.push({ code, message });
  const player = screen.appVersion ? `Player ${screen.appVersion}` : "The player";
  if (!screen.lastHeartbeatAt) add("NO_HEARTBEAT", "This screen has never sent an authenticated heartbeat, so its player capabilities are unknown. Pair it and keep the player online.");
  else {
    if (now - Date.parse(screen.lastHeartbeatAt) > HEARTBEAT_ONLINE_MS) add("STALE_HEARTBEAT", "The player is not reporting right now. Capabilities shown here come from its last heartbeat.");
    if (!screen.supportsSponsoredSlot) add("SPONSORED_SLOT_NOT_REPORTED", `${player} has not reported sponsored-slot support. This needs an up-to-date player on a 1280x720 or larger display.`);
  }
  const studioOverrides = screen.studio?.state === "ACTIVE";
  if (screen.studio && studioOverrides) add("STUDIO_OVERRIDE", `Layout Studio revision “${screen.studio.name}” v${screen.studio.revision} is active and takes priority over the zone settings.`);
  else if (screen.studio) add("STUDIO_PENDING", `Layout Studio revision “${screen.studio.name}” v${screen.studio.revision} is assigned but not yet active on the player.`);
  if (!studioOverrides && screen.savedContractVersion === null) add("NO_SAVED_LAYOUT", "No layout has been saved for this screen. The default V2 contract is delivered, and campaigns may choose their presentation.");
  else if (!studioOverrides && screen.savedContractVersion !== null && screen.savedContractVersion < 3) add("LEGACY_CONFIG", `This screen has a legacy V${screen.savedContractVersion} configuration. Sponsored placement needs the V3 sponsored layout.`);
  return {
    issues,
    studioOverrides,
    deliveredContract: studioOverrides && screen.studio?.mode === "STANDARD" ? 3 : screen.savedContractVersion ?? 2,
    canSaveSponsoredLayout: screen.supportsSponsoredSlot,
    supportsThreeZone: screen.supportsSponsoredSlot && atLeast034(screen.appVersion),
  };
}
