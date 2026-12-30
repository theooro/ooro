import { strict as assert } from "node:assert";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const image = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");

async function fakeClamd(reply: () => string) {
  const server = net.createServer((socket) => socket.on("data", (data: Buffer) => {
    // A zero-length chunk ends an INSTREAM request.
    if (data.subarray(-4).equals(Buffer.alloc(4))) socket.end(reply());
  }));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { port: (server.address() as net.AddressInfo).port, close: () => new Promise((resolve) => server.close(resolve)) };
}

test("a creative is stored only after the scanner calls it clean", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "ooro-scan-"));
  const original = { ...process.env };
  let verdict = "stream: OK\0";
  const clamd = await fakeClamd(() => verdict);
  try {
    Object.assign(process.env, {
      NODE_ENV: "test", OBJECT_STORAGE_DIR: root,
      R2_ACCOUNT_ID: "", R2_BUCKET_NAME: "", R2_ACCESS_KEY_ID: "", R2_SECRET_ACCESS_KEY: "", PUBLIC_ASSET_BASE_URL: "",
      DOCUMENT_SCAN_MODE: "remote", DOCUMENT_SCANNER_HOST: "127.0.0.1", DOCUMENT_SCANNER_PORT: String(clamd.port), DOCUMENT_SCANNER_RETRIES: "0",
    });
    const { storeCreative } = await import("./creative-storage");

    verdict = "stream: Eicar-Test-Signature FOUND\0";
    await assert.rejects(storeCreative(image, "bad.png", "image/png"), /CREATIVE_INFECTED/);
    verdict = "INSTREAM size limit exceeded. ERROR\0";
    await assert.rejects(storeCreative(image, "big.png", "image/png"), /CREATIVE_SCAN_UNAVAILABLE/);
    process.env.DOCUMENT_SCANNER_HOST = "";
    await assert.rejects(storeCreative(image, "nohost.png", "image/png"), /CREATIVE_SCAN_UNAVAILABLE/);
    assert.deepEqual(await readdir(root), [], "nothing refused may reach storage");

    Object.assign(process.env, { DOCUMENT_SCANNER_HOST: "127.0.0.1" });
    verdict = "stream: OK\0";
    const stored = await storeCreative(image, "good.png", "image/png");
    assert.deepEqual(await readdir(root), [stored.storageKey]);

    // Local development needs no scanner, as for documents. Production does, and never falls back.
    process.env.DOCUMENT_SCAN_MODE = "";
    delete process.env.DOCUMENT_SCAN_MODE;
    await storeCreative(image, "local.png", "image/png");
    Object.assign(process.env, {
      NODE_ENV: "production", R2_ACCOUNT_ID: "synthetic", R2_BUCKET_NAME: "synthetic", R2_ACCESS_KEY_ID: "synthetic",
      R2_SECRET_ACCESS_KEY: "synthetic", PUBLIC_ASSET_BASE_URL: "https://media.example.test",
    });
    // Rejected before any request leaves for R2.
    await assert.rejects(storeCreative(image, "live.png", "image/png"), /CREATIVE_SCAN_UNAVAILABLE/);
  } finally {
    process.env = original;
    await clamd.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("only development and test accept a file that was never scanned", async () => {
  const original = { ...process.env };
  try {
    delete process.env.DOCUMENT_SCAN_MODE;
    const { requireCleanCreative } = await import("./creative-scan");
    for (const environment of ["development", "test"]) {
      Object.assign(process.env, { NODE_ENV: environment });
      await requireCleanCreative(image);
    }
    for (const environment of ["production", "staging", "Production", "", undefined]) {
      if (environment === undefined) delete (process.env as Record<string, string>).NODE_ENV;
      else Object.assign(process.env, { NODE_ENV: environment });
      await assert.rejects(requireCleanCreative(image), /CREATIVE_SCAN_UNAVAILABLE/, `NODE_ENV=${environment}`);
    }
  } finally {
    process.env = original;
  }
});
