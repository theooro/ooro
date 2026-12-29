import { configurationProblems } from "@/lib/startup-check";

/** Next runs this once when the server starts. It reports and never stops the start. */
export function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  for (const problem of configurationProblems(process.env)) console.error(problem);
}
