import assert from "node:assert/strict";
import test from "node:test";
import { liveTrackingUrl } from "../live-tracking-url";

test("only an encrypted or local socket address without credentials is used", () => {
  assert.equal(liveTrackingUrl("wss://api.example.test/api/live-tracking"), "wss://api.example.test/api/live-tracking");
  assert.ok(liveTrackingUrl("ws://127.0.0.1:8080/api/live-tracking"));
  for (const value of ["", "ws://api.example.test/x", "https://api.example.test/x", "wss://user:pw@api.example.test/x", "wss://api.example.test/x?token=1", "nonsense"]) assert.equal(liveTrackingUrl(value), null, value);
});
