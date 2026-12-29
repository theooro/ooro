import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { CREATIVE_UPLOAD_MAX_BYTES } from "./creative-upload-policy";

const read = (file: string) => readFileSync(path.join(__dirname, "../ops/staging-clamav", file), "utf8");

test("the scanner examines the largest creative and alerts instead of passing what it cannot", () => {
  assert.match(read("docker-compose.yml"), /\.\/clamd\.conf:\/etc\/clamav\/clamd\.conf:ro/);
  const settings = new Map(read("clamd.conf").split("\n").filter((line) => line && !line.startsWith("#")).map((line) => line.split(/\s+/) as [string, string]));
  assert.equal(settings.get("AlertExceedsMax"), "yes");
  for (const limit of ["StreamMaxLength", "MaxFileSize", "MaxScanSize"]) {
    const [, size] = /^(\d+)M$/.exec(settings.get(limit) ?? "") ?? [];
    assert.ok(Number(size) * 1024 * 1024 >= CREATIVE_UPLOAD_MAX_BYTES, limit);
  }
  // The client connects over TCP; the image's start script and health check use the local socket.
  assert.equal(settings.get("TCPSocket"), "3310");
  assert.equal(settings.get("LocalSocket"), "/tmp/clamd.sock");
});
