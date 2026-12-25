import { redirect } from "next/navigation";
import { getAuthenticatedAdmin } from "@/lib/auth/backend-session";
import { canAdmin } from "@/apps/api/src/domain/admin-auth";
import { PageHeader } from "@/components/app/app-ui";
import { VerificationQueue } from "@/components/admin/verification-queue";
export default async function Page() {
 const admin=await getAuthenticatedAdmin({refreshSession:false});
 if(!canAdmin(admin.role,"verification:read"))redirect("/unauthorized");
 return <div className="space-y-8"><PageHeader title="Businesses" description="Review local business applications without changing campaign or radius eligibility."/><VerificationQueue initialType="BUSINESS" canReview={canAdmin(admin.role,"admin:write")}/></div>;
}
