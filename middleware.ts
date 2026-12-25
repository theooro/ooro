import { getCity, getLocality } from "@/src/data/seo/locations-registry";
import { verifyAdminEnvelope, verifyHiringEnvelope } from "@/lib/auth/admin-edge";
import { sameOriginRedirect } from "@/lib/auth/same-origin-redirect";
import { isAcceptedAdminRequestOrigin } from "@/lib/auth/request-origin";
import { NextRequest, NextResponse } from "next/server";
import { protectedRoutePrefixes, SESSION_COOKIE, WEB_SESSION_COOKIE } from "@/lib/auth/session";

export async function middleware(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  // Reject unsupported slugs before streaming can commit a 200 response.
  const location = /^\/(advertising|ads-in)\/([^/]+)(?:\/([^/]+))?\/?$/.exec(pathname);
  if (location) {
    const [, section, slug, area] = location;
    const city = getCity(slug);
    if (!city || (section === "ads-in" ? !area || !getLocality(city.slug, area) : !!area)) {
      return new NextResponse("Location not found", { status: 404, headers: { "X-Robots-Tag": "noindex" } });
    }
  }
  const browserMutation = pathname === "/api/auth" || (pathname.startsWith("/api/") && (request.cookies.has(WEB_SESSION_COOKIE) || request.cookies.has(SESSION_COOKIE)));
  const adminApi = pathname.startsWith("/api/admin/") || pathname.startsWith("/api/auth/admin/");
  if ((browserMutation || adminApi || pathname.startsWith("/api/auth/hr/")) && !["GET", "HEAD", "OPTIONS"].includes(request.method)) {
    const sameOrigin = isAcceptedAdminRequestOrigin({
      origin: request.headers.get("origin"),
      referer: request.headers.get("referer"),
      host: request.headers.get("host"),
      forwardedHost: request.headers.get("x-forwarded-host"),
      requestOrigin: request.nextUrl.origin,
    });
    if (!sameOrigin) return NextResponse.json({ error: { code: "CSRF_REJECTED", message: "Request origin was not accepted" } }, { status: 403 });
  }
  if (pathname === "/hr") {
    const access = await verifyHiringEnvelope(request.cookies.get(SESSION_COOKIE)?.value);
    if (access === "allowed") return NextResponse.next();
    if (access === "unavailable") return new NextResponse("Hiring authentication is unavailable. Please retry.", { status: 503, headers: { "cache-control": "no-store" } });
    if (access === "anonymous" && request.cookies.has(SESSION_COOKIE)) return sameOriginRedirect("/api/auth/hr/resume", request);
    return sameOriginRedirect(access === "forbidden" ? "/unauthorized" : "/hr/login", request);
  }
  if (pathname === "/admin/login" || pathname === "/admin/reset-password" || pathname === "/admin/setup-password" || pathname === "/admin/accept-invite") return NextResponse.next();
  if (pathname === "/admin" || pathname.startsWith("/admin/")) {
    const access = await verifyAdminEnvelope(request.cookies.get(SESSION_COOKIE)?.value);
    if (access === "allowed") return NextResponse.next();
    // A previously issued access token may expire while the refresh session remains valid.
    // Resume through a Node route handler (which may securely rotate the HttpOnly cookie).
    if (access === "anonymous" && request.cookies.has(SESSION_COOKIE)) {
      const next = pathname + request.nextUrl.search;
      return sameOriginRedirect(`/api/auth/admin/resume?${new URLSearchParams({ next })}`, request);
    }
    if (access === "unavailable") return new NextResponse("Admin authentication service unavailable. Please retry.", { status:503, headers:{"cache-control":"no-store"} });
    const destination = access === "forbidden" ? "/unauthorized" : `/admin/login?${new URLSearchParams({ next: pathname + request.nextUrl.search })}`;
    return sameOriginRedirect(destination, request);
  }
  const protectedRoute = protectedRoutePrefixes.some(prefix => pathname === prefix || pathname.startsWith(`${prefix}/`));
  if (!protectedRoute || request.cookies.has(SESSION_COOKIE) || request.cookies.has(WEB_SESSION_COOKIE)) return NextResponse.next();
  const loginPath = pathname === "/admin" || pathname.startsWith("/admin/") ? "/admin/login" : "/login";
  return sameOriginRedirect(`${loginPath}?${new URLSearchParams({ next: pathname + request.nextUrl.search })}`, request);
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|api).*)", "/api/:path*"] };
