import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site";

// Signed-in and account areas. A crawler that matches its own group ignores "*", so every group repeats them.
const disallow = ["/admin", "/dashboard", "/api/", "/campaigns", "/creatives", "/analytics", "/reports", "/settings", "/billing", "/brands", "/team", "/audience", "/discover", "/locations", "/plan", "/quotes", "/intelligence", "/ad-lab", "/agency", "/onboarding", "/network/status", "/login", "/signup"];
// GPTBot and ClaudeBot collect training data; the others power search results.
const agents = ["*", "Googlebot", "Bingbot", "OAI-SearchBot", "GPTBot", "PerplexityBot", "ClaudeBot"];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: agents.map((userAgent) => ({ userAgent, allow: "/", disallow })),
    sitemap: `${siteUrl}/sitemap.xml`,
    host: siteUrl,
  };
}
