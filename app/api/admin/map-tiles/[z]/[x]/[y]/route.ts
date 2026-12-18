import { NextResponse } from "next/server";
import { AdminAuthError, requireAdminPermission } from "@/lib/auth/backend-session";
import { adminMapProviderAuthHeaders, isBlockedAdminMapTile, readAdminMapProvider, resolveAdminMapTileUrl } from "@/lib/admin-map-provider";

export const dynamic = "force-dynamic";
const maxTileBytes = 1_500_000;
const noStore = { "cache-control": "no-store", "x-content-type-options": "nosniff" };
const unavailable = () => NextResponse.json({ error: { message: "Approved map tiles are unavailable." } }, { status: 502, headers: noStore });

export async function GET(_request: Request, context: { params: Promise<{ z: string; x: string; y: string }> }) {
  try {
    await requireAdminPermission("device:read");
    const provider = readAdminMapProvider();
    if (!provider || provider.delivery !== "SERVER_PROXY") return unavailable();
    const { z, x, y } = await context.params;
    const url = resolveAdminMapTileUrl(provider, z, x, y);
    if (!url) return NextResponse.json({ error: { message: "Invalid map tile coordinate." } }, { status: 400, headers: noStore });

    const upstream = await fetch(url, {
      headers: { accept: "image/avif,image/webp,image/png,image/jpeg", ...adminMapProviderAuthHeaders(provider) },
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
    const contentType = upstream.headers.get("content-type");
    const blockedHeader = upstream.headers.get("x-blocked") ?? upstream.headers.get("x-policy-blocked") ?? upstream.headers.get("x-tile-error");
    const contentLength = Number(upstream.headers.get("content-length") ?? 0);
    if (isBlockedAdminMapTile(upstream.status, contentType, blockedHeader) || contentLength > maxTileBytes) return unavailable();

    const body = new Uint8Array(await upstream.arrayBuffer());
    if (!body.byteLength || body.byteLength > maxTileBytes) return unavailable();
    return new NextResponse(body, { status: 200, headers: { ...noStore, "content-type": contentType!.split(";")[0], "cache-control": "private, max-age=300" } });
  } catch (cause) {
    if (cause instanceof AdminAuthError) return NextResponse.json({ error: { message: cause.status === 403 ? "Device access required." : "Sign in to view map tiles." } }, { status: cause.status, headers: noStore });
    return unavailable();
  }
}
