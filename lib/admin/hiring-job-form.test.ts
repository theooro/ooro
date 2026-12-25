import assert from "node:assert/strict";
import test from "node:test";
import { emptyJobDraft, jobPayload, jobProblems, slugify } from "./hiring-job-form";

const valid = { ...emptyJobDraft, title: "Field Engineer", slug: "field-engineer", location: "Bengaluru", employmentType: "Full time", department: "Operations", summary: "Install and maintain screens.", description: "Install, maintain and verify passenger screens in the field.", requirements: "Own a phone\n\n  Basic tools ", responsibilities: "Install screens" };

test("slug is derived from the title in the format the API accepts", () => {
  assert.equal(slugify("  Senior Field Engineer (Auto) — II "), "senior-field-engineer-auto-ii");
  assert.equal(slugify("Café / R&D"), "cafe-r-d");
  assert.ok(slugify("a ".repeat(200)).length <= 100);
  assert.doesNotMatch(slugify(`${"a".repeat(99)} b`), /-$/);
});

test("payload splits list fields into trimmed lines", () => {
  assert.deepEqual(jobPayload(valid).requirements, ["Own a phone", "Basic tools"]);
});

test("problems mirror the API limits", () => {
  assert.deepEqual(jobProblems(valid), []);
  assert.equal(jobProblems({ ...valid, summary: "too short" }).length, 1);
  assert.equal(jobProblems({ ...valid, slug: "Bad Slug" }).length, 1);
  assert.equal(jobProblems({ ...valid, requirements: "x" }).length, 1);
  assert.equal(jobProblems({ ...valid, responsibilities: Array(31).fill("Do work").join("\n") }).length, 1);
});
