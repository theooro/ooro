import { proxyAccountRequest } from "@/lib/admin/account-proxy";

export const dynamic = "force-dynamic";
async function handle(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return proxyAccountRequest(request, `/api/admin/users/${encodeURIComponent((await params).id)}`);
}
export { handle as GET, handle as PATCH, handle as DELETE };
