import { ScreenOsConfiguration } from "@/components/admin/screen-os-configuration";
import { ScreenDetailPage } from "@/components/admin/screen-detail-page";
import { canAdmin } from "@/apps/api/src/domain/admin-auth";
import { getAuthenticatedAdmin } from "@/lib/auth/backend-session";
export default async function Page({ params }: { params: Promise<{ screenId: string }> }) { const admin = await getAuthenticatedAdmin(); const screenId = (await params).screenId; return <><ScreenDetailPage screenId={screenId} canManage={canAdmin(admin.role, "device:write")} canDeploy={admin.role === "SUPER_ADMIN"}/><ScreenOsConfiguration screenId={screenId} canManage={canAdmin(admin.role, "device:write")} canApproveSources={admin.role === "SUPER_ADMIN"} canProvisionTechnicians={["SUPER_ADMIN", "ADMIN"].includes(admin.role)}/></>; }
