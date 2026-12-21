import { redirect } from "next/navigation";
import { FleetWorkspace } from "@/components/app/fleet-workspace";
import { webContext } from "@/lib/web-owner";
import { resolveFleetAccess } from "@/lib/fleet/access";

export const dynamic = "force-dynamic";

export default async function FleetPage() {
  const context = await webContext();
  if (!context) redirect("/login?next=%2Ffleet");
  if (context.account.accountType !== "NETWORK") redirect("/dashboard");
  const access = await resolveFleetAccess();
  if (access.ok) return <FleetWorkspace />;
  return <main className="mx-auto max-w-2xl rounded-xl border border-neutral-200 bg-white p-6 sm:p-9"><p className="app-eyebrow">OORO / FLEET ACCESS</p><h1 className="mt-3 text-3xl font-medium">Fleet access needs verification.</h1><p className="mt-4 text-sm leading-6 text-neutral-600">{access.message}</p><a href="/network/status" className="mt-6 inline-flex min-h-11 items-center rounded-lg bg-black px-5 text-sm text-white">View network application</a></main>;
}
