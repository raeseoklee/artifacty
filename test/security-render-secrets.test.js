import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { assertNoSecrets, extractSecretScanText, scanContentForSecrets } from "../src/lib/security.js";
import { createArtifact, createStore, getArtifact, updateArtifact } from "../src/lib/storage.js";

const KEY = `sk-ant-${"x".repeat(30)}`;
const bundle = (extra) => JSON.stringify({ schemaVersion: 1, artifactType: "bundle", title: "B", text: "t", files: [], ...extra });
const blocked = (fn) => assert.throws(fn, (error) => error.code === "SECRET_DETECTED");

test("a bundle marker does not hide secrets in other JSON fields", () => {
  blocked(() => assertNoSecrets({ content: bundle({ notes: KEY }) }));
  blocked(() => assertNoSecrets({ content: bundle({ nested: { deep: [KEY] } }) }));
  blocked(() => assertNoSecrets({ content: bundle({ files: [{ path: "a.txt", note: KEY }] }) }));
  blocked(() => assertNoSecrets({ content: bundle({ assets: [{ id: "a", meta: KEY, encoding: "base64", data: "AAAA" }] }) }));
});

test("duplicate JSON keys do not hide secrets from the scan", () => {
  const content = `{"artifactType":"bundle","x":"${KEY}","x":"ok","files":[]}`;
  blocked(() => assertNoSecrets({ content }));
});

test("decoded text of base64 bundle files and assets is scanned", () => {
  const encoded = Buffer.from(`config\ntoken=${KEY}\n`).toString("base64");
  blocked(() => assertNoSecrets({ content: bundle({ files: [{ path: "a.pdf", contentType: "application/pdf", encoding: "base64", content: encoded }] }) }));
  blocked(() => assertNoSecrets({ content: bundle({ assets: [{ id: "a", encoding: "base64", data: encoded }] }) }));
  assert.match(extractSecretScanText(bundle({ files: [{ encoding: "base64", content: encoded }] })), /token=sk-ant-/);
});

test("a plain secret labeled as base64 is still caught", () => {
  blocked(() => assertNoSecrets({ content: bundle({ files: [{ path: "a.pdf", contentType: "application/pdf", encoding: "base64", content: KEY }] }) }));
});

test("key-shaped runs that occur by chance in valid base64 do not block", () => {
  const payload = `QUJD${"AIza" + "Q".repeat(32)}QUJD`;
  assert.equal(scanContentForSecrets(bundle({ files: [{ path: "a.pdf", contentType: "application/pdf", encoding: "base64", content: payload }] })).length, 0);
  // The same key outside the payload is still reported.
  const findings = scanContentForSecrets(bundle({ notes: `AIza${"Q".repeat(32)}`, files: [{ encoding: "base64", content: payload }] }));
  assert.equal(findings.length, 1);
  assert.equal(findings[0].type, "google-api-key");
});

test("metadata.secretScan.allowSecrets does not disable blocking; the input flag and option do", () => {
  blocked(() => assertNoSecrets({ content: KEY, metadata: { secretScan: { allowSecrets: true } } }));
  blocked(() => assertNoSecrets({ content: KEY, allowSecrets: "true" }));
  assert.equal(assertNoSecrets({ content: KEY, allowSecrets: true }).status, "allowed");
  assert.equal(assertNoSecrets({ content: KEY }, { allowSecrets: true }).status, "allowed");
  assert.equal(assertNoSecrets({ content: "clean" }).status, "passed");
});

test("storage: metadata cannot allow secrets, and an allowed artifact needs the flag again to update", async () => {
  const home = await mkdtemp(path.join(process.env.TMPDIR || tmpdir(), "artifacty-secret-meta-"));
  const previous = process.env.ARTIFACTY_ALLOW_SECRETS;
  delete process.env.ARTIFACTY_ALLOW_SECRETS;
  try {
    const store = createStore({ home });
    await assert.rejects(
      () => createArtifact(store, { title: "M", content: KEY, format: "text", sourceAgent: "test", metadata: { secretScan: { allowSecrets: true } } }),
      (error) => error.code === "SECRET_DETECTED"
    );
    await assert.rejects(
      () => createArtifact(store, { title: "B", content: bundle({ notes: KEY }), format: "json", artifactType: "bundle", sourceAgent: "test" }),
      (error) => error.code === "SECRET_DETECTED"
    );

    const allowed = await createArtifact(store, { title: "A", content: KEY, format: "text", sourceAgent: "test", allowSecrets: true });
    const stored = await getArtifact(store, allowed.id);
    const metadata = stored.version?.metadata || stored.versions?.at(-1)?.metadata;
    assert.equal(metadata.secretScan.status, "allowed");
    assert.equal(metadata.secretScan.allowSecrets, undefined, "storage records the result, not a permission");

    // Re-sending the stored metadata does not carry the permission forward.
    await assert.rejects(
      () => updateArtifact(store, allowed.id, { content: `${KEY}\nmore`, metadata, sourceAgent: "test" }),
      (error) => error.code === "SECRET_DETECTED"
    );
    const updated = await updateArtifact(store, allowed.id, { content: `${KEY}\nmore`, sourceAgent: "test", allowSecrets: true });
    assert.equal(updated.version.metadata.secretScan.status, "allowed");
  } finally {
    if (previous === undefined) delete process.env.ARTIFACTY_ALLOW_SECRETS; else process.env.ARTIFACTY_ALLOW_SECRETS = previous;
    await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
