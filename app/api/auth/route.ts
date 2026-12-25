import { NextResponse } from "next/server";
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { Prisma } from "@prisma/client";
import { WEB_SESSION_COOKIE } from "@/lib/auth/session";
import { testUsers } from "@/lib/auth/test-users";
import { webPrisma } from "@/lib/web-prisma";
import { normalizeIndianPhone } from "@/apps/api/src/domain/phone";
import { isPublicAccountType } from "@/apps/api/src/domain/web-account";

function hashPassword(password: string) { const salt = randomBytes(16).toString("hex"); return salt + ":" + scryptSync(password, salt, 64).toString("hex"); }
function verifyPassword(password: string, stored: string) {
  const [salt, digest] = stored.split(":"); if (!salt || !digest) return false;
  const expected = Buffer.from(digest, "hex"); const actual = scryptSync(password, salt, 64);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");
const currentToken = (request: Request) => request.headers.get("cookie")?.split(";").map(value => value.trim()).find(value => value.startsWith(WEB_SESSION_COOKIE + "="))?.slice(WEB_SESSION_COOKIE.length + 1);
function unavailable(operation: string, error: unknown) {
  console.error("Web auth database operation failed", { operation, prismaCode: error instanceof Prisma.PrismaClientKnownRequestError ? error.code : "UNKNOWN" });
  return NextResponse.json({ error: "AUTH_STORE_UNAVAILABLE" }, { status: 503 });
}
const cookieOptions = { httpOnly: true, sameSite: "lax" as const, secure: process.env.NODE_ENV === "production", path: "/" };
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const email = String(body?.email || "").trim().toLowerCase();
  const password = String(body?.password || "");
  const accountType = String(body?.accountType || "").trim().toUpperCase();
  const name = String(body?.name || "").trim();
  const phone = normalizeIndianPhone(String(body?.phone || ""));
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 8 || password.length > 1024) return NextResponse.json({ error: "Enter a valid email and password of at least 8 characters." }, { status: 400 });
  if (accountType && (!isPublicAccountType(accountType) || !name)) return NextResponse.json({ error: "Choose a valid account type and enter your name." }, { status: 400 });
  if (accountType && !phone) return NextResponse.json({ error: "Enter a valid phone number." }, { status: 422 });
  const token = randomBytes(32).toString("hex");
  try {
    // Credential verification does not hold a database transaction open during scrypt.
    let account = !accountType ? await webPrisma.webAccount.findUnique({ where: { email } }) : null;
    const developmentUser = process.env.NODE_ENV !== "production" ? testUsers.find(user => user.email === email && user.password === password) : undefined;
    if (!accountType && !(account && verifyPassword(password, account.passwordHash)) && !developmentUser) return NextResponse.json({ error: "Invalid email or password" }, { status: 401 });
    const passwordHash = accountType || (!account && developmentUser) ? hashPassword(password) : undefined;
    account = await webPrisma.$transaction(async tx => {
      const resolved = accountType
        ? await tx.webAccount.create({ data: { email, passwordHash: passwordHash!, name, accountType, phone } })
        : account ?? await tx.webAccount.upsert({ where: { email }, create: { email, passwordHash: passwordHash!, name: developmentUser!.name, accountType: developmentUser!.role }, update: {} });
      await tx.webSession.create({ data: { tokenHash: tokenHash(token), ownerEmail: email, expiresAt: new Date(Date.now() + 30 * 86400000) } });
      const previous = currentToken(request);
      if (previous) await tx.webSession.deleteMany({ where: { tokenHash: tokenHash(previous) } });
      return resolved;
    });
    const response = NextResponse.json({ ok: true, user: { email, name: account.name, accountType: account.accountType } }, { headers: { "cache-control": "no-store" } });
    response.cookies.set(WEB_SESSION_COOKIE, token, { ...cookieOptions, maxAge: 30 * 86400 });
    return response;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return NextResponse.json({ error: "An account with this email already exists" }, { status: 409 });
    return unavailable("create account/session", error);
  }
}
export async function DELETE(request: Request) {
  const token = currentToken(request);
  if (token) try { await webPrisma.webSession.deleteMany({ where: { tokenHash: tokenHash(token) } }); } catch (error) { return unavailable("revoke session", error); }
  const response = NextResponse.json({ ok: true }, { headers: { "cache-control": "no-store" } });
  response.cookies.set(WEB_SESSION_COOKIE, "", { ...cookieOptions, expires: new Date(0) });
  return response;
}
