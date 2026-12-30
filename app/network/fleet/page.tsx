import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { webContext } from "@/lib/web-owner";
import { FleetOverview } from "./view";

export const metadata: Metadata = { title: "Fleet overview | OORO", robots: { index: false, follow: false } };
export default async function FleetPage() {
  const context = await webContext();
  if (!context) redirect("/login");
  if (context.account.accountType !== "NETWORK" || context.organization?.type !== "NETWORK" || context.organization.verificationStatus !== "VERIFIED" || context.membership?.role !== "OWNER" || !context.account.onboardingData || typeof context.account.onboardingData !== "object" || Array.isArray(context.account.onboardingData) || context.account.onboardingData.role !== "FLEET_OPERATOR") redirect("/unauthorized");
  return <FleetOverview />;
}
