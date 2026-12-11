import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createStore, createUser, createTeam, awaitEmbeddingIndexing, setTeamMembers, createArtifact, openDatabase } from "../src/lib/storage.js";
import { createCategory, listCategoryArtifactIds, setCategoryMemberships, MAX_CATEGORY_MEMBERSHIP_CHANGES } from "../src/lib/categories.js";

async function fixture(t) {
  const home = await mkdtemp(path.join(tmpdir(), "artifacty-memberships-"));
  t.after(async () => { await awaitEmbeddingIndexing(); await rm(home, { recursive: true, force: true }); });
  const store = createStore({ home });
  const admin = await createUser(store, { email: "admin@example.test", password: "fixture-password", role: "admin" });
  const alice = await createUser(store, { email: "alice@example.test", password: "fixture-password" });
  const bob = await createUser(store, { email: "bob@example.test", password: "fixture-password" });
  const adminAccess = { userId: admin.id, role: "admin" };
  const aliceAccess = { userId: alice.id, role: "user" };
  const bobAccess = { userId: bob.id, role: "user" };
  const make = (title, access, visibility = "private") => createArtifact(store, { title, content: title, visibility, access });
  return { store, adminAccess, aliceAccess, bobAccess, make };
}

function auditCount(store) {
  const db = openDatabase(store);
  try { return db.prepare("SELECT COUNT(*) AS n FROM audit_log").get().n; } finally { db.close(); }
}

function updatedAt(store, id) {
  const db = openDatabase(store);
  try { return db.prepare("SELECT updated_at FROM categories WHERE id = ?").get(id).updated_at; } finally { db.close(); }
}

test("adds and removes across two categories with correct wasPresent, changed and undo", async t => {
  const { store, aliceAccess: a, make } = await fixture(t);
  const c1 = await createCategory(store, { name: "One" }, { access: a });
  const c2 = await createCategory(store, { name: "Two" }, { access: a });
  const x = await make("x", a);
  const y = await make("y", a);
  await setCategoryMemberships(store, [{ categoryId: c2.id, artifactId: y.id, present: true }], { access: a });
  const before = auditCount(store);
  const changes = [
    { categoryId: c1.id, artifactId: x.id, present: true },
    { categoryId: c2.id, artifactId: y.id, present: false },
    { categoryId: c2.id, artifactId: x.id, present: false }
  ];
  const out = await setCategoryMemberships(store, changes, { access: a });
  assert.equal(out.dryRun, false);
  assert.deepEqual(out.results.map(r => [r.wasPresent, r.changed]), [[false, true], [true, true], [false, false]]);
  assert.equal(out.results[0].categoryName, "One");
  assert.equal(out.results[0].scope, "personal");
  assert.equal(out.results[0].teamId, null);
  assert.equal(out.changedCount, 2);
  assert.deepEqual(out.undo, [
    { categoryId: c1.id, artifactId: x.id, present: false },
    { categoryId: c2.id, artifactId: y.id, present: true }
  ]);
  assert.deepEqual(await listCategoryArtifactIds(store, c1.id, { access: a }), [x.id]);
  assert.deepEqual(await listCategoryArtifactIds(store, c2.id, { access: a }), []);
  assert.equal(auditCount(store), before + 2);
  const restored = await setCategoryMemberships(store, out.undo, { access: a });
  assert.equal(restored.changedCount, 2);
  assert.deepEqual(await listCategoryArtifactIds(store, c1.id, { access: a }), []);
  assert.deepEqual(await listCategoryArtifactIds(store, c2.id, { access: a }), [y.id]);
});

test("dryRun writes nothing, adds no audit rows, and still reports changes and undo", async t => {
  const { store, aliceAccess: a, make } = await fixture(t);
  const c = await createCategory(store, { name: "Dry" }, { access: a });
  const x = await make("x", a);
  const stamp = updatedAt(store, c.id);
  const before = auditCount(store);
  const out = await setCategoryMemberships(store, [{ categoryId: c.id, artifactId: x.id, present: true }], { access: a, dryRun: true });
  assert.equal(out.dryRun, true);
  assert.equal(out.changedCount, 1);
  assert.equal(out.results[0].changed, true);
  assert.deepEqual(out.undo, [{ categoryId: c.id, artifactId: x.id, present: false }]);
  assert.deepEqual(await listCategoryArtifactIds(store, c.id, { access: a }), []);
  assert.equal(auditCount(store), before);
  assert.equal(updatedAt(store, c.id), stamp);
});

test("a batch with an inaccessible category or unreadable artifact writes nothing", async t => {
  const { store, aliceAccess: a, bobAccess: b, make } = await fixture(t);
  const mine = await createCategory(store, { name: "Mine" }, { access: a });
  const theirs = await createCategory(store, { name: "Theirs" }, { access: b });
  const x = await make("x", a);
  const secret = await make("secret", b);
  const before = auditCount(store);
  await assert.rejects(setCategoryMemberships(store, [
    { categoryId: mine.id, artifactId: x.id, present: true },
    { categoryId: theirs.id, artifactId: x.id, present: true }
  ], { access: a }), { code: "CATEGORY_NOT_FOUND", statusCode: 404 });
  await assert.rejects(setCategoryMemberships(store, [
    { categoryId: mine.id, artifactId: x.id, present: true },
    { categoryId: mine.id, artifactId: secret.id, present: true }
  ], { access: a }), { code: "ARTIFACT_NOT_FOUND", statusCode: 404 });
  assert.deepEqual(await listCategoryArtifactIds(store, mine.id, { access: a }), []);
  assert.equal(auditCount(store), before);
});

test("validation errors throw INVALID_INPUT", async t => {
  const { store, aliceAccess: a, make } = await fixture(t);
  const c = await createCategory(store, { name: "V" }, { access: a });
  const x = await make("x", a);
  const ok = { categoryId: c.id, artifactId: x.id, present: true };
  const bad = { code: "INVALID_INPUT", statusCode: 400 };
  await assert.rejects(setCategoryMemberships(store, "nope", { access: a }), bad);
  await assert.rejects(setCategoryMemberships(store, [], { access: a }), bad);
  assert.equal(MAX_CATEGORY_MEMBERSHIP_CHANGES, 100);
  await assert.rejects(setCategoryMemberships(store, Array.from({ length: 101 }, (_, i) => ({ categoryId: c.id, artifactId: `a${i}`, present: true })), { access: a }), bad);
  await assert.rejects(setCategoryMemberships(store, [ok, { ...ok, present: false }], { access: a }), bad);
  await assert.rejects(setCategoryMemberships(store, [{ ...ok, present: "yes" }], { access: a }), bad);
  await assert.rejects(setCategoryMemberships(store, [null], { access: a }), bad);
  await assert.rejects(setCategoryMemberships(store, [{ ...ok, categoryId: "" }], { access: a }), bad);
  await assert.rejects(setCategoryMemberships(store, [{ ...ok, artifactId: 5 }], { access: a }), bad);
  assert.deepEqual(await listCategoryArtifactIds(store, c.id, { access: a }), []);
});

test("exact duplicates collapse and keep first-occurrence order", async t => {
  const { store, aliceAccess: a, make } = await fixture(t);
  const c = await createCategory(store, { name: "D" }, { access: a });
  const x = await make("x", a);
  const y = await make("y", a);
  const before = auditCount(store);
  const out = await setCategoryMemberships(store, [
    { categoryId: c.id, artifactId: y.id, present: true },
    { categoryId: c.id, artifactId: x.id, present: true },
    { categoryId: c.id, artifactId: y.id, present: true }
  ], { access: a });
  assert.deepEqual(out.results.map(r => r.artifactId), [y.id, x.id]);
  assert.equal(out.changedCount, 2);
  assert.equal(auditCount(store), before + 2);
});

test("team categories work for members and return 404 for outsiders", async t => {
  const { store, adminAccess, aliceAccess: member, bobAccess: outsider, make } = await fixture(t);
  const team = await createTeam(store, { name: "Docs" }, { access: adminAccess });
  await setTeamMembers(store, team.id, [member.userId], { access: adminAccess });
  const category = await createCategory(store, { name: "Shared", scope: "team", teamId: team.id }, { access: member });
  const x = await make("x", member);
  const out = await setCategoryMemberships(store, [{ categoryId: category.id, artifactId: x.id, present: true }], { access: member });
  assert.equal(out.results[0].scope, "team");
  assert.equal(out.results[0].teamId, team.id);
  assert.equal(out.changedCount, 1);
  const y = await make("y", outsider);
  await assert.rejects(setCategoryMemberships(store, [{ categoryId: category.id, artifactId: y.id, present: true }], { access: outsider }), { code: "CATEGORY_NOT_FOUND", statusCode: 404 });
});
