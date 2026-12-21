import { redirect } from "next/navigation";
import { PageHeader } from "@/components/app/app-ui";
import { HiringJobManager } from "@/components/admin/hiring-job-manager";
import { AdminAuthError, getAuthenticatedAdmin } from "@/lib/auth/backend-session";
import { canAdmin } from "@/apps/api/src/domain/admin-auth";
export const dynamic = "force-dynamic";
export default async function AdminHiringPage() {
  try { const admin = await getAuthenticatedAdmin(); if (!canAdmin(admin.role, "admin:write")) redirect("/unauthorized"); return <div className="space-y-8"><PageHeader title="Hiring" description="Manage draft-to-published role listings and explicitly provisioned HR access."/><HiringJobManager canManageHr={canAdmin(admin.role, "admin-users:manage")}/></div>; }
  catch (error) { if (error instanceof AdminAuthError && error.status === 403) redirect("/unauthorized"); if (error instanceof AdminAuthError && error.status === 401) redirect("/admin/login"); throw error; }
}
