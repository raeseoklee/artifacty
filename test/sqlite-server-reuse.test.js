import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { startServer } from "../src/server.js";
import { openDatabase } from "../src/lib/storage.js";

async function fixture(t) {
  const home = await mkdtemp(path.join(tmpdir(), "artifacty-sqlite-reuse-"));
  const app = await startServer({ home, port: 0, databaseUrl: "" });
  t.after(async () => {
    if (app.server.listening) await app.close();
    await rm(home, { recursive: true, force: true });
  });
  return app;
}

test("server reuses a released SQLite connection and invalidates old handles and statements", async t => {
  const app = await fixture(t);
  const first = openDatabase(app.store);
  first.exec("CREATE TEMP TABLE lease_marker (n INTEGER)");
  const stale = first.prepare("SELECT 1");
  first.close();
  const second = openDatabase(app.store);
  try {
    assert.equal(second.prepare("SELECT COUNT(*) AS count FROM lease_marker").get().count, 0);
    assert.throws(() => stale.get(), /closed/);
    assert.throws(() => first.exec("SELECT 1"), /closed/);
    first.close();
    const other = openDatabase(app.store);
    try { assert.throws(() => other.prepare("SELECT * FROM lease_marker"), /no such table/); }
    finally { other.close(); }
  } finally { second.close(); }
  await app.close();
  const offline = openDatabase(app.store);
  try { assert.throws(() => offline.prepare("SELECT * FROM lease_marker"), /no such table/); }
  finally { offline.close(); }
});

test("server discards unfinished transactions and rechecks external schema changes", async t => {
  const app = await fixture(t);
  const handle = openDatabase(app.store);
  handle.exec("BEGIN; INSERT INTO meta(key,value) VALUES ('uncommitted','1')");
  handle.close();
  const next = openDatabase(app.store);
  try { assert.equal(next.prepare("SELECT value FROM meta WHERE key='uncommitted'").get(), undefined); }
  finally { next.close(); }
  const external = new DatabaseSync(app.store.dbPath);
  try { external.exec("UPDATE meta SET value='9999' WHERE key='store_version'"); }
  finally { external.close(); }
  assert.throws(() => openDatabase(app.store), { code: "NEWER_STORE_VERSION" });
});

test("a retained server connection cannot bypass an interrupted restore", async t => {
  const app = await fixture(t);
  openDatabase(app.store).close();
  const stage = path.join(app.store.home, ".restore-00000000-0000-0000-0000-000000000000");
  await mkdir(stage);
  await writeFile(path.join(stage, "restore.json"), "{}");
  assert.throws(() => openDatabase(app.store), { code: "RESTORE_INCOMPLETE" });
});
