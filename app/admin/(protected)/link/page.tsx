import { LinkDashboard } from "@/components/admin/link-dashboard";
import { requireAdminPermission } from "@/lib/auth/backend-session";

export default async function LinkPage() {
  await requireAdminPermission("link:read");
  return <LinkDashboard />;
}
