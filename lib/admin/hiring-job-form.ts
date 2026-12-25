// Mirrors the limits in apps/api/src/hiring.ts so problems are explained before submit.
export const emptyJobDraft = { title: "", slug: "", department: "", employmentType: "", location: "", summary: "", description: "", requirements: "", responsibilities: "" };
export type JobDraft = typeof emptyJobDraft;

export function slugify(title: string) {
  return title.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 100).replace(/-+$/, "");
}

const lines = (value: string) => value.split("\n").map((line) => line.trim()).filter(Boolean);

export function jobPayload(draft: JobDraft) {
  return {
    title: draft.title.trim(), slug: draft.slug.trim(), department: draft.department.trim(), employmentType: draft.employmentType.trim(), location: draft.location.trim(),
    summary: draft.summary.trim(), description: draft.description.trim(), requirements: lines(draft.requirements), responsibilities: lines(draft.responsibilities),
  };
}

export function jobProblems(draft: JobDraft) {
  const value = jobPayload(draft);
  const problems: string[] = [];
  const text = (label: string, field: string, min: number, max: number) => {
    if (field.length < min || field.length > max) problems.push(`${label} must be ${min} to ${max} characters.`);
  };
  text("Title", value.title, 3, 140);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value.slug) || value.slug.length > 100) problems.push("URL slug may use lowercase letters, numbers and single hyphens (100 characters at most).");
  text("Department", value.department, 2, 100);
  text("Employment type", value.employmentType, 2, 80);
  text("Location", value.location, 2, 120);
  text("Summary", value.summary, 20, 500);
  text("Description", value.description, 40, 12000);
  for (const [label, items] of [["Requirements", value.requirements], ["Responsibilities", value.responsibilities]] as const) {
    if (items.length > 30 || items.some((item) => item.length < 2 || item.length > 300)) problems.push(`${label} allow up to 30 lines of 2 to 300 characters each.`);
  }
  return problems;
}
