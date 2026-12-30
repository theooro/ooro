import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { webContext } from "@/lib/web-owner";
import { webPrisma } from "@/lib/web-prisma";
import { isAcceptedAdminRequestOrigin } from "@/lib/auth/request-origin";
import { fleetRequestKinds } from "@/lib/fleet-request-policy";

async function fleetOwner() {
  const context = await webContext();
  if (!context) return null;
  const data = context.account.onboardingData;
  if (context.account.accountType !== "NETWORK" || context.organization?.type !== "NETWORK" || context.organization.verificationStatus !== "VERIFIED" || context.membership?.role !== "OWNER" || !data || typeof data !== "object" || Array.isArray(data) || data.role !== "FLEET_OPERATOR") return false;
  return { organizationId: context.organization.id, accountId: context.account.id };
}
const originAllowed = (request: Request) => isAcceptedAdminRequestOrigin({ origin: request.headers.get("origin"), referer: request.headers.get("referer"), host: request.headers.get("host"), forwardedHost: request.headers.get("x-forwarded-host"), requestOrigin: request.url });
const unauthorized = (actor: null | false) => NextResponse.json({ error: { message: actor === null ? "Sign in to continue." : "A verified fleet owner account is required." } }, { status: actor === null ? 401 : 403 });
export async function GET() {
  try { const actor = await fleetOwner(); if (!actor) return unauthorized(actor); const data = await webPrisma.fleetRequest.findMany({ where: { organizationId: actor.organizationId }, select: { id: true, kind: true, subject: true, description: true, status: true, createdAt: true, updatedAt: true, history: { select: { fromStatus: true, toStatus: true, createdAt: true }, orderBy: { createdAt: "asc" } } }, orderBy: { createdAt: "desc" }, take: 100 }); return NextResponse.json({ data }, { headers: { "cache-control": "no-store" } }); } catch { return NextResponse.json({ error: { message: "Requests are unavailable." } }, { status: 503 }); }
}
export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ error: { message: "Request origin was not accepted." } }, { status: 403 });
  try { const actor = await fleetOwner(); if (!actor) return unauthorized(actor); const parsed = z.object({ kind: z.enum(fleetRequestKinds), subject: z.string().trim().min(3).max(120), description: z.string().trim().min(10).max(1000) }).safeParse(await request.json().catch(() => null)); if (!parsed.success) return NextResponse.json({ error: { message: "Choose a request type and provide a subject and description." } }, { status: 422 }); const { kind, subject, description } = parsed.data; const data = await webPrisma.fleetRequest.create({ data: { organizationId: actor.organizationId, submittedById: actor.accountId, kind, subject, subjectKey: subject.toLocaleLowerCase("en-IN").replace(/\s+/g, " "), description, history: { create: { fromStatus: null, toStatus: "SUBMITTED", actorId: actor.accountId, actorRole: "FLEET_OWNER" } } }, select: { id: true, status: true } }); return NextResponse.json({ data }, { status: 201 }); } catch (error) { if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return NextResponse.json({ error: { message: "An open request for this subject already exists." } }, { status: 409 }); return NextResponse.json({ error: { message: "Unable to submit request." } }, { status: 503 }); }
}
