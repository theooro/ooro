import { NextResponse } from "next/server";
import { AdminAuthError, proxyAdminRequest } from "@/lib/auth/backend-session";

type Context = { params: Promise<{ screenId: string }> };
const validScreenId = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const failure = (error: unknown) => {
  const status = error instanceof AdminAuthError ? error.status : 502;
  return NextResponse.json({ error: { message: error instanceof AdminAuthError ? "Admin authorization is required" : "Admin backend is unavailable" } }, { status });
};

export async function GET(_request: Request, { params }: Context) {
  try {
    const { screenId } = await params;
    if (!validScreenId(screenId)) return NextResponse.json({ error: { message: "A valid screen is required." } }, { status: 400 });
    const response = await proxyAdminRequest(`/api/admin/displays/${screenId}/sponsor-slot`);
    return NextResponse.json(await response.json(), { status: response.status });
  } catch (error) {
    return failure(error);
  }
}

export async function PUT(request: Request, { params }: Context) {
  try {
    const { screenId } = await params;
    if (!validScreenId(screenId)) return NextResponse.json({ error: { message: "A valid screen is required." } }, { status: 400 });
    const response = await proxyAdminRequest(`/api/admin/displays/${screenId}/sponsor-slot`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: await request.text(),
    });
    return NextResponse.json(await response.json(), { status: response.status });
  } catch (error) {
    return failure(error);
  }
}
