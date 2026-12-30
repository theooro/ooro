import assert from "node:assert/strict";
import test from "node:test";
import { configurationProblems } from "./startup-check";

test("a production web server without its proxy settings is reported", () => {
  const problems = configurationProblems({ NODE_ENV: "production" });
  assert.equal(problems.length, 2);
  assert.match(problems[0]!, /OORO_CLIENT_IP_HEADER/);
  assert.match(problems[1]!, /OORO_INTERNAL_PROXY_KEY/);
  assert.deepEqual(configurationProblems({ NODE_ENV: "production", OORO_CLIENT_IP_HEADER: "cf-connecting-ip", OORO_INTERNAL_PROXY_KEY: "k".repeat(32) }), []);
  assert.deepEqual(configurationProblems({ NODE_ENV: "development" }), []);
});
