import Link from "next/link";
import { advertiserCampaignScope } from "@/lib/advertiser-campaign-scope";
import { notFound, redirect } from "next/navigation";
import {
  WorkspaceBadge,
  WorkspaceLink,
  WorkspacePanel,
} from "@/components/app/workspace-ui";
import { verifiedOrganization } from "@/lib/organization-access";
import { webPrisma } from "@/lib/web-prisma";

export default async function AgencyClientPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const access = await verifiedOrganization("AGENCY");
  if (!access) redirect("/agency");
  const { id } = await params;
  if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)) notFound();
  const agencyOrganizationId = access.organization.id;
  const client = await webPrisma.agencyClient.findFirst({
    where: { id, agencyOrganizationId },
    select: {
      clientName: true,
      industry: true,
      status: true,
      contactName: true,
      contactEmail: true,
    },
  });
  if (!client) notFound();
  const campaigns = await webPrisma.campaign.findMany({
    where: { agencyOrganizationId, agencyClientId: id },
    select: { id: true, name: true, status: true },
    orderBy: { updatedAt: "desc" },
  });

  const accessible = new Set(
    (
      await webPrisma.campaign.findMany({
        where: {
          AND: [
            { agencyOrganizationId, agencyClientId: id },
            await advertiserCampaignScope(access),
          ],
        },
        select: { id: true },
      })
    ).map((campaign) => campaign.id),
  );

  return (
    <div className="client-workspace">
      <WorkspaceLink href="/agency/clients">All clients</WorkspaceLink>
      <header className="ws-page-heading">
        <div>
          <h1>{client.clientName}</h1>
          <p>{client.industry ?? "Industry not recorded"}</p>
        </div>
        <WorkspaceBadge>{client.status.replaceAll("_", " ")}</WorkspaceBadge>
      </header>
      <div className="ws-main-grid">
        <WorkspacePanel title="Client campaigns">
          {campaigns.length ? (
            <ul className="ws-panel-body ws-recent-records">
              {campaigns.map((campaign) => (
                <li key={campaign.id}>
                  {accessible.has(campaign.id) ? (
                    <Link
                      className="ws-row-button"
                      href={`/campaigns/${campaign.id}`}
                    >
                      {campaign.name}
                    </Link>
                  ) : (
                    <span>{campaign.name}</span>
                  )}
                  <WorkspaceBadge>
                    {campaign.status.replaceAll("_", " ")}
                  </WorkspaceBadge>
                </li>
              ))}
            </ul>
          ) : (
            <p className="ws-panel-body">
              No campaigns are linked to this client.
            </p>
          )}
        </WorkspacePanel>
        <WorkspacePanel title="Client contact">
          <div className="ws-panel-body">
            <p>{client.contactName ?? "No contact name on file"}</p>
            <p>{client.contactEmail ?? "No contact email on file"}</p>
          </div>
        </WorkspacePanel>
      </div>
    </div>
  );
}
