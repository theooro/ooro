import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { ArrowRight, ShieldCheck } from "lucide-react";
import { CustomerShell } from "@/components/app/customer-shell";
import {
  WorkspaceBadge,
  WorkspaceButton,
  WorkspacePanel,
} from "@/components/app/workspace-ui";
import { webContext } from "@/lib/web-owner";
import { ensureNetworkReview } from "@/lib/ensure-network-review";
import { resolveFleetAccess } from "@/lib/fleet/access";
import { webPrisma } from "@/lib/web-prisma";

export const metadata: Metadata = { robots: { index: false, follow: false } };
const humanize = (value: string) =>
  value
    .toLowerCase()
    .replaceAll("_", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());

export default async function NetworkStatusPage() {
  const context = await webContext();
  if (!context) redirect("/login");
  if (context.account.accountType !== "NETWORK") redirect("/welcome");
  if (context.account.onboardingStatus !== "COMPLETED")
    redirect("/onboarding/network");
  const organization =
    context.organization ?? (await ensureNetworkReview(context.account));
  const access = await resolveFleetAccess();
  const membership = await webPrisma.fleetMembership.findUnique({
    where: { accountId: context.account.id },
    include: { organization: true },
  });
  const reviews = await webPrisma.verificationRequest.findMany({
    where: { organizationId: { in: [organization.id, ...(membership ? [membership.organizationId] : [])] } },
    orderBy: { requestedAt: "desc" },
    select: { id: true, organizationId: true, status: true, notes: true },
  });
  const followUps = reviews.filter((review, index) =>
    reviews.findIndex((item) => item.organizationId === review.organizationId) === index &&
    ["NEEDS_INFORMATION", "REJECTED"].includes(review.status));
  const saved = context.account.onboardingData;
  const application =
    saved && typeof saved === "object" && !Array.isArray(saved)
      ? (saved as Record<string, unknown>)
      : {};
  const approved = organization.verificationStatus === "VERIFIED";
  const role = String(application.role ?? "NETWORK");
  const legacy = role === "DRIVER" || role === "VEHICLE_OWNER";
  return (
    <CustomerShell
      accountType="NETWORK"
      fleetAccess={access.ok}
      email={context.email}
    >
      <div className="client-workspace">
        <div className="ws-page-heading">
          <div>
            <p className="ws-eyebrow">Your next step with OORO</p>
            <h1>
              {access.ok
                ? "Your fleet workspace is ready."
                : approved
                  ? "Network review complete."
                  : "Your application status."}
            </h1>
            <p>
              Application review and fleet workspace access are shown
              separately.
            </p>
          </div>
          <WorkspaceButton href={access.ok ? "/fleet" : "/contact"}>
            {access.ok ? "Open fleet workspace" : "Contact OORO"}
            <ArrowRight size={16} aria-hidden="true" />
          </WorkspaceButton>
        </div>
        <div className="ws-main-grid">
          <div className="ws-column">
            <WorkspacePanel title="Review and access">
              <div className="ws-panel-body">
                <dl className="ws-detail-list">
                  <div>
                    <dt>Network review</dt>
                    <dd>
                      <WorkspaceBadge
                        tone={
                          approved
                            ? "good"
                            : organization.verificationStatus === "REJECTED"
                              ? "bad"
                              : "warning"
                        }
                      >
                        {humanize(organization.verificationStatus)}
                      </WorkspaceBadge>
                    </dd>
                  </div>
                  {membership && <div>
                    <dt>Fleet review</dt>
                    <dd><WorkspaceBadge tone={membership.organization.verificationStatus === "VERIFIED" ? "good" : membership.organization.verificationStatus === "REJECTED" ? "bad" : "warning"}>
                      {humanize(membership.organization.verificationStatus)}
                    </WorkspaceBadge></dd>
                  </div>}
                  <div>
                    <dt>Fleet workspace</dt>
                    <dd>
                      <WorkspaceBadge tone={access.ok ? "good" : "neutral"}>
                        {access.ok ? "Available" : "Not available yet"}
                      </WorkspaceBadge>
                    </dd>
                  </div>
                </dl>
                {followUps.map((review) => <div key={review.id} className="ws-policy">
                  <div><h3>{review.organizationId === organization.id ? "Network" : "Fleet"} review feedback</h3>
                    <p>{review.notes || "Contact OORO for the information needed to continue your review."}</p>
                  </div>
                </div>)}
                {followUps.length > 0 && !legacy && <WorkspaceButton href="/onboarding/network">Update application</WorkspaceButton>}
                <p className="ws-form-help">
                  {access.ok
                    ? "Your fleet organisation and owner or manager membership meet the current access requirements."
                    : access.message}
                </p>
                {!access.ok && (
                  <p className="ws-form-help">
                    Completing Network review does not by itself activate
                    vehicles, pair screens or grant fleet access. Contact OORO
                    if you need help with the remaining requirements.
                  </p>
                )}
              </div>
            </WorkspacePanel>
            <WorkspacePanel title="Your submitted details">
              <div className="ws-panel-body">
                <dl className="ws-detail-list">
                  {[
                    ["Fleet or owner", application.name],
                    ["Vehicle type", application.vehicleType],
                    ["City", application.city],
                    ["Operating areas", application.operatingAreas],
                    ["Vehicle count", application.fleetSize],
                    ["Application role", humanize(role)],
                  ].map(([label, value]) => (
                    <div key={String(label)}>
                      <dt>{String(label)}</dt>
                      <dd>{String(value || "Not provided")}</dd>
                    </div>
                  ))}
                </dl>
                {legacy && (
                  <p className="ws-form-help">
                    Your existing {humanize(role).toLowerCase()} application and
                    stored role are unchanged. New Network signup is for vehicle
                    owners. Contact OORO for help with your existing
                    application.
                  </p>
                )}
              </div>
            </WorkspacePanel>
          </div>
          <aside className="ws-column">
            <WorkspacePanel title="What happens next">
              <ol className="ws-guide">
                {[
                  [
                    "Application recorded",
                    "Your saved application can be reviewed by OORO.",
                  ],
                  [
                    "Network review",
                    "The actual review status is shown alongside your details.",
                  ],
                  [
                    "Fleet eligibility",
                    "Fleet verification and active owner or manager membership determine workspace access.",
                  ],
                ].map(([title, copy], index) => (
                  <li key={title}>
                    <span className="ws-guide-number">0{index + 1}</span>
                    <div>
                      <h3>{title}</h3>
                      <p>{copy}</p>
                    </div>
                  </li>
                ))}
              </ol>
              <div className="ws-policy">
                <ShieldCheck size={14} aria-hidden="true" />
                Vehicle participation and installation are confirmed separately.
                No review or activation time is promised.
              </div>
            </WorkspacePanel>
          </aside>
        </div>
      </div>
    </CustomerShell>
  );
}
