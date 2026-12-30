import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: [
          "*",
          "Googlebot",
          "Bingbot",
          "OAI-SearchBot",
          "GPTBot",
          "PerplexityBot",
          "ClaudeBot",
          "Applebot-Extended",
        ],
        allow: "/",
        disallow: [
          "/admin",
          "/dashboard",
          "/api/",
          "/campaigns",
          "/creatives",
          "/analytics",
          "/reports",
          "/settings",
          "/billing",
          "/brands",
          "/team",
          "/audience",
          "/discover",
          "/locations",
          "/plan",
          "/quotes",
          "/intelligence",
          "/ad-lab",
          "/agency",
          "/onboarding",
          "/network/status",
          "/login",
          "/signup",
          ...["sort=", "filter=", "utm_"].flatMap((k) => [
            "/*?" + k + "*",
            "/*?*&" + k + "*",
          ]),
        ],
      },
    ],
    sitemap: siteUrl + "/sitemap.xml",
    host: siteUrl,
  };
}
