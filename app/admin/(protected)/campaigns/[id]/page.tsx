import Link from "next/link";
import { campaignClientOrganization } from "@/apps/api/src/domain/client-workspace";
import { webPrisma } from "@/lib/web-prisma";
import { AdminCampaignEditor } from "@/components/admin/campaign-editor";
import { AdminCampaignAnalytics } from "@/components/admin/campaign-analytics";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const campaignId = (await params).id;
  const client = /^[0-9a-f-]{36}$/i.test(campaignId) ? await campaignClientOrganization(webPrisma, campaignId) : null;
  return <div className="space-y-7">{client && <Link href={`/admin/clients/${client.id}`} className="block text-sm underline">Client: {client.name}</Link>}<Link href={`/admin/campaigns/${campaignId}/delivery`} className="text-sm font-medium underline">Delivery control: check and retry screens</Link><AdminCampaignEditor campaignId={campaignId}/><AdminCampaignAnalytics campaignId={campaignId}/></div>;
}
