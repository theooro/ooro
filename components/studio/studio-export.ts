export type StudioExportResolution = "standard" | "high" | "maximum";

export const studioExportEdges: Record<StudioExportResolution, number> = {
  standard: 1024,
  high: 2048,
  maximum: 4096,
};

const MAX_CAPTURE_PIXELS = 12_000_000;

export type StudioCaptureDimensions = {
  width: number;
  height: number;
  longestEdge: number;
  requestedEdge: number;
  limited: boolean;
};

/** Keeps GPU and CPU copies bounded while using the requested resolution when supported. */
export function studioCaptureDimensions(
  width: number,
  height: number,
  requestedEdge: number,
  maxTextureSize: number,
  maxRenderbufferSize: number,
): StudioCaptureDimensions {
  if (![width, height, requestedEdge, maxTextureSize, maxRenderbufferSize].every(Number.isFinite)
    || width <= 0 || height <= 0 || requestedEdge <= 0 || maxTextureSize <= 0 || maxRenderbufferSize <= 0) {
    throw new Error("Studio export dimensions are unavailable.");
  }
  const longest = Math.max(width, height);
  const aspect = longest / Math.min(width, height);
  const pixelBudgetEdge = Math.floor(Math.sqrt(MAX_CAPTURE_PIXELS * aspect));
  const longestEdge = Math.max(1, Math.floor(Math.min(requestedEdge, maxTextureSize, maxRenderbufferSize, pixelBudgetEdge)));
  const scale = longestEdge / longest;
  const captureWidth = Math.max(1, Math.round(width * scale));
  const captureHeight = Math.max(1, Math.round(height * scale));
  return {
    width: captureWidth,
    height: captureHeight,
    longestEdge: Math.max(captureWidth, captureHeight),
    requestedEdge,
    limited: Math.max(captureWidth, captureHeight) < requestedEdge,
  };
}
