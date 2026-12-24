import { Dashboard } from "@/components/app/dashboard";
import { redirect } from "next/navigation";
import { webContext } from "@/lib/web-owner";
import { PartnerDashboard } from "@/components/app/partner-dashboard";
import { webPrisma } from "@/lib/web-prisma";
import { resolveFleetAccess } from "@/lib/fleet/access";
export default async function DashboardPage() {
  const context = await webContext();
  if (!context) redirect("/login");
  if (context.account.onboardingStatus !== "COMPLETED")
    redirect(`/onboarding/${context.account.accountType.toLowerCase()}`);
  if (context.account.accountType === "NETWORK") {
    const access = await resolveFleetAccess();
    if (access.ok) redirect("/fleet");
    return <PartnerDashboard accountType="NETWORK" />;
  }
  if (context.account.accountType === "EXPLORER")
    return <PartnerDashboard accountType="EXPLORER" />;
  if (context.account.accountType === "AGENCY") redirect("/agency");
  if (
    ["BRAND", "BUSINESS"].includes(context.account.accountType) &&
    context.organization?.verificationStatus !== "VERIFIED"
  )
    redirect("/verification");
  const radiusAccess =
    context.account.accountType === "BRAND" &&
    context.organization?.type === "BRAND" &&
    Boolean(
      await webPrisma.smbApplication.findFirst({
        where: {
          accountId: context.account.id,
          organizationId: context.organization.id,
          status: "APPROVED",
        },
        select: { accountId: true },
      }),
    );
  return (
    <Dashboard
      accountType={context.account.accountType}
      organizationName={context.organization?.name}
      verificationStatus={context.organization?.verificationStatus}
      radiusAccess={radiusAccess}
    />
  );
}
