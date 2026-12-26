import { proxyAccountRequest } from "@/lib/admin/account-proxy";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return proxyAccountRequest(request, `/api/admin/users/${encodeURIComponent((await params).id)}/revoke-sessions`);
}
