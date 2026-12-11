import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createStore, createUser, createTeam, awaitEmbeddingIndexing, setTeamMembers, createArtifact, archiveArtifact, listArtifactsPage } from "../src/lib/storage.js";
import { openPostgresDatabase } from "../src/lib/postgres-database.js";
import { createCategory, setCategoryArtifact, listArtifactCategoryIds } from "../src/lib/categories.js";
import { getUserPreferences, setUserPreferences } from "../src/lib/user-preferences.js";

const databaseUrl = process.env.ARTIFACTY_TEST_POSTGRES_URL;

async function sqliteStore(t) {
  const home = await mkdtemp(path.join(tmpdir(), "artifacty-uncategorized-"));
  t.after(async () => { await awaitEmbeddingIndexing(); await rm(home, { recursive: true, force: true }); });
  return createStore({ home });
}

async function postgresStore(t) {
  const home = await mkdtemp(path.join(tmpdir(), "artifacty-pg-uncategorized-"));
  const schema = `test_uncategorized_${randomUUID().replaceAll("-", "")}`;
  t.after(async () => {
    await awaitEmbeddingIndexing();
    const db = openPostgresDatabase({ connectionString: databaseUrl, schema });
    try { db.exec(`DROP SCHEMA ${schema} CASCADE`); } finally { db.close(); }
    await rm(home, { recursive: true, force: true });
  });
  return createStore({ home, databaseUrl, databaseSchema: schema });
}

// alice and bob share a team; carol is outside it; admin is not a member.
async function seed(store) {
  const users = {};
  for (const name of ["admin", "alice", "bob", "carol"]) {
    const user = await createUser(store, { email: `${name}@example.test`, password: "fixture-password", role: name === "admin" ? "admin" : "user" });
    users[name] = { userId: user.id, role: user.role };
  }
  const team = await createTeam(store, { name: "Docs" }, { access: users.admin });
  await setTeamMembers(store, team.id, [users.alice.userId, users.bob.userId], { access: users.admin });
  const make = (title) => createArtifact(store, { title, content: title, format: "markdown", visibility: "public", access: users.alice });
  const artifacts = {
    personal: await make("Alpha personal"),
    team: await make("Beta team"),
    bobs: await make("Gamma bobs"),
    none: await make("Delta none"),
    archived: await make("Alpha archived")
  };
  const alicePersonal = await createCategory(store, { name: "Mine" }, { access: users.alice });
  const teamCategory = await createCategory(store, { name: "Shared", scope: "team", teamId: team.id }, { access: users.alice });
  const bobPersonal = await createCategory(store, { name: "Bobs" }, { access: users.bob });
  await setCategoryArtifact(store, alicePersonal.id, artifacts.personal.id, true, { access: users.alice });
  await setCategoryArtifact(store, teamCategory.id, artifacts.team.id, true, { access: users.alice });
  await setCategoryArtifact(store, bobPersonal.id, artifacts.bobs.id, true, { access: users.bob });
  await archiveArtifact(store, artifacts.archived.id, { access: users.alice });
  return { users, artifacts, categories: { alicePersonal, teamCategory, bobPersonal } };
}

async function titles(store, filters) {
  const page = await listArtifactsPage(store, { limit: 200, ...filters });
  return page.artifacts.map((artifact) => artifact.title).sort();
}

async function assertUncategorizedFilter(store) {
  const { users, artifacts, categories } = await seed(store);
  // Another user's personal category never counts as "categorized" for alice.
  assert.deepEqual(await titles(store, { uncategorized: true, access: users.alice }), ["Delta none", "Gamma bobs"]);
  assert.deepEqual(await titles(store, { uncategorized: true, access: users.bob }), ["Alpha personal", "Delta none"]);
  // Admins see every team category, even without membership.
  assert.deepEqual(await titles(store, { uncategorized: true, access: users.admin }), ["Alpha personal", "Delta none", "Gamma bobs"]);
  assert.deepEqual(await titles(store, { uncategorized: true, access: users.carol }), ["Alpha personal", "Beta team", "Delta none", "Gamma bobs"]);
  assert.deepEqual(await titles(store, { uncategorized: true, includeArchived: true, access: users.alice }), ["Alpha archived", "Delta none", "Gamma bobs"]);
  const page = await listArtifactsPage(store, { uncategorized: true, includeArchived: true, limit: 1, access: users.alice });
  assert.equal(page.total, 3);
  assert.equal(page.artifacts.length, 1);
  // Keyword search honours the filter.
  assert.deepEqual(await titles(store, { uncategorized: true, query: "alpha", includeArchived: true, access: users.alice }), ["Alpha archived"]);
  assert.deepEqual(await titles(store, { uncategorized: true, query: "alpha", mode: "keyword", access: users.carol }), ["Alpha personal"]);
  // Without the flag nothing is narrowed.
  assert.equal((await titles(store, { access: users.alice })).length, 4);

  await assert.rejects(listArtifactsPage(store, { uncategorized: true, categoryId: categories.alicePersonal.id, access: users.alice }),
    (error) => error.code === "INVALID_INPUT" && error.statusCode === 400);
  await assert.rejects(listArtifactsPage(store, { uncategorized: true }), (error) => error.statusCode === 403);
  await assert.rejects(listArtifactsPage(store, { uncategorized: true, access: { userId: "missing", role: "user" } }), (error) => error.statusCode === 403);

  const ids = [artifacts.personal.id, artifacts.team.id, artifacts.bobs.id, artifacts.none.id];
  const forAlice = await listArtifactCategoryIds(store, ids, { access: users.alice });
  assert.deepEqual(forAlice.get(artifacts.personal.id), [categories.alicePersonal.id]);
  assert.deepEqual(forAlice.get(artifacts.team.id), [categories.teamCategory.id]);
  assert.deepEqual(forAlice.get(artifacts.bobs.id), []);
  assert.deepEqual(forAlice.get(artifacts.none.id), []);
  const forCarol = await listArtifactCategoryIds(store, ids, { access: users.carol });
  assert.deepEqual([...forCarol.values()].flat(), []);
  const forAdmin = await listArtifactCategoryIds(store, ids, { access: users.admin });
  assert.deepEqual(forAdmin.get(artifacts.team.id), [categories.teamCategory.id]);
  assert.deepEqual(forAdmin.get(artifacts.personal.id), []);
  assert.equal((await listArtifactCategoryIds(store, [], { access: users.alice })).size, 0);
  await assert.rejects(listArtifactCategoryIds(store, ids, {}), (error) => error.statusCode === 403);
  return users;
}

test("uncategorized listing excludes only the caller's accessible categories", async (t) => {
  await assertUncategorizedFilter(await sqliteStore(t));
});

test("uncategorized listing, category lookup and preferences work on PostgreSQL", { skip: !databaseUrl }, async (t) => {
  const store = await postgresStore(t);
  const users = await assertUncategorizedFilter(store);
  assert.deepEqual(await getUserPreferences(store, users.alice.userId), { categoryDragDefault: "move" });
  assert.deepEqual(await setUserPreferences(store, users.alice.userId, { categoryDragDefault: "copy" }), { categoryDragDefault: "copy" });
  assert.deepEqual(await setUserPreferences(store, users.alice.userId, { categoryDragDefault: "move" }), { categoryDragDefault: "move" });
  assert.deepEqual(await setUserPreferences(store, users.bob.userId, { categoryDragDefault: "copy" }), { categoryDragDefault: "copy" });
  assert.deepEqual(await getUserPreferences(store, users.alice.userId), { categoryDragDefault: "move" });
});
