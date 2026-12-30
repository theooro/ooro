import { PageHeader } from "@/components/app/app-ui";
import { DriverRegistrationQueue } from "@/components/admin/driver-registration-queue";
import { VehicleChangeRequests } from "@/components/admin/vehicle-change-requests";
import { getAuthenticatedAdmin } from "@/lib/auth/backend-session";

export default async function AdminDriversPage() {
  const admin = await getAuthenticatedAdmin({ refreshSession: false });
  return <div className="space-y-8"><PageHeader eyebrow="Operations / Drivers" title="Driver registrations" description="Add driver profiles and review onboarding, identity documents, vehicle readiness, agreements, and activation decisions."/><VehicleChangeRequests canDecide={admin?.role === "ADMIN" || admin?.role === "SUPER_ADMIN"} /><DriverRegistrationQueue canCreate={admin.role === "SUPER_ADMIN"} canReview={["ADMIN", "SUPER_ADMIN", "OPERATIONS"].includes(admin.role)} canApproveVehicles={admin.role === "ADMIN" || admin.role === "SUPER_ADMIN"}/></div>;
}
