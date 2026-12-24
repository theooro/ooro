import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CustomerShell } from "@/components/app/customer-shell";
import { webContext } from "@/lib/web-owner";
import { verifiedOrganization } from "@/lib/organization-access";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function AgencyLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const context = await webContext();
  if (!context) redirect("/login");
  if (context.account.accountType !== "AGENCY") redirect("/dashboard");
  if (context.account.onboardingStatus !== "COMPLETED")
    redirect("/onboarding/agency");
  return (
    <CustomerShell
      accountType="AGENCY"
      email={context.email}
      agencyAccess={Boolean(await verifiedOrganization("AGENCY"))}
    >
      {children}
    </CustomerShell>
  );
}
