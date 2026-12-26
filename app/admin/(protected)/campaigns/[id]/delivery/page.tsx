import { redirect } from "next/navigation";
import { CampaignDelivery } from "@/components/admin/campaign-delivery";
import { canAdmin } from "@/apps/api/src/domain/admin-auth";
import { getAuthenticatedAdmin } from "@/lib/auth/backend-session";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const admin = await getAuthenticatedAdmin({ refreshSession: false });
  if (!canAdmin(admin.role, "device:read")) redirect("/unauthorized");
  return <CampaignDelivery campaignId={(await params).id} canRetry={canAdmin(admin.role, "campaign:schedule")}/>;
}
