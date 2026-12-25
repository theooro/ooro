import { webPrisma } from "@/lib/web-prisma";
import { NextResponse } from "next/server";
import { webContext } from "@/lib/web-owner";
import { normalizeIndianPhone } from "@/apps/api/src/domain/phone";
import { normalizeWebsite } from "@/apps/api/src/domain/website";
import { ApplicationError, submitApplication } from "./submit-application";
export function organizationHandler(type: "BRAND" | "BUSINESS" | "AGENCY" | "NETWORK") {
  return async (request: Request) => {
    const context = await webContext();
    if (!context) return NextResponse.json({ error: { message: "Sign in before continuing" } }, { status: 401 });
    if (context.account.accountType !== type) return NextResponse.json({ error: { message: "This onboarding flow is not available for this account" } }, { status: 403 });
    try {
      const body = await request.json().catch(() => null) as Record<string, unknown> | null;
      const text = (key: string, fallback = "") => String(body?.[key] ?? fallback).trim().slice(0, 4000);
      if (type === "BUSINESS" && [1, 2].includes(Number(body?.step))) {
        const step = Number(body?.step);
        const safe = Object.fromEntries(["businessName", "category", "website", "social", "city", "address"].filter(key => typeof body?.[key] === "string").map(key => [key, text(key)]));
        await webPrisma.$transaction(async tx => {
          await tx.$queryRaw`SELECT "id" FROM "WebAccount" WHERE "id" = ${context.account.id}::uuid FOR UPDATE`;
          const current = await tx.webAccount.findUniqueOrThrow({ where: { id: context.account.id } });
          if (current.onboardingStatus === "COMPLETED") throw new ApplicationError(409, "Your application is already submitted. Check its review status.");
          const previous = current.onboardingData && typeof current.onboardingData === "object" && !Array.isArray(current.onboardingData) ? current.onboardingData : {};
          await tx.webAccount.update({ where: { id: current.id }, data: { onboardingStatus: "IN_PROGRESS", onboardingStep: step, onboardingData: { ...previous, ...safe } } });
        });
        return NextResponse.json({ data: { status: "IN_PROGRESS", step } });
      }
      const optionalNumber=(key:string)=>text(key)!==""&&Number.isFinite(Number(text(key)))&&Number(text(key))>=0?Number(text(key)):undefined;
      const phone = normalizeIndianPhone(text("phone", context.account.phone ?? ""));
      const website = normalizeWebsite(text("website"));
      if (text("website") && website === null) throw new ApplicationError(422, "Enter a valid website.");
      const nameKey = type === "BRAND" ? "companyName" : type === "AGENCY" ? "agencyName" : type === "BUSINESS" ? "businessName" : "name";
      const name = text(nameKey, type === "NETWORK" ? context.account.name : "");
      if (name.length < 2) throw new ApplicationError(422, "Enter your organization or fleet name.");
      if (["BRAND", "AGENCY"].includes(type) && (!website || !phone)) throw new ApplicationError(422, "A valid website and phone number are required.");
      if (type === "BRAND" && text("role").length < 2) throw new ApplicationError(422, "Enter your role.");
      const keys = type === "BRAND" ? ["companyName", "website", "industry", "workEmail", "role", "city", "address", "monthlyBudget", "objective", "gstDetails", "notes"] : type === "AGENCY" ? ["agencyName", "website", "companyEmail", "headquarters", "teamSize", "clientCount", "monthlySpendEstimate", "primaryMarkets", "contactRole", "clientCategories", "gstDetails", "notes"] : type === "BUSINESS" ? ["businessName", "category", "website", "social", "city", "address", "notes"] : ["role", "vehicleType", "registration", "city", "operatingAreas", "fleetSize", "name", "whatsapp", "operatingDays", "operatingHours", "existingScreens", "notes"];
      const application: Record<string, string | string[] | boolean> = Object.fromEntries(keys.map(key => [key, text(key)]));
      application[nameKey] = name;
      if (type !== "NETWORK") application.website = website || "";
      if (type === "BUSINESS") {
        const goals = Array.isArray(body?.goals) ? body.goals.map(String).filter(Boolean).slice(0, 10) : [];
        if (!text("category") || text("city").length < 2 || text("address").length < 2 || !goals.length) throw new ApplicationError(422, "Complete your business, location and advertising goal details.");
        application.goals = goals;
      }
      if (type === "NETWORK") {
        if (!phone || !["DRIVER", "VEHICLE_OWNER", "FLEET_OPERATOR"].includes(text("role")) || !text("vehicleType") || !text("city") || !text("operatingAreas") || (text("role") !== "FLEET_OPERATOR" && !text("registration"))) throw new ApplicationError(422, "Complete your network application details, including a valid phone number.");
        if (text("role") === "FLEET_OPERATOR" && (!/^\d+$/.test(text("fleetSize")) || Number(text("fleetSize")) < 1 || Number(text("fleetSize")) > 100000)) throw new ApplicationError(422, "Enter a valid number of vehicles.");
        if ([true, false, "yes", "no"].includes(body?.screenInstallation as string | boolean)) application.screenInstallation = body?.screenInstallation === true || body?.screenInstallation === "yes";
      }
      const organization = await submitApplication({ accountId: context.account.id, type, name, application, website: website || undefined, phone: phone || undefined, ...(type === "AGENCY" ? { agency: { headquarters: text("headquarters") || undefined, teamSize: text("teamSize") || undefined, primaryMarkets: text("primaryMarkets") || undefined, clientCategories: text("clientCategories") || undefined, gstDetails: text("gstDetails") || undefined, clientCount: optionalNumber("clientCount"), monthlySpendEstimate: optionalNumber("monthlySpendEstimate") } } : {}) });
      return NextResponse.json({ data: { organizationId: organization.id, verificationStatus: organization.verificationStatus, ...(type === "AGENCY" ? { applicationStatus: "APPLICATION_RECEIVED" } : {}), ...(type === "BRAND" ? { companyEmailVerification: false } : {}), ...(type === "NETWORK" ? { reviewStatus: organization.verificationStatus } : {}), next: type === "NETWORK" ? "/network/status" : "/verification" } }, { status: ["BRAND", "AGENCY"].includes(type) ? 201 : 200, headers: { "cache-control": "no-store" } });
    } catch (error) {
      if (error instanceof ApplicationError) return NextResponse.json({ error: { message: error.message } }, { status: error.status });
      console.error("Onboarding application failed", { type, errorClass: error instanceof Error ? error.constructor.name : "Unknown" });
      return NextResponse.json({ error: { message: "Unable to save your application. Check status before retrying." } }, { status: 503 });
    }
  };
}
