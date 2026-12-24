import { redirect } from "next/navigation";
import { verifiedOrganization } from "@/lib/organization-access";

export default async function ApprovedAgencyLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  if (!(await verifiedOrganization("AGENCY"))) redirect("/agency");
  return children;
}
