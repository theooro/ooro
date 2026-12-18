import { existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import type { VehicleAssets } from "./vehicle-contract";

/** Build-time asset discovery: no speculative model/poster requests or public 404s. */
export function getVehicleAssets(): VehicleAssets {
  const available = (path: string) => existsSync(join(process.cwd(), "public", path)) ? `/${path}` : null;
  const poster = (path: string) => {
    if (!available(path)) return null;
    const version = createHash("sha256").update(readFileSync(join(process.cwd(), "public", path))).digest("hex").slice(0, 12);
    return `/${path}?v=${version}`;
  };
  return {
    models: { auto: available("models/auto.glb"), cab: available("models/cab.glb") },
    posters: {
      auto: { day: poster("studio/posters/auto-day.png"), night: poster("studio/posters/auto-night.png") },
      cab: { day: poster("studio/posters/cab-day.png"), night: poster("studio/posters/cab-night.png") },
    },
  };
}
