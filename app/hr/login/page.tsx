import { redirect } from "next/navigation";
import { AdminAuthForm } from "@/components/auth/admin-auth-form";
import { AdminAuthError, getAuthenticatedHiringHr } from "@/lib/auth/backend-session";
export const dynamic = "force-dynamic";
export const metadata = { title: "Hiring sign in — OORO", robots: { index: false, follow: false } };
export default async function HrLoginPage() {
  try { await getAuthenticatedHiringHr({ refreshSession: false }); redirect("/hr"); }
  catch (error) { if (!(error instanceof AdminAuthError)) throw error; if (error.status === 403) redirect("/unauthorized"); }
  return <main className="flex min-h-screen items-center justify-center bg-[#0b0e0c] px-5 py-12 text-white"><section className="w-full max-w-md rounded-xl border border-white/10 bg-[#111411] p-7 sm:p-9"><p className="text-xs font-semibold uppercase tracking-[.2em] text-[#dfff00]">OORO / Hiring</p><h1 className="mt-4 text-4xl font-semibold tracking-tight">Reviewer access.</h1><p className="mt-4 text-sm leading-6 text-neutral-400">Sign in with an explicitly provisioned hiring account.</p><div className="mt-8 rounded-xl bg-white p-5 text-neutral-900"><AdminAuthForm hiring /></div></section></main>;
}
