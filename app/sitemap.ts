import type { MetadataRoute } from "next";
import { publishedGuides } from "@/content/guides";
import { siteUrl } from "@/lib/site";

// Only public canonical pages intended for indexing belong here. Private
// workspaces, auth flows, policy drafts and unpublished outlines are omitted.
const publicPagePaths = [
  "about",
  "careers",
  "contact",
  "advertise",
  "for-brands",
  "for-agencies",
  "how-it-works",
  "how-to-advertise-on-ooro-screens",
  "methodology",
  "bengaluru",
  "bengaluru-advertising-areas",
  "coverage",
  "digital-advertising-bengaluru",
  "cab-advertising-bengaluru",
  "auto-rickshaw-advertising-bangalore",
  "outdoor-advertising-bengaluru",
  "small-business-advertising-bangalore",
  "auto-advertising-cost-bengaluru",
  "guides",
  "field-journal",
  "tools/ad-budget-planner",
  "tools/campaign-brief-builder",
] as const;

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    {
      url: `${siteUrl}/`,
      images: [`${siteUrl}/ooro-social-preview.png`],
    },
    ...publicPagePaths.map((path) => ({
      url: `${siteUrl}/${path}`,
      ...(path === "digital-advertising-bengaluru" ? { images: [`${siteUrl}/field/ooro-bengaluru-auto-02.webp`] } : {}),
    })),
    ...publishedGuides.map((guide) => ({
      url: `${siteUrl}/guides/${guide.slug}`,
      ...(guide.dateModified ? { lastModified: new Date(`${guide.dateModified}T00:00:00.000Z`) } : {}),
    })),
  ];
}
