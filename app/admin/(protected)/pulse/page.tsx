import { notFound, redirect } from "next/navigation";
import { canAdmin } from "@/apps/api/src/domain/admin-auth";
import { AdminAuthError, getAuthenticatedAdmin } from "@/lib/auth/backend-session";
import { PulseDashboard } from "@/components/admin/pulse-dashboard";

export const dynamic = "force-dynamic";

export default async function PulsePage() {
  if (process.env.OORO_PULSE_ENABLED !== "true") notFound();
  try {
    const admin = await getAuthenticatedAdmin({ refreshSession: false });
    if (!canAdmin(admin.role, "pulse:read")) redirect("/unauthorized");
    return <PulseDashboard />;
  } catch (cause) {
    if (cause instanceof AdminAuthError && cause.status === 401) redirect("/admin/login");
    if (cause instanceof AdminAuthError && cause.status === 403) redirect("/unauthorized");
    throw cause;
  }
}
