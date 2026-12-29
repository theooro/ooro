import { acceptsUnscanned, ClamAvScanner } from "@/apps/api/src/domain/clamav";

/**
 * Refuses a creative unless ClamAV calls it clean. The settings are the ones document uploads use:
 * without DOCUMENT_SCAN_MODE=remote only NODE_ENV=development or test accepts files unscanned.
 */
export async function requireCleanCreative(bytes: Buffer): Promise<void> {
  if (process.env.DOCUMENT_SCAN_MODE?.trim().toLowerCase() !== "remote") {
    if (!acceptsUnscanned()) throw new Error("CREATIVE_SCAN_UNAVAILABLE");
    return;
  }
  const outcome = await new ClamAvScanner({
    host: process.env.DOCUMENT_SCANNER_HOST?.trim() ?? "",
    port: Number(process.env.DOCUMENT_SCANNER_PORT ?? 3310),
    // Longer than for documents: a creative can be 100 MB.
    timeoutMs: Math.min(120_000, Math.max(1_000, Number(process.env.DOCUMENT_SCANNER_TIMEOUT_MS ?? 60_000))),
    retries: Math.min(2, Math.max(0, Number(process.env.DOCUMENT_SCANNER_RETRIES ?? 1))),
  }).scan(bytes);
  if (outcome === "INFECTED") throw new Error("CREATIVE_INFECTED");
  if (outcome !== "CLEAN") throw new Error("CREATIVE_SCAN_UNAVAILABLE");
}
