"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  ArrowRight,
  Clock3,
  FileImage,
  FileText,
  Megaphone,
  Plus,
  Radio,
  RefreshCw,
  Search,
  ShieldCheck,
} from "lucide-react";
import { WorkspaceRouteArt } from "./workspace-route-art";
import {
  WorkspaceAccess,
  WorkspaceBadge,
  WorkspaceButton,
  WorkspaceEmpty,
  WorkspaceLink,
  WorkspaceLoading,
  WorkspaceNotice,
  WorkspacePanel,
  formatTime,
  humanize,
  useOnline,
  useWorkspaceResource,
} from "./workspace-ui";

export type WorkspaceCampaign = {
  id: string;
  name: string;
  status: string;
  updatedAt?: string;
  agencyClientId?: string | null;
  metadata?: {
    city?: string;
    area?: string;
    budget?: number;
    currency?: string;
    durationDays?: number;
  };
  city?: string;
};

type Creative = {
  creativeId: string;
  name: string;
  status: string;
  submission: boolean;
};
type Balance = { availableBalancePaise: string; currency: string };

function campaignPlan(campaign: WorkspaceCampaign) {
  const details: string[] = [];
  const { budget, currency, durationDays } = campaign.metadata ?? {};
  if (
    typeof budget === "number" &&
    Number.isFinite(budget) &&
    (!currency || currency === "INR")
  ) {
    details.push(
      new Intl.NumberFormat("en-IN", {
        style: "currency",
        currency: "INR",
        maximumFractionDigits: 2,
      }).format(budget),
    );
  }
  if (typeof durationDays === "number" && durationDays > 0)
    details.push(`${durationDays} days`);
  return details.join(" · ") || "Check campaign details";
}
const active = (status: string) => ["LIVE", "ACTIVE"].includes(status);
const review = (status: string) =>
  ["PENDING_REVIEW", "SUBMITTED", "UNDER_REVIEW"].includes(status);
export function Dashboard({
  accountType = "BRAND",
  organizationName,
  verificationStatus,
  radiusAccess = false,
}: {
  accountType?: string;
  organizationName?: string;
  verificationStatus?: string;
  radiusAccess?: boolean;
}) {
  const business = accountType === "BUSINESS";
  const campaigns = useWorkspaceResource<WorkspaceCampaign[]>("/api/campaigns");
  const denied = [401, 403].includes(campaigns.error?.status ?? 0);
  const creatives = useWorkspaceResource<Creative[]>(
    denied ? null : "/api/creatives",
  );
  const balance = useWorkspaceResource<Balance>(
    !denied && radiusAccess ? "/api/ad-balance" : null,
  );
  const submissions = creatives.data?.filter((item) => item.submission);
  const online = useOnline();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("ALL");
  const list = (campaigns.data ?? []).filter(
    (item) =>
      item.name.toLowerCase().includes(search.toLowerCase()) &&
      (filter === "ALL" ||
        filter === item.status ||
        (filter === "REVIEW" && review(item.status)) ||
        (filter === "ACTIVE" && active(item.status))),
  );
  const accessError = [
    campaigns.error,
    creatives.error,
    balance.error?.status === 401 ? balance.error : null,
  ].find((error) => error?.status === 401 || error?.status === 403);
  const [revoked, setRevoked] = useState<number | null>(null);
  const { clear: clearCampaigns } = campaigns;
  const { clear: clearCreatives } = creatives;
  const { clear: clearBalance } = balance;
  useEffect(() => {
    if (!accessError) return;
    setRevoked(accessError.status);
    clearCampaigns();
    clearCreatives();
    clearBalance();
  }, [accessError, clearCampaigns, clearCreatives, clearBalance]);
  if (accessError || revoked)
    return <WorkspaceAccess status={accessError?.status ?? revoked ?? 403} />;
  return (
    <div className="client-workspace">
      <div className="ws-page-heading">
        <div>
          <p className="ws-eyebrow">
            {accountType === "BUSINESS"
              ? "Make your business the next stop"
              : "Good ideas deserve to be seen"}
          </p>
          <h1>
            {business ? "Your local campaigns" : "Your campaign overview"}
          </h1>
          <p>
            {organizationName
              ? `Welcome, ${organizationName}.`
              : "Plan your next move. Keep every campaign in view."}
          </p>
        </div>
        <div className="ws-heading-actions">
          <WorkspaceButton
            secondary
            onClick={() => {
              campaigns.reload();
              creatives.reload();
              balance.reload();
            }}
            disabled={!online || campaigns.loading}
          >
            <RefreshCw size={16} aria-hidden="true" />
            Refresh
          </WorkspaceButton>
          <WorkspaceButton href="/campaigns/new">
            <Plus size={17} aria-hidden="true" />
            Plan a campaign
          </WorkspaceButton>
        </div>
      </div>
      {!online && (
        <WorkspaceNotice title="You are offline" tone="info">
          {campaigns.data
            ? `May be out of date. Loaded at ${formatTime(campaigns.loadedAt)}. Refresh when connected.`
            : "Reconnect to load your campaigns."}
        </WorkspaceNotice>
      )}
      {campaigns.error && (
        <WorkspaceNotice
          title="Campaigns could not refresh"
          onRetry={campaigns.reload}
          busy={campaigns.loading}
        >
          {campaigns.data
            ? "Showing earlier loaded campaigns. May be out of date."
            : campaigns.error.message}
        </WorkspaceNotice>
      )}
      <section className="ws-hero" aria-labelledby="campaign-welcome">
        <div className="ws-hero-copy">
          <p className="ws-eyebrow">Your story. A city in motion.</p>
          <h2 id="campaign-welcome">Let’s make your next move.</h2>
          <p>
            {accountType === "BUSINESS"
              ? "Put your business in the picture. Start with the areas that matter to your shop."
              : "Bring your brand into everyday journeys. Start with an area, a budget and a clear idea."}
          </p>
          <WorkspaceButton href="/campaigns/new">
            Build a campaign plan
            <ArrowRight size={16} aria-hidden="true" />
          </WorkspaceButton>
        </div>
        <WorkspaceRouteArt />
      </section>
      <section className="ws-stats" aria-label="Campaign summary">
        {[
          {
            label: "Total campaigns",
            value: campaigns.data?.length,
            detail: "Your saved campaign records",
            icon: Megaphone,
          },
          {
            label: "Active campaigns",
            value: campaigns.data?.filter((item) => active(item.status)).length,
            detail: "Recorded as live or active",
            icon: Radio,
          },
          {
            label: "In review",
            value: campaigns.data?.filter((item) => review(item.status)).length,
            detail: "Submitted for review",
            icon: Clock3,
          },
          {
            label: "Drafts",
            value: campaigns.data?.filter((item) => item.status === "DRAFT")
              .length,
            detail: "Ready for your next step",
            icon: FileText,
          },
        ].map((stat) => (
          <article className="ws-stat" key={stat.label}>
            <div className="ws-stat-top">
              <span>{stat.label}</span>
              <span className="ws-stat-icon">
                <stat.icon size={18} aria-hidden="true" />
              </span>
            </div>
            <div className="ws-stat-value">{stat.value ?? "—"}</div>
            <div className="ws-stat-detail">{stat.detail}</div>
          </article>
        ))}
      </section>
      <div className="ws-main-grid">
        <div className="ws-column">
          <WorkspacePanel
            title="Your campaigns"
            eyebrow="From first idea to next step"
            action={
              <span className="ws-small-count">
                {campaigns.data?.length ?? "—"}
              </span>
            }
          >
            <div className="ws-toolbar">
              <label className="ws-search">
                <span className="sr-only">Search campaigns</span>
                <Search size={17} aria-hidden="true" />
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search campaign name"
                />
              </label>
              <label>
                <span className="sr-only">Filter campaigns</span>
                <select
                  className="ws-filter"
                  value={filter}
                  onChange={(event) => setFilter(event.target.value)}
                >
                  <option value="ALL">All campaigns</option>
                  <option value="DRAFT">Drafts</option>
                  <option value="REVIEW">In review</option>
                  <option value="ACTIVE">Active</option>
                  <option value="COMPLETED">Completed</option>
                </select>
              </label>
            </div>
            {!campaigns.data ? (
              campaigns.loading ? (
                <WorkspaceLoading label="Loading campaigns" />
              ) : (
                <WorkspaceEmpty
                  icon={<Megaphone />}
                  title="Campaigns are unavailable"
                >
                  Try loading your campaigns again using the button above.
                </WorkspaceEmpty>
              )
            ) : !list.length ? (
              <WorkspaceEmpty
                icon={<Megaphone size={24} />}
                title={
                  campaigns.data.length
                    ? "No campaigns match"
                    : "Your next idea starts here"
                }
                action={
                  campaigns.data.length ? (
                    <button
                      className="ws-text-button"
                      onClick={() => {
                        setSearch("");
                        setFilter("ALL");
                      }}
                    >
                      Clear filters
                    </button>
                  ) : (
                    <WorkspaceButton href="/campaigns/new">
                      Plan your first campaign
                      <ArrowRight size={16} aria-hidden="true" />
                    </WorkspaceButton>
                  )
                }
              >
                {campaigns.data.length
                  ? "Try a different name or change your filter."
                  : "Choose an area and budget. A saved plan is a request, not a confirmed booking."}
              </WorkspaceEmpty>
            ) : (
              <div className="ws-table-wrap">
                <table className="ws-table ws-record-table">
                  <caption className="sr-only">Your saved campaigns</caption>
                  <thead>
                    <tr>
                      <th scope="col">Campaign</th>
                      <th scope="col">Status</th>
                      <th scope="col">Plan</th>
                      <th scope="col">Last updated</th>
                      <th scope="col">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.slice(0, 8).map((item) => (
                      <tr key={item.id}>
                        <td>
                          <div className="ws-campaign-name">
                            <span className="ws-campaign-icon">
                              <Megaphone size={18} aria-hidden="true" />
                            </span>
                            <div>
                              <Link
                                className="ws-row-button"
                                href={`/campaigns/${item.id}`}
                              >
                                <strong>{item.name}</strong>
                              </Link>
                              <small>
                                {[
                                  item.metadata?.area,
                                  item.metadata?.city || item.city,
                                ]
                                  .filter(Boolean)
                                  .join(", ") || "Area not recorded"}
                              </small>
                            </div>
                          </div>
                        </td>
                        <td data-label="Status">
                          <WorkspaceBadge
                            tone={
                              active(item.status)
                                ? "good"
                                : review(item.status)
                                  ? "warning"
                                  : "neutral"
                            }
                          >
                            {humanize(item.status)}
                          </WorkspaceBadge>
                        </td>
                        <td data-label="Plan">{campaignPlan(item)}</td>
                        <td data-label="Updated">
                          {item.updatedAt
                            ? formatTime(item.updatedAt, true)
                            : "Not recorded"}
                        </td>
                        <td>
                          <Link
                            className="ws-row-button"
                            aria-label={`${item.status === "DRAFT" ? "Continue draft" : "View campaign"}: ${item.name}`}
                            href={`/campaigns/${item.id}`}
                          >
                            {item.status === "DRAFT"
                              ? "Continue draft"
                              : "View campaign"}
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="ws-list-footer">
              <span aria-live="polite">
                {campaigns.data
                  ? `${list.length} matching campaign${list.length === 1 ? "" : "s"}`
                  : "Waiting for records"}
              </span>
              <WorkspaceLink href="/campaigns">All campaigns</WorkspaceLink>
            </div>
          </WorkspacePanel>
        </div>
        <aside className="ws-column ws-aside" aria-label="Campaign help">
          <WorkspacePanel title="A simple way to start">
            <ol className="ws-guide">
              {[
                [
                  "Choose an area",
                  "Start with the neighbourhoods that matter to your audience.",
                ],
                [
                  "Set a budget",
                  "Create a plan. Availability and terms are confirmed separately.",
                ],
                [
                  "Make it your own",
                  "Add artwork to your plan now, or return to it later.",
                ],
              ].map(([title, detail], i) => (
                <li key={title}>
                  <span className="ws-guide-number">0{i + 1}</span>
                  <div>
                    <h3>{title}</h3>
                    <p>{detail}</p>
                  </div>
                </li>
              ))}
            </ol>
          </WorkspacePanel>
          <WorkspacePanel
            title="Creative submissions"
            action={
              <WorkspaceLink href="/creatives">View library</WorkspaceLink>
            }
          >
            {creatives.error && (
              <WorkspaceNotice
                title="Creative library could not refresh"
                onRetry={creatives.reload}
              >
                {creatives.data
                  ? "Showing earlier records."
                  : creatives.error.message}
              </WorkspaceNotice>
            )}
            {!creatives.data && creatives.loading && (
              <WorkspaceLoading label="Loading creatives" />
            )}
            {creatives.data && (
              <div className="ws-panel-body">
                <p>{creatives.data.length} library records</p>
                {submissions?.length ? (
                  <ul className="ws-recent-records">
                    {submissions.slice(0, 4).map((item) => (
                      <li key={item.creativeId}>
                        <span>{item.name}</span>
                        <WorkspaceBadge>{humanize(item.status)}</WorkspaceBadge>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>No creative submissions yet.</p>
                )}
              </div>
            )}
          </WorkspacePanel>
          <WorkspacePanel title="Verification and billing">
            <div className="ws-panel-body">
              <WorkspaceBadge
                tone={verificationStatus === "VERIFIED" ? "good" : "neutral"}
              >
                {verificationStatus
                  ? humanize(verificationStatus)
                  : "Check verification"}
              </WorkspaceBadge>
              {radiusAccess && balance.loading && !balance.data && (
                <WorkspaceLoading label="Loading ad balance" />
              )}
              {balance.error && (
                <WorkspaceNotice
                  title="Ad balance could not refresh"
                  onRetry={balance.reload}
                >
                  {balance.data
                    ? "Showing the last loaded balance."
                    : balance.error.message}
                </WorkspaceNotice>
              )}
              {balance.data &&
                balance.data.currency === "INR" &&
                /^-?\d+$/.test(balance.data.availableBalancePaise) && (
                  <p>
                    Available ad balance: ₹
                    {(
                      Number(balance.data.availableBalancePaise) / 100
                    ).toLocaleString("en-IN", {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </p>
                )}
              <WorkspaceLink href="/billing">Commercial records</WorkspaceLink>
            </div>
          </WorkspacePanel>
          <WorkspacePanel
            title={business ? "Explore advertising nearby" : "Campaign tools"}
          >
            <div className="ws-quick-actions">
              <Link href="/locations">
                <Radio size={18} aria-hidden="true" />
                Advertising locations
                <ArrowRight size={15} aria-hidden="true" />
              </Link>
              <Link href="/analytics">
                <Radio size={18} aria-hidden="true" />
                Campaign analytics
                <ArrowRight size={15} aria-hidden="true" />
              </Link>
              {radiusAccess && (
                <WorkspaceLink href="/radius">
                  Local radius advertising
                </WorkspaceLink>
              )}
              <Link href="/creatives">
                <FileImage size={18} aria-hidden="true" />
                Creative library
                <ArrowRight size={15} aria-hidden="true" />
              </Link>
              <Link href="/reports">
                <FileText size={18} aria-hidden="true" />
                Campaign reports
                <ArrowRight size={15} aria-hidden="true" />
              </Link>
              <Link href="/verification">
                <ShieldCheck size={18} aria-hidden="true" />
                Organisation status
                <ArrowRight size={15} aria-hidden="true" />
              </Link>
            </div>
            <div className="ws-policy">
              Campaign state, verified playback and audience estimates are
              different measures. Reports use the data available for your
              account.
            </div>
          </WorkspacePanel>
        </aside>
      </div>
      {campaigns.loadedAt && (
        <p className="ws-load-time">
          <Clock3 size={14} aria-hidden="true" />
          Loaded at {formatTime(campaigns.loadedAt)}
        </p>
      )}
    </div>
  );
}
