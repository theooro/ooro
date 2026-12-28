// Crawls every sitemap URL of a running build and fails on SEO defects.
//   tsx scripts/seo-audit.mts http://127.0.0.1:3300 [--json out.json] [--baseline old.json]
// With a baseline report, a new page below the unique-content bar, or an existing
// page that lost ground, is an error. Pages already below it stay warnings.
import { readFileSync, writeFileSync } from "node:fs";
import { estimatedPixels } from "../src/lib/seo/metadata-engine";
import { MIN_UNIQUE_SHARE } from "../src/lib/seo/quality-gate";

const base = process.argv[2] ?? "http://127.0.0.1:3300";
const canonicalOrigin = "https://theooro.com";
const get = async (path: string) => {
  const res = await fetch(base + path, { redirect: "manual" });
  return { status: res.status, body: await res.text() };
};
const decode = (s: string) =>
  s.replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const attr = (html: string, pattern: RegExp) => decode(pattern.exec(html)?.[1] ?? "");
const locs = (xml: string) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => decode(m[1]).replace(canonicalOrigin, "") || "/");

/** Visible page copy: header and main, without navigation, footer, scripts or form controls. */
function words(html: string): string[] {
  const text = html
    .replace(/<(script|style|nav|footer|select|svg|noscript)\b[\s\S]*?<\/\1>/g, " ")
    .replace(/^[\s\S]*?<body[^>]*>/, "")
    .replace(/<[^>]+>/g, " ");
  return decode(text).toLowerCase().match(/[\p{L}\p{N}₹']+/gu) ?? [];
}
const shingles = (w: string[]) => new Set(w.slice(0, -4).map((_, i) => w.slice(i, i + 5).join(" ")));

const index = await get("/sitemap.xml");
const partitions = locs(index.body);
const paths: string[] = [];
const byPartition: Record<string, number> = {};
for (const p of partitions) {
  const found = locs((await get(p)).body);
  byPartition[p] = found.length;
  paths.push(...found);
}
const errors: string[] = [];
const warnings: string[] = [];
if (new Set(paths).size !== paths.length) errors.push("duplicate URL across sitemaps");

interface Page { path: string; title: string; description: string; shingles: Set<string>; answerWords: number | null; unique: number }
const pages: Page[] = [];
const linked = new Set<string>(["/"]);
for (const path of paths) {
  const { status, body } = await get(path);
  if (status !== 200) { errors.push(`${path}: HTTP ${status}`); continue; }
  const title = attr(body, /<title>([^<]*)<\/title>/);
  const description = attr(body, /<meta name="description" content="([^"]*)"/);
  const canonical = attr(body, /<link rel="canonical" href="([^"]*)"/);
  const robots = attr(body, /<meta name="robots" content="([^"]*)"/);
  const h1 = body.match(/<h1[\s>]/g)?.length ?? 0;
  if (h1 !== 1) errors.push(`${path}: ${h1} h1 elements`);
  if (!title) errors.push(`${path}: missing title`);
  if (!description) errors.push(`${path}: missing description`);
  if (estimatedPixels(title, "title") > 580) warnings.push(`${path}: title ${Math.round(estimatedPixels(title, "title"))}px`);
  if (estimatedPixels(description, "description") > 920) warnings.push(`${path}: description ${Math.round(estimatedPixels(description, "description"))}px`);
  if (canonical.replace(/\/$/, "") !== (canonicalOrigin + path).replace(/\/$/, "")) errors.push(`${path}: canonical ${canonical || "missing"}`);
  if (robots.includes("noindex")) errors.push(`${path}: noindex URL in sitemap`);
  const og = (name: string) => attr(body, new RegExp(`<meta property="og:${name}" content="([^"]*)"`));
  for (const name of ["title", "description", "image", "url"]) if (!og(name)) errors.push(`${path}: missing og:${name}`);
  if (path !== "/" && !body.includes('"BreadcrumbList"')) warnings.push(`${path}: no breadcrumb data`);
  for (const m of body.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
    try { JSON.parse(m[1]); } catch { errors.push(`${path}: invalid JSON-LD`); }
  }
  const answer = /<p data-direct-answer="true"[^>]*>([\s\S]*?)<\/p>/.exec(body)?.[1];
  const answerWords = answer ? decode(answer.replace(/<!--.*?-->/g, "")).trim().split(/\s+/).length : null;
  if (answerWords !== null && (answerWords < 40 || answerWords > 60))
    // India directory passages are unit data only and may run short; see app/india.
    (path.startsWith("/india") ? warnings : errors).push(`${path}: direct answer is ${answerWords} words`);
  for (const m of body.matchAll(/<a\b[^>]*?href="(\/[^"#?]*)/g)) linked.add(m[1]);
  pages.push({ path, title, description, shingles: shingles(words(body)), answerWords, unique: 0 });
}
for (const key of ["title", "description"] as const) {
  const seen = new Map<string, string>();
  for (const page of pages) {
    if (seen.has(page[key])) errors.push(`duplicate ${key}: ${seen.get(page[key])} and ${page.path}`);
    else seen.set(page[key], page.path);
  }
}
const owners = new Map<string, number>();
for (const page of pages) for (const s of page.shingles) owners.set(s, (owners.get(s) ?? 0) + 1);
for (const page of pages) {
  page.unique = page.shingles.size ? [...page.shingles].filter((s) => owners.get(s) === 1).length / page.shingles.size : 0;
  if (page.unique < MIN_UNIQUE_SHARE) warnings.push(`${page.path}: unique share ${(page.unique * 100).toFixed(0)}%`);
}
const nearDuplicates: string[] = [];
for (const [i, a] of pages.entries())
  for (const b of pages.slice(i + 1)) {
    let shared = 0;
    for (const s of a.shingles) if (b.shingles.has(s)) shared++;
    const score = shared / (a.shingles.size + b.shingles.size - shared);
    if (score >= 0.8) nearDuplicates.push(`${a.path} ~ ${b.path}`);
  }
for (const page of pages) if (!linked.has(page.path)) errors.push(`orphan: ${page.path}`);
let broken = 0;
for (const path of linked) {
  if (paths.includes(path) || /^\/(_next|api)\//.test(path)) continue;
  const { status } = await get(path);
  if (status >= 400) { errors.push(`broken link: ${path} (${status})`); broken++; }
}
const flag = (name: string) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const baseline = flag("--baseline");
if (baseline) {
  const before = new Map<string, number>((JSON.parse(readFileSync(baseline, "utf8")).pages as { path: string; unique: number }[]).map((p) => [p.path, p.unique]));
  for (const page of pages) {
    const now = Math.round(page.unique * 100);
    const old = before.get(page.path);
    if (old === undefined && page.unique < MIN_UNIQUE_SHARE) errors.push(`${page.path}: new page at ${now}% unique`);
    else if (old !== undefined && now < old && page.unique < MIN_UNIQUE_SHARE) errors.push(`${page.path}: unique share fell ${old}% -> ${now}%`);
  }
}
const report = {
  indexed: paths.length,
  byPartition,
  withDirectAnswer: pages.filter((p) => p.answerWords !== null).length,
  belowUniqueShare: pages.filter((p) => p.unique < MIN_UNIQUE_SHARE).length,
  brokenLinks: broken,
  nearDuplicates,
  errors,
  warnings,
  pages: pages.map((p) => ({ path: p.path, title: p.title, unique: Math.round(p.unique * 100), shingles: p.shingles.size, answerWords: p.answerWords })),
};
const out = flag("--json");
if (out) writeFileSync(out, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ ...report, pages: undefined, errors: errors.slice(0, 40), warnings: warnings.slice(0, 80), errorCount: errors.length, warningCount: warnings.length }, null, 2));
process.exit(errors.length ? 1 : 0);
