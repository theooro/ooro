import { AgencyDashboard } from "@/components/agency/agency-dashboard";
import { verifiedOrganization } from "@/lib/organization-access";

export default async function AgencyPage() {
  return (
    <AgencyDashboard approved={Boolean(await verifiedOrganization("AGENCY"))} />
  );
}
