import { redirect } from "next/navigation";
import { PageHeader } from "@/components/app/app-ui";
import { VerificationQueue } from "@/components/admin/verification-queue";
import { canAdmin } from "@/apps/api/src/domain/admin-auth";
import { getAuthenticatedAdmin } from "@/lib/auth/backend-session";
export default async function AdminBrandsPage() {
  const admin = await getAuthenticatedAdmin({ refreshSession: false });
  if (!canAdmin(admin.role, "verification:read")) redirect("/unauthorized");
  return <div className="space-y-8"><PageHeader title="Brands" description="Brand verification and commercial access are managed from the verification queue."/><VerificationQueue initialType="BRAND" canReview={canAdmin(admin.role, "admin:write")}/></div>;
}
