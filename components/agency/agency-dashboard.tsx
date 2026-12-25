"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  ArrowRight,
  Building2,
  FileText,
  Plus,
  RefreshCw,
  ShieldCheck,
  Users,
} from "lucide-react";
import { WorkspaceRouteArt } from "@/components/app/workspace-route-art";
import {
  WorkspaceAccess,
  WorkspaceBadge,
  WorkspaceButton,
  WorkspaceEmpty,
  WorkspaceLink,
  WorkspaceLoading,
  WorkspaceNotice,
  WorkspacePanel,
  humanize,
  useOnline,
  useWorkspaceResource,
} from "@/components/app/workspace-ui";
import type { WorkspaceCampaign } from "@/components/app/dashboard";

type Account = {
  email: string;
  organization: { name: string; verificationStatus: string } | null;
};
type Client = {
  id: string;
  clientName: string;
  industry: string | null;
  status: string;
  contactEmail: string | null;
};
export function AgencyDashboard({ approved }: { approved?: boolean }) {
  const account = useWorkspaceResource<Account>("/api/account");
  const verified =
    approved !== false &&
    account.data?.organization?.verificationStatus === "VERIFIED";
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [industry, setIndustry] = useState("");
  const [accessRevoked, setAccessRevoked] = useState(false);
  const clients = useWorkspaceResource<Client[]>(
    verified ? "/api/agency/clients" : null,
  );
  const campaigns = useWorkspaceResource<WorkspaceCampaign[]>(
    verified ? "/api/agency/campaigns" : null,
  );
  const online = useOnline();
  const denied = [
    account.error?.status,
    clients.error?.status,
    campaigns.error?.status,
  ].find((status) => status === 401 || status === 403);
  const clearClients = clients.clear;
  const clearCampaigns = campaigns.clear;
  useEffect(() => {
    if (!denied) return;
    setAccessRevoked(true);
    clearClients();
    clearCampaigns();
  }, [denied, clearClients, clearCampaigns]);
  const industries = [
    ...new Set(
      clients.data?.flatMap((client) =>
        client.industry ? [client.industry] : [],
      ),
    ),
  ].sort();
  const filtered = clients.data?.filter(
    (client) =>
      client.clientName.toLowerCase().includes(search.trim().toLowerCase()) &&
      (!status || client.status === status) &&
      (!industry || client.industry === industry),
  );
  if (denied || accessRevoked)
    return <WorkspaceAccess status={denied ?? 403} />;
  return (
    <div className="client-workspace">
      <div className="ws-page-heading">
        <div>
          <p className="ws-eyebrow">One workspace. Every client.</p>
          <h1>{account.data?.organization?.name ?? "Your agency overview"}</h1>
          <p>Your client relationships and campaign activity, together.</p>
        </div>
        <div className="ws-heading-actions">
          <WorkspaceButton
            secondary
            disabled={
              !online || account.loading || clients.loading || campaigns.loading
            }
            onClick={() => {
              account.reload();
              clients.reload();
              campaigns.reload();
            }}
          >
            <RefreshCw size={16} aria-hidden="true" />
            Refresh
          </WorkspaceButton>
          {verified && (
            <WorkspaceButton href="/agency/clients">
              <Plus size={16} aria-hidden="true" />
              Add client
            </WorkspaceButton>
          )}
        </div>
      </div>
      {!online && (
        <WorkspaceNotice title="You are offline" tone="info">
          Loaded information may be out of date. Reconnect, then refresh.
        </WorkspaceNotice>
      )}
      {account.error && (
        <WorkspaceNotice
          title="Account details could not load"
          onRetry={account.reload}
        >
          {account.error.message}
        </WorkspaceNotice>
      )}
      <section className="ws-hero" aria-labelledby="agency-welcome">
        <div className="ws-hero-copy">
          <p className="ws-eyebrow">More clarity. Room to create.</p>
          <h2 id="agency-welcome">Keep every client in the picture.</h2>
          <p>
            {verified
              ? "From the first conversation to the next campaign, keep your client work moving."
              : "Your organisation status appears below. Client and campaign actions become available after approval."}
          </p>
          <WorkspaceButton
            href={verified ? "/agency/campaigns" : "/verification"}
          >
            {verified ? "View client campaigns" : "View application status"}
            <ArrowRight size={16} aria-hidden="true" />
          </WorkspaceButton>
        </div>
        <WorkspaceRouteArt />
      </section>
      {account.loading && !account.data ? (
        <WorkspaceLoading label="Loading agency status" />
      ) : account.data && !verified ? (
        <WorkspacePanel title="Your application status">
          <div className="ws-pending">
            <WorkspaceBadge tone="warning">
              {account.data.organization?.verificationStatus === "VERIFIED"
                ? "Agency approval pending"
                : humanize(
                    account.data.organization?.verificationStatus ??
                      "UNVERIFIED",
                  )}
            </WorkspaceBadge>
            <h3 style={{ marginTop: 18 }}>
              {account.data.organization?.verificationStatus === "REJECTED"
                ? "Your application was not approved"
                : account.data.organization?.verificationStatus === "NEEDS_INFO"
                  ? "OORO needs more information"
                  : "Your agency is not verified yet"}
            </h3>
            <p>
              Open your application status to see the actual review and any
              requested information. Approval and commercial terms are confirmed
              separately.
            </p>
            <WorkspaceLink href="/verification">
              Check your status
            </WorkspaceLink>
          </div>
        </WorkspacePanel>
      ) : (
        verified && (
          <>
            <section className="ws-stats" aria-label="Agency summary">
              {[
                ["Clients", clients.data?.length, Users],
                [
                  "Active clients",
                  clients.data?.filter((row) => row.status === "ACTIVE").length,
                  Users,
                ],
                [
                  "Awaiting approval",
                  campaigns.data?.filter((row) =>
                    ["PENDING_REVIEW", "SUBMITTED", "UNDER_REVIEW"].includes(
                      row.status,
                    ),
                  ).length,
                  ShieldCheck,
                ],
                ["Campaigns", campaigns.data?.length, Building2],
                [
                  "Draft campaigns",
                  campaigns.data?.filter((row) => row.status === "DRAFT")
                    .length,
                  FileText,
                ],
                [
                  "Active campaigns",
                  campaigns.data?.filter((row) =>
                    ["ACTIVE", "LIVE"].includes(row.status),
                  ).length,
                  ShieldCheck,
                ],
              ].map(([label, count, Icon]) => {
                const MetricIcon = Icon as typeof Users;
                return (
                  <article className="ws-stat" key={String(label)}>
                    <div className="ws-stat-top">
                      <span>{String(label)}</span>
                      <span className="ws-stat-icon">
                        <MetricIcon size={18} aria-hidden="true" />
                      </span>
                    </div>
                    <div className="ws-stat-value">
                      {count === undefined ? "—" : String(count)}
                    </div>
                    <div className="ws-stat-detail">
                      From your agency records
                    </div>
                  </article>
                );
              })}
            </section>
            <div className="ws-main-grid">
              <WorkspacePanel
                title="Your clients"
                action={
                  <WorkspaceLink href="/agency/clients">
                    All clients
                  </WorkspaceLink>
                }
              >
                {clients.error && (
                  <WorkspaceNotice
                    title="Could not load clients"
                    onRetry={clients.reload}
                  >
                    {clients.data
                      ? "Earlier loaded clients may be out of date."
                      : clients.error.message}
                  </WorkspaceNotice>
                )}
                {!clients.data ? (
                  clients.loading && (
                    <WorkspaceLoading label="Loading clients" />
                  )
                ) : !clients.data.length ? (
                  <WorkspaceEmpty
                    icon={<Users />}
                    title="Your first client starts here"
                    action={
                      <WorkspaceButton href="/agency/clients">
                        Add your first client
                      </WorkspaceButton>
                    }
                  >
                    Add a client to start organising their campaign work.
                  </WorkspaceEmpty>
                ) : (
                  <>
                    <div className="ws-toolbar">
                      <input
                        className="ws-filter"
                        aria-label="Search clients"
                        placeholder="Search client name"
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                      />
                      <select
                        className="ws-filter"
                        aria-label="Filter client status"
                        value={status}
                        onChange={(event) => setStatus(event.target.value)}
                      >
                        <option value="">All statuses</option>
                        {[...new Set(clients.data.map((row) => row.status))]
                          .sort()
                          .map((value) => (
                            <option key={value}>{value}</option>
                          ))}
                      </select>
                      <select
                        className="ws-filter"
                        aria-label="Filter client industry"
                        value={industry}
                        onChange={(event) => setIndustry(event.target.value)}
                      >
                        <option value="">All industries</option>
                        {industries.map((value) => (
                          <option key={value}>{value}</option>
                        ))}
                      </select>
                    </div>
                    {filtered?.length ? (
                      <div className="ws-table-wrap">
                        <table className="ws-table ws-record-table">
                          <caption className="sr-only">Agency clients</caption>
                          <thead>
                            <tr>
                              <th scope="col">Client</th>
                              <th scope="col">Status</th>
                              <th scope="col">Contact</th>
                              <th scope="col">Campaigns</th>
                            </tr>
                          </thead>
                          <tbody>
                            {filtered.slice(0, 8).map((client) => (
                              <tr key={client.id}>
                                <td>
                                  <Link
                                    className="ws-row-button"
                                    href={`/agency/clients/${client.id}`}
                                  >
                                    <strong>{client.clientName}</strong>
                                  </Link>
                                  <small>
                                    {client.industry || "Client workspace"}
                                  </small>
                                </td>
                                <td data-label="Status">
                                  <WorkspaceBadge>
                                    {humanize(client.status)}
                                  </WorkspaceBadge>
                                </td>
                                <td data-label="Contact">
                                  {client.contactEmail || "Not added"}
                                </td>
                                <td data-label="Campaigns">
                                  {campaigns.data?.filter(
                                    (row) => row.agencyClientId === client.id,
                                  ).length ?? "Unavailable"}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <WorkspaceEmpty
                        icon={<Users />}
                        title="No matching clients"
                      >
                        Change the search or filters.
                      </WorkspaceEmpty>
                    )}
                  </>
                )}
              </WorkspacePanel>
              <aside className="ws-column">
                <WorkspacePanel title="Client campaigns">
                  {campaigns.error && (
                    <WorkspaceNotice
                      title="Could not load campaigns"
                      onRetry={campaigns.reload}
                    />
                  )}
                  <div className="ws-quick-actions">
                    {campaigns.data?.slice(0, 4).map((campaign) => (
                      <Link
                        href={
                          campaign.agencyClientId
                            ? `/agency/clients/${campaign.agencyClientId}`
                            : "/agency/campaigns"
                        }
                        key={campaign.id}
                      >
                        <FileText size={16} aria-hidden="true" />
                        <span>
                          {campaign.name}
                          <small style={{ display: "block", color: "#637157" }}>
                            {humanize(campaign.status)}
                          </small>
                        </span>
                        <ArrowRight size={15} aria-hidden="true" />
                      </Link>
                    ))}
                  </div>
                  {!campaigns.data
                    ? campaigns.loading && (
                        <WorkspaceLoading label="Loading campaigns" />
                      )
                    : !campaigns.data.length && (
                        <div className="ws-panel-body">
                          <p className="ws-form-help">
                            No agency campaigns are recorded yet.
                          </p>
                        </div>
                      )}
                  <div className="ws-quick-actions">
                    <WorkspaceLink href="/creatives">
                      Creative submissions
                    </WorkspaceLink>
                    <WorkspaceLink href="/agency/reports">
                      Client reports
                    </WorkspaceLink>
                    <WorkspaceLink href="/agency/billing">
                      Commercial records
                    </WorkspaceLink>
                  </div>
                </WorkspacePanel>
              </aside>
            </div>
          </>
        )
      )}
    </div>
  );
}
