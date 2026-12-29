import { NextResponse } from "next/server";
import { allowPublicRequest } from "@/apps/api/src/domain/rate-limit";
import { visitorAddress } from "@/lib/auth/visitor";
import { webPrisma } from "@/lib/web-prisma";
import { NominatimGeocodingProvider } from "@/lib/geocoding";
export async function GET(request: Request) { const query = new URL(request.url).searchParams.get("q")?.trim() ?? ""; if (query.length < 3) return NextResponse.json({ data: [] }); try { if (!await allowPublicRequest(webPrisma, "geocode", visitorAddress(request.headers))) return NextResponse.json({ error: { message: "Too many searches. Select a supported city or try again later." } }, { status: 429 }); const data = await new NominatimGeocodingProvider().search(query, request.signal); return NextResponse.json({ data }); } catch (error) { console.warn("GEOCODING_PROVIDER_FAILED", error instanceof Error ? error.message : "unknown"); return NextResponse.json({ error: { message: "Location search is temporarily limited. Select a supported city or try again." } }, { status: 503 }); } }
