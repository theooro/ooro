export function safeStaffReturnPath(value: string | null | undefined, scope: "/admin" | "/hr" = "/admin") {
  if (!value || !value.startsWith("/") || value.startsWith("//") || /[\\\u0000-\u001f\u007f]/.test(value)) return scope;
  try {
    const url = new URL(value, "https://theooro.com");
    const excluded = ["/admin/login", "/admin/reset-password", "/admin/setup-password", "/admin/accept-invite", "/hr/login"];
    if (url.origin !== "https://theooro.com" || !(url.pathname === scope || url.pathname.startsWith(scope + "/")) || excluded.includes(url.pathname)) return scope;
    return url.pathname + url.search + url.hash;
  } catch { return scope; }
}
