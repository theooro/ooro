import { AuthLayout } from "@/components/auth/auth-layout";
import { AuthForm } from "@/components/auth/auth-form";
import { webOwnerEmail } from "@/lib/web-owner";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { safeWebReturnPath } from "@/lib/auth/safe-web-return";
export const metadata: Metadata = { robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  if (await webOwnerEmail()) {
    const next = (await searchParams).next;
    redirect(
      `/welcome${next ? `?next=${encodeURIComponent(safeWebReturnPath(next))}` : ""}`,
    );
  }
  return (
    <AuthLayout mode="login">
      <AuthForm mode="login" />
    </AuthLayout>
  );
}
