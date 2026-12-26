import assert from "node:assert/strict";
import test from "node:test";
import { visitorAddress, visitorHeaders } from "./visitor";

test("no forwarded header is believed until the proxy is named", () => {
  delete process.env.OORO_CLIENT_IP_HEADER;
  assert.equal(visitorAddress(new Headers({ "x-forwarded-for": "198.51.100.1", "cf-connecting-ip": "198.51.100.2" })), null);
});

test("only the entry the trusted proxy appended counts", () => {
  process.env.OORO_CLIENT_IP_HEADER = "x-forwarded-for";
  assert.equal(visitorAddress(new Headers({ "x-forwarded-for": "1.2.3.4, 198.51.100.7" })), "198.51.100.7");
  process.env.OORO_CLIENT_IP_HOPS = "2";
  assert.equal(visitorAddress(new Headers({ "x-forwarded-for": "1.2.3.4, 198.51.100.7, 172.68.0.1" })), "198.51.100.7");
  assert.equal(visitorAddress(new Headers({ "x-forwarded-for": "junk, 172.68.0.1" })), null);
  delete process.env.OORO_CLIENT_IP_HOPS;
});

test("the address is sent only with the internal key", () => {
  process.env.OORO_CLIENT_IP_HEADER = "cf-connecting-ip";
  delete process.env.OORO_INTERNAL_PROXY_KEY;
  const headers = new Headers({ "cf-connecting-ip": "198.51.100.9", "x-ooro-client-ip": "1.1.1.1" });
  assert.deepEqual(visitorHeaders(headers), {});
  process.env.OORO_INTERNAL_PROXY_KEY = "k".repeat(32);
  assert.deepEqual(visitorHeaders(headers), { "x-ooro-internal-key": "k".repeat(32), "x-ooro-client-ip": "198.51.100.9" });
});
