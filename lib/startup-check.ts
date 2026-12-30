/** Settings a production web server can start without, but should not be left without. */
export function configurationProblems(env: Record<string, string | undefined>): string[] {
  if (env.NODE_ENV !== "production") return [];
  const problems: string[] = [];
  if (!env.OORO_CLIENT_IP_HEADER?.trim()) problems.push("MISCONFIGURED: OORO_CLIENT_IP_HEADER is not set. Visitors cannot be told apart, so one of them can use up the form and sign-in limits everyone shares.");
  if (!env.OORO_INTERNAL_PROXY_KEY?.trim()) problems.push("MISCONFIGURED: OORO_INTERNAL_PROXY_KEY is not set. The API cannot tell who is applying or signing in through this server.");
  return problems;
}
