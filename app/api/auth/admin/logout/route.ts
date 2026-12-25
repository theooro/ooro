import { NextResponse } from "next/server";
import { clearBackendSession } from "@/lib/auth/backend-session";
export async function POST() {
  try { await clearBackendSession(); return NextResponse.json({ ok: true }, { headers: { "cache-control": "no-store" } }); }
  catch { return NextResponse.json({ error: { message: "Sign out could not be confirmed. Please retry." } }, { status: 503, headers: { "cache-control": "no-store" } }); }
}
