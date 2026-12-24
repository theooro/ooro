import { safeWebReturnPath } from "@/lib/auth/safe-web-return";

/** Navigation only: the destination page/API must still enforce its existing server permissions. */
export function clientDestination(
  next: string | undefined,
  fallback: string,
  accountType: string,
) {
  const candidate = safeWebReturnPath(next, fallback);
  const path = new URL(candidate, "https://theooro.com").pathname;
  const routes =
    accountType === "NETWORK"
      ? ["/fleet", "/network/status", "/settings", "/contact"]
      : accountType === "EXPLORER"
        ? [
            "/dashboard",
            "/locations",
            "/how-it-works",
            "/coverage",
            "/settings",
            "/contact",
          ]
        : accountType === "AGENCY"
          ? [
              "/agency",
              "/campaigns",
              "/creatives",
              "/quotes",
              "/verification",
              "/settings",
              "/contact",
            ]
          : [
              "/dashboard",
              "/campaigns",
              "/creatives",
              "/analytics",
              "/reports",
              "/billing",
              "/locations",
              "/radius",
              "/verification",
              "/settings",
              "/contact",
            ];
  return routes.some((route) => path === route || path.startsWith(`${route}/`))
    ? candidate
    : fallback;
}
