import assert from "node:assert/strict";
import test from "node:test";
import { studioCaptureDimensions } from "./studio-export";

test("studio export uses the requested edge when the renderer supports it", () => {
  const result = studioCaptureDimensions(1440, 900, 2048, 8192, 8192);
  assert.equal(result.longestEdge, 2048);
  assert.equal(result.limited, false);
  assert.ok(result.width * result.height <= 12_000_000);
});

test("studio maximum export keeps the full 4096px edge when GPU and pixel budget allow", () => {
  const result = studioCaptureDimensions(1440, 900, 4096, 8192, 8192);
  assert.equal(result.longestEdge, 4096);
  assert.equal(result.limited, false);
  assert.ok(result.width * result.height <= 12_000_000);
});

test("studio export is bounded by the GPU renderbuffer and texture limits", () => {
  const result = studioCaptureDimensions(1440, 900, 4096, 1536, 1024);
  assert.equal(result.longestEdge, 1024);
  assert.equal(result.limited, true);
  assert.ok(result.width <= 1024 && result.height <= 1024);
});

test("studio export bounds pixel working-set size for square render targets", () => {
  const result = studioCaptureDimensions(1000, 1000, 4096, 8192, 8192);
  assert.equal(result.longestEdge, 3464);
  assert.equal(result.limited, true);
  assert.ok(result.width * result.height <= 12_000_000);
});
