import { redirect } from "next/navigation";
import { canAdmin } from "@/apps/api/src/domain/admin-auth";
import { AdminAuthError, getAuthenticatedAdmin } from "@/lib/auth/backend-session";
import { SupportCasesAdmin } from "@/components/admin/support-cases";

export const dynamic = "force-dynamic";

export default async function SupportCasesPage() {
  try {
    const admin = await getAuthenticatedAdmin({ refreshSession: false });
    if (!canAdmin(admin.role, "support:read")) redirect("/unauthorized");
    return <SupportCasesAdmin canPassenger={canAdmin(admin.role, "operations:write")} />;
  } catch (cause) {
    if (cause instanceof AdminAuthError && cause.status === 401) redirect("/admin/login");
    if (cause instanceof AdminAuthError && cause.status === 403) redirect("/unauthorized");
    throw cause;
  }
}
