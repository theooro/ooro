import { NextResponse } from "next/server";
import { proxyAccountRequest } from "@/lib/admin/account-proxy";

const actions = new Set(["deactivate", "restore", "purge", "password-reset"]);

export async function POST(request: Request, { params }: { params: Promise<{ id: string; action: string }> }) {
  const { id, action } = await params;
  if (!actions.has(action)) return NextResponse.json({ data: null, error: { message: "Not found" } }, { status: 404 });
  return proxyAccountRequest(request, `/api/admin/users/${encodeURIComponent(id)}/${action}`);
}
