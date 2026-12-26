import { NextResponse } from "next/server";
import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { Prisma } from "@prisma/client";
import { WEB_SESSION_COOKIE } from "@/lib/auth/session";
import { testUsers } from "@/lib/auth/test-users";
import { webPrisma } from "@/lib/web-prisma";
import { normalizeIndianPhone } from "@/apps/api/src/domain/phone";
import { isPublicAccountType } from "@/apps/api/src/domain/web-account";
import { loginAttempt, takeToken } from "@/apps/api/src/domain/rate-limit";
import { ApiError } from "@/apps/api/src/errors";
import { visitorAddress } from "@/lib/auth/visitor";

// Off the request thread, so a flood of guesses cannot stall every other page.
const derive = promisify(scrypt) as (password: string, salt: string, length: number) => Promise<Buffer>;
async function hashPassword(password: string) { const salt = randomBytes(16).toString("hex"); return salt + ":" + (await derive(password, salt, 64)).toString("hex"); }
async function verifyPassword(password: string, stored: string) {
  const [salt, digest] = stored.split(":"); if (!salt || !digest) return false;
  const expected = Buffer.from(digest, "hex"); const actual = await derive(password, salt, 64);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");
const currentToken = (request: Request) => request.headers.get("cookie")?.split(";").map(value => value.trim()).find(value => value.startsWith(WEB_SESSION_COOKIE + "="))?.slice(WEB_SESSION_COOKIE.length + 1);
function unavailable(operation: string, error: unknown) {
  console.error("Web auth database operation failed", { operation, prismaCode: error instanceof Prisma.PrismaClientKnownRequestError ? error.code : "UNKNOWN" });
  return NextResponse.json({ error: "AUTH_STORE_UNAVAILABLE" }, { status: 503 });
}
const cookieOptions = { httpOnly: true, sameSite: "lax" as const, secure: process.env.NODE_ENV === "production", path: "/" };
const tooMany = () => NextResponse.json({ error: "Too many attempts. Please try again later." }, { status: 429 });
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
  const ip = visitorAddress(request.headers);
  try {
    // Signing up is limited per address; signing in is limited by failures, so success costs nothing.
    if (accountType && ip && !await takeToken(webPrisma, `signup:ip:${ip}`, { limit: 10, windowSeconds: 3600, blockSeconds: 3600 })) return tooMany();
    const attempt = accountType ? null : await loginAttempt(webPrisma, `web:${email}`, ip);
    // Credential verification does not hold a database transaction open during scrypt.
    let account = !accountType ? await webPrisma.webAccount.findUnique({ where: { email } }) : null;
    const developmentUser = process.env.NODE_ENV !== "production" ? testUsers.find(user => user.email === email && user.password === password) : undefined;
    if (!accountType && !(account && await verifyPassword(password, account.passwordHash)) && !developmentUser) return NextResponse.json({ error: "Invalid email or password" }, { status: 401 });
    await attempt?.succeeded();
    const passwordHash = accountType || (!account && developmentUser) ? await hashPassword(password) : undefined;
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
    if (error instanceof ApiError && error.statusCode === 429) return tooMany();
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
