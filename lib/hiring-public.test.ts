import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { webPrisma } from "@/lib/web-prisma";
import { getPublishedJob, listPublishedJobs } from "@/lib/hiring-public";
const enabled = process.env.OORO_HIRING_TESTS === "true" && /@127\.0\.0\.1:55445\/ooro_hiring_test(?:\?|$)/.test(process.env.DATABASE_URL ?? "");
test("public queries omit draft and archived jobs", { skip: !enabled }, async () => {
 const slug = `synthetic-${randomUUID()}`;
 const common = { title: "Synthetic", description: "Synthetic", requirements: "Synthetic", location: "Synthetic", employmentType: "Synthetic" };
 try {
  await webPrisma.hiringJob.createMany({ data: [{ ...common, slug: `${slug}-draft`, status: "DRAFT" }, { ...common, slug: `${slug}-closed`, status: "CLOSED" }] });
  assert.equal(await getPublishedJob(`${slug}-draft`), null);
  assert.equal(await getPublishedJob(`${slug}-closed`), null);
  assert.equal((await listPublishedJobs()).some(job => job.slug.startsWith(slug)), false);
 } finally {
  await webPrisma.hiringJob.deleteMany({ where: { slug: { startsWith: slug } } });
  await webPrisma.$disconnect();
 }
});
