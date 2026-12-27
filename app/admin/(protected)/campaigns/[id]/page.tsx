import Link from "next/link";
import { campaignClientOrganization } from "@/apps/api/src/domain/client-workspace";
import { webPrisma } from "@/lib/web-prisma";
import { canAdmin } from "@/apps/api/src/domain/admin-auth";
import { getAuthenticatedAdmin } from "@/lib/auth/backend-session";
import { AdminCampaignEditor } from "@/components/admin/campaign-editor";
import { AdminCampaignAnalytics } from "@/components/admin/campaign-analytics";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const campaignId = (await params).id;
  const admin = await getAuthenticatedAdmin({ refreshSession: false });
  const mayOpenClient = canAdmin(admin.role, "verification:read") || canAdmin(admin.role, "finance:read");
  const client = mayOpenClient && /^[0-9a-f-]{36}$/i.test(campaignId) ? await campaignClientOrganization(webPrisma, campaignId) : null;
  return <div className="space-y-7">{client && <Link href={`/admin/clients/${client.id}`} className="block text-sm underline">Client: {client.name}</Link>}{canAdmin(admin.role, "device:read") && <Link href={`/admin/campaigns/${campaignId}/delivery`} className="text-sm font-medium underline">Delivery control: check and retry screens</Link>}<AdminCampaignEditor campaignId={campaignId}/><AdminCampaignAnalytics campaignId={campaignId}/></div>;
}
