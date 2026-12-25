import type { Metadata } from "next";
import { CustomerShell } from "@/components/app/customer-shell";
import { resolveFleetAccess } from "@/lib/fleet/access";
import { verifiedOrganization } from "@/lib/organization-access";
import { webContext } from "@/lib/web-owner";
import { redirect } from "next/navigation";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const context = await webContext();
  if (!context) redirect("/login");
  const { account, organization } = context;
  const type = account.accountType;
  const fleetAccess = type === "NETWORK" && (await resolveFleetAccess()).ok;
  const agencyAccess =
    type === "AGENCY" && Boolean(await verifiedOrganization("AGENCY"));
  return (
    <CustomerShell
      accountType={type}
      fleetAccess={fleetAccess}
      agencyAccess={agencyAccess}
      advertiserAccess={
        organization?.type === type &&
        organization.verificationStatus === "VERIFIED"
      }
      email={context.email}
    >
      {children}
    </CustomerShell>
  );
}
