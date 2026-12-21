import { strict as assert } from "node:assert";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

test("synthetic KYC stays encrypted and local creative retries preserve their hash", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "ooro-storage-"));
  const original = { ...process.env };
  try {
    Object.assign(process.env, {
      DOTENV_CONFIG_PATH: "/dev/null", NODE_ENV: "test", DOCUMENT_STORAGE_MODE: "local",
      DOCUMENT_STORAGE_KEY: randomUUID(), DOCUMENT_STORAGE_DIR: path.join(root, "private"),
      OBJECT_STORAGE_DIR: path.join(root, "media"),
      R2_ACCOUNT_ID: "", R2_BUCKET_NAME: "", R2_ACCESS_KEY_ID: "", R2_SECRET_ACCESS_KEY: "", PUBLIC_ASSET_BASE_URL: "",
    });
    const { privateDocumentStorage } = await import("../apps/api/src/domain/document-storage");
    const content = Buffer.from("synthetic private identity document");
    const key = "driver/fixture.pdf";
    const stored = await privateDocumentStorage.put(key, content);
    assert.equal(stored.sha256, createHash("sha256").update(content).digest("hex"));
    assert.equal((await readFile(path.join(root, "private", key))).includes(content), false);
    assert.deepEqual(await privateDocumentStorage.get(key), content);
    await assert.rejects(privateDocumentStorage.signedReadUrl(key, new Date()));
    await privateDocumentStorage.delete?.(key);
    await assert.rejects(privateDocumentStorage.get(key));

    const { storeCreative, creativeStorageReadiness } = await import("./creative-storage");
    const image = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
    await assert.rejects(storeCreative(content, "fake.png", "image/png"), /MISMATCH/);
    const asset = await storeCreative(image, "fixture.png", "image/png");
    assert.deepEqual(await storeCreative(image, "fixture.png", "image/png"), asset);
    assert.equal(asset.checksum, createHash("sha256").update(image).digest("hex"));
    assert.deepEqual(await readFile(path.join(root, "media", asset.storageKey)), image);
    Object.assign(process.env, { NODE_ENV: "production" });
    assert.equal(creativeStorageReadiness().ready, false);
    await assert.rejects(storeCreative(image, "fixture.png", "image/png"), /NOT_CONFIGURED/);
  } finally {
    process.env = original;
    await rm(root, { recursive: true, force: true });
  }
});
