"use client";

import { ArrowRight, Compass, FileText, MapPin } from "lucide-react";
import { WorkspaceRouteArt } from "./workspace-route-art";
import { WorkspaceButton, WorkspaceLink, WorkspacePanel } from "./workspace-ui";

export function PartnerDashboard({
  accountType,
}: {
  accountType: "NETWORK" | "EXPLORER";
}) {
  const network = accountType === "NETWORK";
  return (
    <div className="client-workspace">
      <div className="ws-page-heading">
        <div>
          <p className="ws-eyebrow">
            {network
              ? "Your next step with OORO"
              : "A little closer to your city"}
          </p>
          <h1>{network ? "Your network application" : "Discover OORO"}</h1>
          <p>
            {network
              ? "Review and fleet access are separate. Check your saved application status."
              : "Explore the network. Learn how advertising moves through Bengaluru."}
          </p>
        </div>
      </div>
      <section className="ws-hero" aria-labelledby="partner-welcome">
        <div className="ws-hero-copy">
          <p className="ws-eyebrow">
            {network
              ? "For people who own vehicles"
              : "Explore at your own pace"}
          </p>
          <h2 id="partner-welcome">
            {network
              ? "A clear path to your fleet."
              : "Your city. A new perspective."}
          </h2>
          <p>
            {network
              ? "Your application is the first step. Fleet access follows verified organisation and membership eligibility."
              : "See how passenger-facing screens bring brands into everyday journeys. Start with the places you know."}
          </p>
          <WorkspaceButton href={network ? "/network/status" : "/locations"}>
            {network ? "View application status" : "Explore Bengaluru"}
            <ArrowRight size={16} aria-hidden="true" />
          </WorkspaceButton>
        </div>
        <WorkspaceRouteArt />
      </section>
      <div className="ws-main-grid">
        <WorkspacePanel
          title={network ? "What happens next" : "Find your starting point"}
        >
          <ol className="ws-guide">
            {(network
              ? [
                  [
                    "Your application",
                    "See the actual review status and any information requested by OORO.",
                  ],
                  [
                    "Fleet eligibility",
                    "A verified FLEET organisation and active owner or manager membership are needed.",
                  ],
                  [
                    "Your workspace",
                    "Eligible owners can manage their assigned vehicles and operations requests.",
                  ],
                ]
              : [
                  [
                    "Explore coverage",
                    "Learn about Bengaluru areas and how availability is confirmed.",
                  ],
                  [
                    "Understand the experience",
                    "See how OORO’s passenger-facing advertising works.",
                  ],
                  [
                    "Ask a question",
                    "Talk to OORO if you want to learn more or need help choosing your next step.",
                  ],
                ]
            ).map(([title, detail], index) => (
              <li key={title}>
                <span className="ws-guide-number">0{index + 1}</span>
                <div>
                  <h3>{title}</h3>
                  <p>{detail}</p>
                </div>
              </li>
            ))}
          </ol>
        </WorkspacePanel>
        <aside className="ws-column">
          <WorkspacePanel
            title={network ? "Keep your account in view" : "Keep exploring"}
          >
            <div className="ws-quick-actions">
              <WorkspaceLink
                href={network ? "/network/status" : "/how-it-works"}
              >
                {network ? (
                  <FileText size={17} aria-hidden="true" />
                ) : (
                  <Compass size={17} aria-hidden="true" />
                )}
                {network ? "Application status" : "How it works"}
              </WorkspaceLink>
              {!network && (
                <WorkspaceLink href="/coverage">
                  <MapPin size={17} aria-hidden="true" />
                  Bengaluru coverage
                </WorkspaceLink>
              )}
              <WorkspaceLink href="/contact">Contact OORO</WorkspaceLink>
            </div>
            <div className="ws-policy">
              {network
                ? "Existing driver and vehicle-owner records keep their stored roles. Contact OORO if you need help with your application."
                : "Explorer access does not include advertiser or fleet-owner permissions."}
            </div>
          </WorkspacePanel>
        </aside>
      </div>
    </div>
  );
}
