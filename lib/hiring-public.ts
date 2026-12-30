import { webPrisma } from "@/lib/web-prisma";

const publicJobFields = { slug: true, title: true, description: true, requirements: true, location: true, employmentType: true } as const;

export async function listPublishedJobs() {
  return webPrisma.hiringJob.findMany({ where: { status: "PUBLISHED" }, select: publicJobFields, orderBy: { createdAt: "desc" } });
}

export async function getPublishedJob(slug: string) {
  return webPrisma.hiringJob.findFirst({ where: { slug, status: "PUBLISHED" }, select: publicJobFields });
}
