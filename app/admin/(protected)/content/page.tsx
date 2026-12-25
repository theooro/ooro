import { redirect } from "next/navigation";
import { canAdmin } from "@/apps/api/src/domain/admin-auth";
import { ContentSettings } from "@/components/admin/content-settings";
import { AdminAuthError, getAuthenticatedAdmin } from "@/lib/auth/backend-session";

export const dynamic = "force-dynamic";

export default async function Page() {
  try {
    const admin = await getAuthenticatedAdmin({ refreshSession: false });
    return <ContentSettings canWriteDevice={canAdmin(admin.role, "device:write")} canWriteContent={canAdmin(admin.role, "admin:write")} />;
  } catch (error) {
    if (error instanceof AdminAuthError && error.status === 401) redirect("/admin/login");
    if (error instanceof AdminAuthError && error.status === 403) redirect("/unauthorized");
    throw error;
  }
}
