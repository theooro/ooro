import type { Metadata } from "next";
import { siteUrl } from "@/lib/site";
/** Conservative text-width estimate for editorial linting, not a promise about a SERP's font or layout. */
export function estimatedPixels(text: string, kind: "title" | "description"): number {
  const scale = kind === "title" ? 1 : 0.75;
  return [...text].reduce((sum, char) => sum + (/\s/.test(char) ? 4 : /[ilI.,'!:|]/.test(char) ? 4 : /[MW@%₹]/.test(char) ? 13 : /[A-Z]/.test(char) ? 10 : 8) * scale, 0);
}
export function fitPixels(text: string, kind: "title" | "description", limit = kind === "title" ? 580 : 920): string {
  if (estimatedPixels(text, kind) <= limit) return text;
  let clipped = text;
  while (clipped && estimatedPixels(`${clipped}…`, kind) > limit) clipped = clipped.slice(0, -1);
  const boundary = clipped.lastIndexOf(" ");
  if (boundary > clipped.length * 0.65) clipped = clipped.slice(0, boundary);
  return `${clipped.trimEnd().replace(/[,;:–-]+$/, "")}…`;
}
export function seoMetadata(path: string, title: string, description: string, index = true): Metadata {
  const suffix = " | OORO";
  const finalTitle = `${fitPixels(title, "title", 580 - estimatedPixels(suffix, "title"))}${suffix}`;
  const finalDescription = fitPixels(description, "description");
  const url = `${siteUrl}${path}`;
  return { title: { absolute: finalTitle }, description: finalDescription, alternates: { canonical: url }, robots: { index, follow: true, googleBot: { index, follow: true } }, openGraph: { type: "website", url, title: finalTitle, description: finalDescription, siteName: "OORO", locale: "en_IN", images: [{ url: `${siteUrl}/ooro-social-preview.png`, width: 1200, height: 630, alt: "OORO passenger-facing mobility advertising" }] }, twitter: { card: "summary_large_image", title: finalTitle, description: finalDescription, images: [`${siteUrl}/ooro-social-preview.png`] } };
}
