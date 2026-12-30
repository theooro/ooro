import { requireAdminPermission } from "@/lib/auth/backend-session";
import { FleetRequestReview } from "./view";
export default async function FleetRequestsPage() { await requireAdminPermission("operations:write", { refreshSession: false }); return <FleetRequestReview />; }
