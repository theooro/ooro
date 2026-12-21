import { redirect } from "next/navigation";
import { canAdmin } from "@/apps/api/src/domain/admin-auth";
import { AdminAuthError, getAuthenticatedAdmin } from "@/lib/auth/backend-session";
import { FleetRequestsAdmin } from "@/components/admin/fleet-requests";

export const dynamic = "force-dynamic";

export default async function FleetRequestsPage() {
  try {
    const admin = await getAuthenticatedAdmin({ refreshSession: false });
    if (!canAdmin(admin.role, "operations:write")) redirect("/unauthorized");
    return <FleetRequestsAdmin />;
  } catch (cause) {
    if (cause instanceof AdminAuthError && cause.status === 401) redirect("/admin/login");
    if (cause instanceof AdminAuthError && cause.status === 403) redirect("/unauthorized");
    throw cause;
  }
}
