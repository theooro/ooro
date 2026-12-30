import { NextResponse } from "next/server";
import { AdminAuthError, proxyAdminRequest } from "@/lib/auth/backend-session";

// The API decides who may do what and when a fresh code is needed; this only forwards.
const MONEY_ACTIONS = /^(earnings\/[0-9a-f-]{36}\/(verify|release|reverse)|payout-methods\/[0-9a-f-]{36}\/(value|verify|reject)|payouts\/[0-9a-f-]{36}\/transition|drivers\/[0-9a-f-]{36}\/reconciliation)$/;
const WORKSPACE = /^(summary|reconciliation-flags(\/scan)?|earnings|payouts|payout-methods|drivers|campaigns(\/[0-9a-f-]{36}\/payment)?|ledger|history|accrue|refunds(\/[0-9a-f-]{36}\/(approve|reject))?|payments(\/[0-9a-f-]{36}\/(confirm|reject))?|compensation\/(assignments|plans)(\/[0-9a-f-]{36}\/approve)?)$/;

async function handle(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const path = (await params).path.join("/");
  const action = MONEY_ACTIONS.test(path);
  if (!action && !WORKSPACE.test(path)) return NextResponse.json({ error: { message: "Not found" } }, { status: 404 });
  try {
    const response = await proxyAdminRequest(`/api/admin/${action ? "" : "finance/"}${path}${new URL(request.url).search}`, {
      method: request.method,
      ...(request.method === "GET" ? {} : { headers: { "content-type": "application/json" }, body: (await request.text()) || "{}" }),
    });
    return NextResponse.json(await response.json(), { status: response.status, headers: { "cache-control": "no-store" } });
  } catch (error) {
    const status = error instanceof AdminAuthError ? error.status : 502;
    return NextResponse.json({ error: { message: status === 502 ? "Finance is unavailable" : "Sign in with a Finance account" } }, { status });
  }
}
export { handle as GET, handle as POST };
