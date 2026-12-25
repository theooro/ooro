import { CommandCenter } from "@/components/admin/command-center";
import { canAdmin } from "@/apps/api/src/domain/admin-auth";
import { getAuthenticatedAdmin } from "@/lib/auth/backend-session";

export default async function Page(){
 const admin=await getAuthenticatedAdmin({refreshSession:false});
 return <CommandCenter canViewFleet={canAdmin(admin.role,"device:read")} canViewCampaigns={canAdmin(admin.role,"campaign:read")} canSchedule={canAdmin(admin.role,"campaign:create")} canManageFleet={canAdmin(admin.role,"device:write")}/>;
}
