import { redirect } from "next/navigation";
import { webContext } from "@/lib/web-owner";
import type { Metadata } from "next";
import { ensureBusinessReview } from "@/lib/ensure-business-review";
import { verifiedOrganization } from "@/lib/organization-access";
import { resolveFleetAccess } from "@/lib/fleet/access";
import { clientDestination } from "@/lib/client-destination";
import { safeWebReturnPath } from "@/lib/auth/safe-web-return";
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function WelcomePage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const context = await webContext();
  if (!context) redirect("/login");
  const next = (await searchParams).next;
  const go = (fallback: string) =>
    redirect(clientDestination(next, fallback, context.account.accountType));
  if (context.account.onboardingStatus !== "COMPLETED") {
    const kind = context.account.accountType.toLowerCase();
    redirect(
      `/onboarding/${kind}${next ? `?next=${encodeURIComponent(safeWebReturnPath(next))}` : ""}`,
    );
  }
  if (context.account.accountType === "AGENCY") {
    if (!(await verifiedOrganization("AGENCY"))) redirect("/agency");
    go("/agency");
  }
  if (context.account.accountType === "NETWORK") {
    const access = await resolveFleetAccess();
    if (!access.ok) redirect("/network/status");
    go("/fleet");
  }
  if (context.account.accountType === "EXPLORER") go("/dashboard");
  if (context.account.accountType === "BUSINESS") {
    const organization =
      context.organization ?? (await ensureBusinessReview(context.account));
    if (organization.verificationStatus !== "VERIFIED")
      redirect("/verification");
    go("/dashboard");
  }
  if (
    context.account.accountType === "BRAND" &&
    context.organization?.verificationStatus !== "VERIFIED"
  )
    redirect("/verification");
  go("/dashboard");
}
