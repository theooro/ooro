import { NextResponse } from "next/server";
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { Prisma } from "@prisma/client";
import { WEB_SESSION_COOKIE } from "@/lib/auth/session";
import { webPrisma } from "@/lib/web-prisma";
import { normalizeIndianPhone } from "@/apps/api/src/domain/phone";
import { isPublicAccountType } from "@/apps/api/src/domain/web-account";

function hashPassword(password: string) { const salt = randomBytes(16).toString("hex"); return `${salt}:${scryptSync(password, salt, 64).toString("hex")}`; }
function verifyPassword(password: string, stored: string) { const [salt, digest] = stored.split(":"); if (!salt || !digest) return false; const expected = Buffer.from(digest, "hex"); const actual = scryptSync(password, salt, 64); return expected.length === actual.length && timingSafeEqual(expected, actual); }

function isUniqueViolation(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

function logDatabaseFailure(operation: string, error: unknown) {
  console.error("Web auth database operation failed", {
    operation,
    prismaCode: error instanceof Prisma.PrismaClientKnownRequestError ? error.code : "UNKNOWN",
    errorClass: error instanceof Error ? error.constructor.name : "UnknownError",
  });
}

function unavailableResponse(operation: string, error: unknown) {
  logDatabaseFailure(operation, error);
  return NextResponse.json({ error: "AUTH_STORE_UNAVAILABLE" }, { status: 503 });
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const email = String(body?.email || "").trim().toLowerCase();
  const password = String(body?.password || "");
  const accountType = String(body?.accountType || "").trim().toUpperCase();
  const name = String(body?.name || "").trim();
  const phone = String(body?.phone || "");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 8) return NextResponse.json({ error: "Enter a valid email and password of at least 8 characters." }, { status: 400 });
  let resolvedAccount: { name: string } | null = null;
  if (accountType) {
    if (!isPublicAccountType(accountType) || !name) return NextResponse.json({ error: "Choose a valid account type and enter your name." }, { status: 400 });
    const normalizedPhone = normalizeIndianPhone(phone); if (!normalizedPhone) return NextResponse.json({ error: "Enter a valid phone number." }, { status: 422 });
    try { const created = await webPrisma.webAccount.create({ data: { email, passwordHash: hashPassword(password), name, accountType, phone: normalizedPhone } }); resolvedAccount = created; }
    catch (error) { if (isUniqueViolation(error)) return NextResponse.json({ error: "An account with this email already exists" }, { status: 409 }); return unavailableResponse("webAccount.create", error); }
  } else {
    let account;
    try { account = await webPrisma.webAccount.findUnique({ where: { email } }); }
    catch (error) { return unavailableResponse("webAccount.findUnique", error); }
    if (!account || !verifyPassword(password, account.passwordHash)) return NextResponse.json({ error: "Invalid email or password" }, { status: 401 });
    resolvedAccount = account;
  }
  const token = randomBytes(32).toString("hex");
  try { await webPrisma.webSession.create({ data: { tokenHash: createHash("sha256").update(token).digest("hex"), ownerEmail: email, expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) } }); }
  catch (error) { return unavailableResponse("webSession.create", error); }
  const response = NextResponse.json({ ok: true, user: { email, name: resolvedAccount?.name ?? name, accountType: accountType || undefined } });
  response.cookies.set(WEB_SESSION_COOKIE, token, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 30 });
  return response;
}

export async function DELETE(request: Request) { const raw = request.headers.get("cookie")?.split(";").map(value => value.trim()).find(value => value.startsWith(`${WEB_SESSION_COOKIE}=`))?.slice(WEB_SESSION_COOKIE.length + 1); if (raw) { try { await webPrisma.webSession.deleteMany({ where: { tokenHash: createHash("sha256").update(raw).digest("hex") } }); } catch (error) { return unavailableResponse("webSession.deleteMany", error); } } const response = NextResponse.json({ ok: true }); response.cookies.set(WEB_SESSION_COOKIE, "", { httpOnly: true, expires: new Date(0), path: "/" }); return response; }
