import { createRoot } from "react-dom/client";
import { CustomerShell } from "../../components/app/customer-shell";
import { Dashboard } from "../../components/app/dashboard";
import { FleetWorkspace } from "../../components/app/fleet-workspace";
import { PartnerDashboard } from "../../components/app/partner-dashboard";
import { AgencyDashboard } from "../../components/agency/agency-dashboard";
import { AgencyClients } from "../../components/agency/agency-workspace";
import { Campaigns } from "../../components/app/campaigns";
import { BusinessCampaignFlow } from "../../components/app/business-campaign-flow";
import { Settings } from "../../components/app/foundation-pages";
import {
  WorkspaceButton,
  WorkspacePanel,
} from "../../components/app/workspace-ui";

// Local fixture harness only. Not imported by an application route or an authentication handler.
const path = window.location.pathname;
const query = new URLSearchParams(window.location.search);
const type =
  query.get("account") ||
  (path.startsWith("/fleet")
    ? "NETWORK"
    : path.startsWith("/agency")
      ? "AGENCY"
      : "BRAND");
const destinations: Record<string, string> = {
  NETWORK: "/fleet",
  BRAND: "/dashboard",
  BUSINESS: "/dashboard?account=BUSINESS",
  AGENCY: "/agency",
  EXPLORER: "/dashboard?account=EXPLORER",
};
const knownOverview =
  path === "/dashboard" || path === "/fleet" || path === "/agency";
const content =
  path === "/fleet" ? (
    <FleetWorkspace />
  ) : path === "/agency" ? (
    <AgencyDashboard />
  ) : path === "/agency/clients" ? (
    <>
      <div className="ws-page-heading">
        <h1>Your agency clients</h1>
      </div>
      <AgencyClients />
    </>
  ) : path === "/campaigns/new" ? (
    <BusinessCampaignFlow />
  ) : path === "/campaigns" ? (
    <Campaigns />
  ) : path === "/settings" ? (
    <Settings />
  ) : path === "/dashboard" ? (
    type === "EXPLORER" ? (
      <PartnerDashboard accountType="EXPLORER" />
    ) : (
      <Dashboard accountType={type} />
    )
  ) : (
    <WorkspacePanel title="Existing application route">
      <div className="ws-panel-body">
        <p>
          This local test harness covers the dashboard components. This
          destination is served by the existing Next.js application, with its
          own authentication and API requirements.
        </p>
        <WorkspaceButton href={destinations[type] ?? "/dashboard"}>
          Back to overview
        </WorkspaceButton>
      </div>
    </WorkspacePanel>
  );
createRoot(document.getElementById("root")!).render(
  <div className="ws-preview-root">
    <div className="ws-preview-banner">
      <span>
        <strong>LOCAL DEVELOPMENT PREVIEW</strong> Synthetic test data · no live
        accounts or operations
      </span>
      <label>
        View workspace:{" "}
        <select
          aria-label="Preview account type"
          value={type}
          onChange={(event) =>
            window.location.assign(destinations[event.target.value])
          }
        >
          {Object.entries({
            NETWORK: "Fleet owner",
            BRAND: "Brand",
            BUSINESS: "Local business",
            AGENCY: "Agency",
            EXPLORER: "Explorer",
          }).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {knownOverview && (
        <a
          href={`${window.location.pathname}?${new URLSearchParams({ account: type, state: query.get("state") === "empty" ? "populated" : "empty" })}`}
        >
          Try {query.get("state") === "empty" ? "populated" : "empty"} state
        </a>
      )}
    </div>
    <CustomerShell accountType={type} fleetAccess={type === "NETWORK"}>
      {content}
    </CustomerShell>
  </div>,
);
