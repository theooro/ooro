import { redirect } from "next/navigation";
import { PageHeader } from "@/components/app/app-ui";
import { VerificationQueue } from "@/components/admin/verification-queue";
import { canAdmin } from "@/apps/api/src/domain/admin-auth";
import { getAuthenticatedAdmin } from "@/lib/auth/backend-session";
export default async function AdminVerificationsPage() {
  const admin = await getAuthenticatedAdmin({ refreshSession: false });
  if (!canAdmin(admin.role, "verification:read")) redirect("/unauthorized");
  return <div className="space-y-8"><PageHeader eyebrow="Operations" title="Verification queue" description="Review business, brand, agency and fleet network applications. Decisions are recorded with review history."/><VerificationQueue canReview={canAdmin(admin.role, "admin:write")}/></div>;
}
