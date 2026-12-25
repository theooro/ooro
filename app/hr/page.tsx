import { redirect } from "next/navigation";
import { AdminStepUp } from "@/components/admin/admin-step-up";
import { HrWorkspace } from "@/components/hiring/hr-workspace";
import { AdminAuthError, getAuthenticatedHiringHr } from "@/lib/auth/backend-session";
export const dynamic = "force-dynamic";
export const metadata = { title: "Hiring workspace — OORO", robots: { index: false, follow: false } };
export default async function HrPage() {
  try { await getAuthenticatedHiringHr({ refreshSession: false }); }
  catch (error) { if (error instanceof AdminAuthError) redirect(error.status === 401 ? "/hr/login" : "/unauthorized"); throw error; }
  return <main className="min-h-screen bg-[#f3f3ef] px-5 py-10 text-[#111611] sm:py-16"><div className="mx-auto max-w-5xl"><div><p className="text-xs font-semibold uppercase tracking-[.18em] text-[#53640f]">OORO / Hiring</p><h1 className="mt-3 text-4xl font-semibold tracking-tight">Private hiring workspace</h1></div><p className="mt-4 max-w-3xl text-sm leading-6 text-neutral-600">Applicant information and private resume downloads are restricted to explicitly provisioned HR accounts. Access actions are recorded without resume content.</p><HrWorkspace /><AdminStepUp /></div></main>;
}
