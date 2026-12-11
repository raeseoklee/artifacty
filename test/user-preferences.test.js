import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createStore, createUser, awaitEmbeddingIndexing, openDatabase } from "../src/lib/storage.js";
import { CATEGORY_DRAG_DEFAULTS, getUserPreferences, setUserPreferences } from "../src/lib/user-preferences.js";

async function fixture(t) {
  const home = await mkdtemp(path.join(tmpdir(), "artifacty-user-preferences-"));
  t.after(async () => { await awaitEmbeddingIndexing(); await rm(home, { recursive: true, force: true }); });
  const store = createStore({ home });
  const alice = await createUser(store, { email: "alice@example.test", password: "fixture-password" });
  const bob = await createUser(store, { email: "bob@example.test", password: "fixture-password" });
  return { store, alice, bob };
}

function preferenceAudits(store) {
  const db = openDatabase(store);
  try { return db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'user-preferences-change'").get().n; } finally { db.close(); }
}

function writeRaw(store, key, value) {
  const db = openDatabase(store);
  try { db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)").run(key, value); } finally { db.close(); }
}

test("drag default starts as move and saves per user with one audit row per change", async (t) => {
  const { store, alice, bob } = await fixture(t);
  assert.deepEqual(CATEGORY_DRAG_DEFAULTS, ["move", "copy"]);
  assert.deepEqual(await getUserPreferences(store, alice.id), { categoryDragDefault: "move" });
  assert.deepEqual(await setUserPreferences(store, alice.id, { categoryDragDefault: "copy" }, { audit: { surface: "test" } }), { categoryDragDefault: "copy" });
  assert.deepEqual(await getUserPreferences(store, alice.id), { categoryDragDefault: "copy" });
  assert.deepEqual(await getUserPreferences(store, bob.id), { categoryDragDefault: "move" });
  assert.equal(preferenceAudits(store), 1);
  await setUserPreferences(store, alice.id, { categoryDragDefault: "copy" });
  assert.equal(preferenceAudits(store), 1, "an unchanged value writes no audit row");
  await setUserPreferences(store, bob.id, { categoryDragDefault: "copy" });
  await setUserPreferences(store, alice.id, { categoryDragDefault: "move" });
  assert.deepEqual(await getUserPreferences(store, alice.id), { categoryDragDefault: "move" });
  assert.deepEqual(await getUserPreferences(store, bob.id), { categoryDragDefault: "copy" });
  assert.equal(preferenceAudits(store), 3);
});

test("invalid preference values are rejected with INVALID_INPUT", async (t) => {
  const { store, alice } = await fixture(t);
  for (const input of [{ categoryDragDefault: "link" }, { categoryDragDefault: "" }, {}, { categoryDragDefault: ["move"] }, null, []]) {
    await assert.rejects(setUserPreferences(store, alice.id, input), (error) => error.code === "INVALID_INPUT" && error.statusCode === 400);
  }
  await assert.rejects(setUserPreferences(store, "", { categoryDragDefault: "move" }), (error) => error.statusCode === 400);
  await assert.rejects(getUserPreferences(store, undefined), (error) => error.statusCode === 400);
  assert.deepEqual(await getUserPreferences(store, alice.id), { categoryDragDefault: "move" });
});

test("a corrupt stored value falls back to the default and can be overwritten", async (t) => {
  const { store, alice, bob } = await fixture(t);
  await getUserPreferences(store, alice.id);
  writeRaw(store, `user_preferences:${alice.id}`, "{not json");
  writeRaw(store, `user_preferences:${bob.id}`, JSON.stringify({ categoryDragDefault: "teleport" }));
  assert.deepEqual(await getUserPreferences(store, alice.id), { categoryDragDefault: "move" });
  assert.deepEqual(await getUserPreferences(store, bob.id), { categoryDragDefault: "move" });
  assert.deepEqual(await setUserPreferences(store, alice.id, { categoryDragDefault: "copy" }), { categoryDragDefault: "copy" });
  assert.deepEqual(await getUserPreferences(store, alice.id), { categoryDragDefault: "copy" });
});
