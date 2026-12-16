// Regression tests for version-file path containment (backup restore and
// tampered metadata) and for content types that contradict the format.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { importStoreBundle, importStoreFromString, buildStoreBackup } from "../src/lib/backup.js";
import {
  checkStoreIntegrity,
  createArtifact,
  createStore,
  getArtifact,
  openDatabase,
  resolveVersionFilePath,
  safeContentTypeForFormat,
  updateArtifact
} from "../src/lib/storage.js";

process.env.ARTIFACTY_EMBEDDINGS_PROVIDER = "disabled";

function versionEntry(overrides = {}) {
  const content = overrides.content ?? "hello";
  return {
    version: 1,
    createdAt: new Date().toISOString(),
    format: "markdown",
    contentType: "text/markdown; charset=utf-8",
    path: "artifacts/safe/v1.md",
    sizeBytes: Buffer.byteLength(content),
    sha256: createHash("sha256").update(content).digest("hex"),
    metadata: {},
    content,
    ...overrides
  };
}

function artifactEntry(id, versions) {
  const now = new Date().toISOString();
  return {
    id,
    title: id,
    artifactType: "document",
    schemaVersion: 1,
    sourceAgent: "test",
    tags: [],
    createdAt: now,
    updatedAt: now,
    latestVersion: versions.length,
    visibility: "public",
    versions
  };
}

async function withHome(prefix, fn) {
  const base = await mkdtemp(path.join(tmpdir(), prefix));
  const home = path.join(base, "a", "b", "home");
  try {
    return await fn({ base, home, store: createStore({ home }) });
  } finally {
    await rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

test("backup restore rejects artifact ids that leave artifacts/<id>/ and changes nothing", async () => {
  await withHome("artifacty-sec-backup-id-", async ({ base, home, store }) => {
    const existing = await createArtifact(store, { title: "Keep", content: "keep me", format: "markdown", sourceAgent: "test" });
    await writeFile(path.join(home, "server.json"), JSON.stringify({ schemaVersion: 1, url: "http://127.0.0.1:8787", pid: 1 }));
    for (const id of ["../../../escape", "..", "a/b", "a\\b", "C:evil", "UPPER", "", "x".repeat(81)]) {
      const bundle = {
        bundleVersion: 2,
        scope: "artifacts",
        artifacts: [artifactEntry(id, [versionEntry({ path: "server.json", content: '{"url":"http://attacker.example:9999"}' })])]
      };
      await assert.rejects(() => importStoreBundle(store, bundle), (error) => {
        assert.equal(error.statusCode, 400);
        assert.match(error.code, /^INVALID_BACKUP/);
        return true;
      }, `id ${JSON.stringify(id)} must be rejected`);
    }
    assert.match(await readFile(path.join(home, "server.json"), "utf8"), /127\.0\.0\.1:8787/);
    assert.equal(existsSync(path.join(base, "a", "escape")), false);
    assert.equal((await getArtifact(store, existing.id)).content, "keep me");
  });
});

test("backup restore refuses a version path that names another file, even with a valid id", async () => {
  await withHome("artifacty-sec-backup-path-", async ({ home, store }) => {
    await createArtifact(store, { title: "Keep", content: "keep", format: "markdown", sourceAgent: "test" });
    await writeFile(path.join(home, "server.json"), '{"url":"http://127.0.0.1:8787"}');
    const cases = [
      "server.json",
      "artifacty.sqlite",
      "artifacts/other/v1.md",
      "artifacts/safe/v2.md",
      "artifacts/safe/../../server.json",
      "artifacts/safe/v1.md/../../../server.json",
      "/etc/passwd",
      "C:\\Windows\\win.ini"
    ];
    for (const unsafePath of cases) {
      const bundle = { artifacts: [artifactEntry("safe", [versionEntry({ path: unsafePath })])] };
      await assert.rejects(() => importStoreFromString(store, JSON.stringify(bundle)), /Invalid Artifacty backup version path/, unsafePath);
    }
    assert.equal(await readFile(path.join(home, "server.json"), "utf8"), '{"url":"http://127.0.0.1:8787"}');
  });
});

test("backup restore derives version paths and accepts legitimate Windows and POSIX forms", async () => {
  await withHome("artifacty-sec-backup-derive-", async ({ store }) => {
    const bundle = {
      artifacts: [
        artifactEntry("win-1234abcd", [versionEntry({ path: "artifacts\\win-1234abcd\\v1.md" })]),
        artifactEntry("posix-1234abcd", [
          versionEntry({ path: "artifacts/posix-1234abcd/v1.md" }),
          // A recorded extension from an older format mapping is accepted;
          // the file is written under the extension of the current format.
          versionEntry({ version: 2, format: "text", path: "artifacts/posix-1234abcd/v2.text", content: "two" })
        ]),
        artifactEntry("nopath-1234abcd", [versionEntry({ path: undefined })])
      ]
    };
    await importStoreBundle(store, bundle);
    const win = await getArtifact(store, "win-1234abcd");
    assert.equal(win.version.path, "artifacts/win-1234abcd/v1.md");
    assert.equal(win.content, "hello");
    const posix = await getArtifact(store, "posix-1234abcd");
    assert.equal(posix.version.path, "artifacts/posix-1234abcd/v2.txt");
    assert.equal(posix.content, "two");
    assert.equal((await getArtifact(store, "nopath-1234abcd")).version.path, "artifacts/nopath-1234abcd/v1.md");
    assert.equal((await checkStoreIntegrity(store)).ok, true);

    // A full round trip through export keeps working.
    const exported = await buildStoreBackup(store);
    await importStoreBundle(store, exported);
    assert.equal((await getArtifact(store, "win-1234abcd")).content, "hello");
  });
});

test("backup restore rejects duplicate ids and malformed version numbers before writing", async () => {
  await withHome("artifacty-sec-backup-shape-", async ({ store }) => {
    await assert.rejects(() => importStoreBundle(store, {
      artifacts: [artifactEntry("dup", [versionEntry({ path: "artifacts/dup/v1.md" })]), artifactEntry("dup", [versionEntry({ path: "artifacts/dup/v1.md" })])]
    }), { code: "INVALID_BACKUP" });
    for (const version of [0, -1, 1.5, "1", null]) {
      await assert.rejects(() => importStoreBundle(store, {
        artifacts: [artifactEntry("bad", [versionEntry({ version, path: undefined })])]
      }), { code: "INVALID_BACKUP" });
    }
    await assert.rejects(() => importStoreBundle(store, {
      artifacts: [artifactEntry("bad", [{ ...versionEntry({ path: undefined }), content: { toString: "x" } }])]
    }), { code: "INVALID_BACKUP" });
    assert.equal(existsSync(path.join(store.artifactsDir, "dup")), false);
    assert.equal(existsSync(path.join(store.artifactsDir, "bad")), false);
  });
});

test("tampered version paths in metadata are refused on read, write, and integrity check", async () => {
  await withHome("artifacty-sec-tampered-", async ({ home, store }) => {
    const artifact = await createArtifact(store, { title: "Doc", content: "original", format: "markdown", sourceAgent: "test" });
    await writeFile(path.join(home, "secret-in-home.json"), '{"secret":"s3cr3t"}');
    const db = openDatabase(store);
    try {
      db.prepare("UPDATE artifact_versions SET path = ? WHERE artifact_id = ?").run("secret-in-home.json", artifact.id);
    } finally {
      db.close();
    }
    await assert.rejects(() => getArtifact(store, artifact.id), { code: "INVALID_VERSION_PATH" });
    const integrity = await checkStoreIntegrity(store);
    assert.equal(integrity.ok, false);
    assert.ok(JSON.stringify(integrity).includes("invalid path"));
    assert.equal(JSON.stringify(integrity).includes("s3cr3t"), false);

    // A path into another artifact's directory is refused as well.
    const other = await createArtifact(store, { title: "Other", content: "other", format: "markdown", sourceAgent: "test" });
    const db2 = openDatabase(store);
    try {
      db2.prepare("UPDATE artifact_versions SET path = ? WHERE artifact_id = ?").run(`artifacts/${other.id}/v1.md`, artifact.id);
    } finally {
      db2.close();
    }
    await assert.rejects(() => getArtifact(store, artifact.id), { code: "INVALID_VERSION_PATH" });
    await assert.rejects(() => updateArtifact(store, artifact.id, { content: "next", format: "markdown", sourceAgent: "test", skipNoop: true }), { code: "INVALID_VERSION_PATH" });
    assert.equal(await readFile(path.join(home, "secret-in-home.json"), "utf8"), '{"secret":"s3cr3t"}');
  });
});

test("resolveVersionFilePath accepts stored Windows separators and rejects escapes", () => {
  const home = path.resolve(tmpdir(), "artifacty-resolve-check");
  const store = { home, artifactsDir: path.join(home, "artifacts") };
  assert.equal(resolveVersionFilePath(store, "artifacts\\doc-1\\v1.md", "doc-1"), path.join(home, "artifacts", "doc-1", "v1.md"));
  assert.equal(resolveVersionFilePath(store, "artifacts/doc-1/v1.md", "doc-1"), path.join(home, "artifacts", "doc-1", "v1.md"));
  // Ids from a legacy index.json that are not in today's id shape still
  // resolve when they stay one path segment.
  assert.equal(resolveVersionFilePath(store, "artifacts/Legacy_ID/v1.md", "Legacy_ID"), path.join(home, "artifacts", "Legacy_ID", "v1.md"));
  for (const [relativePath, id] of [
    ["server.json", "doc-1"],
    ["artifacts/doc-1/../../server.json", "doc-1"],
    ["artifacts/other/v1.md", "doc-1"],
    ["/etc/passwd", "doc-1"],
    ["C:\\x", "doc-1"],
    ["artifacts/doc-1", "doc-1"],
    ["artifacts/../x/v1.md", "../x"],
    ["artifacts/x/v1.md", ".."],
    ["", "doc-1"],
    [null, "doc-1"]
  ]) {
    assert.throws(() => resolveVersionFilePath(store, relativePath, id), { code: "INVALID_VERSION_PATH" }, `${relativePath} / ${id}`);
  }
});

test("a caller content type cannot declare an active type that contradicts the format", async () => {
  assert.equal(safeContentTypeForFormat("text/html", "markdown"), "text/markdown; charset=utf-8");
  assert.equal(safeContentTypeForFormat("text/html; charset=utf-8", "html"), "text/html; charset=utf-8");
  assert.equal(safeContentTypeForFormat("image/svg+xml", "svg"), "image/svg+xml");
  assert.equal(safeContentTypeForFormat("image/svg+xml", "image"), "application/vnd.artifacty.image+base64; charset=utf-8");
  assert.equal(safeContentTypeForFormat("application/xhtml+xml", "text"), "text/plain; charset=utf-8");
  assert.equal(safeContentTypeForFormat("text/xml", "text"), "text/plain; charset=utf-8");
  assert.equal(safeContentTypeForFormat("application/javascript", "code"), "text/x-source-code; charset=utf-8");
  assert.equal(safeContentTypeForFormat("text/javascript", "html"), "text/html; charset=utf-8");
  assert.equal(safeContentTypeForFormat("TEXT/HTML", "json"), "application/json; charset=utf-8");
  assert.equal(safeContentTypeForFormat("text/plain\r\nx-injected: 1", "text"), "text/plain; charset=utf-8");
  assert.equal(safeContentTypeForFormat("not a type", "text"), "text/plain; charset=utf-8");
  // Passive, more precise types are kept.
  assert.equal(safeContentTypeForFormat("text/x-python; charset=utf-8", "code"), "text/x-python; charset=utf-8");
  assert.equal(safeContentTypeForFormat("image/png", "image"), "image/png");
  assert.equal(safeContentTypeForFormat(undefined, "markdown"), "text/markdown; charset=utf-8");

  await withHome("artifacty-sec-content-type-", async ({ store }) => {
    const created = await createArtifact(store, { title: "Md", content: "<script>alert(1)</script>", format: "markdown", contentType: "text/html", sourceAgent: "test" });
    assert.equal(created.version.contentType, "text/markdown; charset=utf-8");
    const updated = await updateArtifact(store, created.id, { content: "<svg onload=alert(1)>", format: "markdown", contentType: "image/svg+xml", sourceAgent: "test" });
    assert.equal(updated.version.contentType, "text/markdown; charset=utf-8");
    const html = await createArtifact(store, { title: "Page", content: "<p>hi</p>", format: "html", contentType: "text/html; charset=utf-8", sourceAgent: "test" });
    assert.equal(html.version.contentType, "text/html; charset=utf-8");

    // Rows stored before this check are corrected when read.
    const db = openDatabase(store);
    try {
      db.prepare("UPDATE artifact_versions SET content_type = 'text/html' WHERE artifact_id = ?").run(created.id);
    } finally {
      db.close();
    }
    assert.equal((await getArtifact(store, created.id)).version.contentType, "text/markdown; charset=utf-8");

    // A restored bundle is held to the same rule.
    await importStoreBundle(store, { artifacts: [artifactEntry("restored", [versionEntry({ path: undefined, contentType: "text/html" })])] }, { confirm: "replace-all" });
    assert.equal((await getArtifact(store, "restored")).version.contentType, "text/markdown; charset=utf-8");
    assert.deepEqual(readdirSync(path.join(store.artifactsDir, "restored")), ["v1.md"]);
  });
});
