import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { startServer } from "../src/server.js";
import { archiveArtifact, awaitEmbeddingIndexing, createArtifact, createSession, createTeam, createUser, setTeamMembers } from "../src/lib/storage.js";
import { createCategory, setCategoryArtifact } from "../src/lib/categories.js";
import { getUserPreferences } from "../src/lib/user-preferences.js";

async function fixture(t) {
  const home = await mkdtemp(path.join(tmpdir(), "artifacty-category-organizer-api-"));
  const app = await startServer({ home, port: 0 });
  t.after(async () => {
    await awaitEmbeddingIndexing();
    await app.close();
    await rm(home, { recursive: true, force: true });
  });
  const accounts = {};
  for (const name of ["admin", "owner", "member"]) {
    const user = await createUser(app.store, { name, email: `${name}@example.test`, password: "test-password-123", role: name === "admin" ? "admin" : "user" });
    accounts[name] = { user, access: { userId: user.id, role: user.role }, cookie: `artifacty_session=${(await createSession(app.store, user.id)).token}` };
  }
  const team = await createTeam(app.store, { name: "Documentation" }, { access: accounts.admin.access });
  await setTeamMembers(app.store, team.id, [accounts.owner.user.id, accounts.member.user.id], { access: accounts.admin.access });
  const request = (route, { name = "owner", method = "GET", body, origin = app.url, form = false } = {}) => fetch(`${app.url}${route}`, {
    method,
    redirect: "manual",
    headers: {
      ...(name ? { cookie: accounts[name].cookie } : {}),
      ...(method === "GET" ? {} : { origin, "content-type": form ? "application/x-www-form-urlencoded" : "application/json" })
    },
    ...(body !== undefined ? { body: form ? new URLSearchParams(body).toString() : JSON.stringify(body) } : {})
  });
  return { app, accounts, team, request };
}

test("GET /api/category-artifacts pages, searches and filters with caller-scoped categoryIds", async (t) => {
  const { app, accounts, team, request } = await fixture(t);
  const owner = accounts.owner.access;
  const make = (title, extra = {}) => createArtifact(app.store, { title, content: title, format: "markdown", visibility: "public", tags: ["notes"], access: owner, ...extra });
  const artifacts = [];
  for (let index = 0; index < 5; index += 1) artifacts.push(await make(`Plain ${index}`));
  const filed = await make("Filed report");
  const teamFiled = await make("Team report");
  const archived = await make("Old report");
  await archiveArtifact(app.store, archived.id, { access: owner });
  const personal = await createCategory(app.store, { name: "Reading" }, { access: owner });
  const shared = await createCategory(app.store, { name: "Shared", scope: "team", teamId: team.id }, { access: owner });
  const memberPrivate = await createCategory(app.store, { name: "Member only" }, { access: accounts.member.access });
  await setCategoryArtifact(app.store, personal.id, filed.id, true, { access: owner });
  await setCategoryArtifact(app.store, shared.id, filed.id, true, { access: owner });
  await setCategoryArtifact(app.store, shared.id, teamFiled.id, true, { access: owner });
  await setCategoryArtifact(app.store, memberPrivate.id, artifacts[0].id, true, { access: accounts.member.access });

  const anonymous = await request("/api/category-artifacts", { name: null });
  assert.equal(anonymous.status, 401);

  const first = await request("/api/category-artifacts?limit=3");
  assert.equal(first.status, 200);
  const firstPage = await first.json();
  assert.equal(firstPage.total, 7);
  assert.equal(firstPage.offset, 0);
  assert.equal(firstPage.limit, 3);
  assert.equal(firstPage.hasMore, true);
  assert.equal(firstPage.artifacts.length, 3);
  assert.deepEqual(Object.keys(firstPage.artifacts[0]).sort(), ["archived", "artifactType", "categoryIds", "format", "id", "tags", "title", "updatedAt"]);
  assert.equal(firstPage.artifacts[0].format, "markdown");
  assert.deepEqual(firstPage.artifacts[0].tags, ["notes"]);
  assert.equal(firstPage.artifacts[0].archived, false);
  const last = await (await request("/api/category-artifacts?limit=3&offset=6")).json();
  assert.equal(last.artifacts.length, 1);
  assert.equal(last.hasMore, false);
  const defaults = await (await request("/api/category-artifacts")).json();
  assert.equal(defaults.limit, 50);
  assert.equal(defaults.offset, 0);
  const byId = new Map(defaults.artifacts.map((artifact) => [artifact.id, artifact]));
  assert.deepEqual(new Set(byId.get(filed.id).categoryIds), new Set([personal.id, shared.id]));
  assert.deepEqual(byId.get(teamFiled.id).categoryIds, [shared.id]);
  // The member's personal category is never reported to the owner.
  assert.deepEqual(byId.get(artifacts[0].id).categoryIds, []);
  assert.equal(byId.has(archived.id), false);

  const withArchived = await (await request("/api/category-artifacts?includeArchived=true")).json();
  assert.equal(withArchived.total, 8);
  assert.equal(withArchived.artifacts.find((artifact) => artifact.id === archived.id).archived, true);

  const searched = await (await request(`/api/category-artifacts?query=${encodeURIComponent("report")}`)).json();
  assert.deepEqual(searched.artifacts.map((artifact) => artifact.title).sort(), ["Filed report", "Team report"]);

  const inCategory = await (await request(`/api/category-artifacts?categoryId=${shared.id}`)).json();
  assert.deepEqual(inCategory.artifacts.map((artifact) => artifact.id).sort(), [filed.id, teamFiled.id].sort());
  const uncategorized = await (await request("/api/category-artifacts?uncategorized=1")).json();
  assert.equal(uncategorized.total, 5);
  assert.ok(uncategorized.artifacts.every((artifact) => artifact.categoryIds.length === 0));
  assert.ok(uncategorized.artifacts.some((artifact) => artifact.id === artifacts[0].id));
  const memberUncategorized = await (await request("/api/category-artifacts?uncategorized=true", { name: "member" })).json();
  assert.equal(memberUncategorized.total, 4);
  assert.equal(memberUncategorized.artifacts.some((artifact) => artifact.id === artifacts[0].id), false);
  const memberRow = (await (await request("/api/category-artifacts", { name: "member" })).json()).artifacts.find((artifact) => artifact.id === filed.id);
  assert.deepEqual(memberRow.categoryIds, [shared.id]);

  assert.equal((await request(`/api/category-artifacts?categoryId=${personal.id}`, { name: "member" })).status, 404);
  const both = await request(`/api/category-artifacts?categoryId=${shared.id}&uncategorized=true`);
  assert.equal(both.status, 400);
  assert.equal((await both.json()).code, "INVALID_INPUT");
  for (const query of ["limit=0", "limit=101", "limit=abc", "offset=-1"]) {
    assert.equal((await request(`/api/category-artifacts?${query}`)).status, 400, query);
  }
});

test("POST /api/category-memberships applies batches atomically with dry runs and undo", async (t) => {
  const { app, accounts, request } = await fixture(t);
  const owner = accounts.owner.access;
  const artifact = await createArtifact(app.store, { title: "Mover", content: "x", format: "markdown", visibility: "public", access: owner });
  const from = await createCategory(app.store, { name: "From" }, { access: owner });
  const to = await createCategory(app.store, { name: "To" }, { access: owner });
  const memberOnly = await createCategory(app.store, { name: "Member only" }, { access: accounts.member.access });
  await setCategoryArtifact(app.store, from.id, artifact.id, true, { access: owner });
  const categoryIds = async () => (await (await request("/api/category-artifacts")).json()).artifacts[0].categoryIds;
  const move = [{ categoryId: from.id, artifactId: artifact.id, present: false }, { categoryId: to.id, artifactId: artifact.id, present: true }];

  assert.equal((await request("/api/category-memberships", { name: null, method: "POST", body: { changes: move } })).status, 401);
  assert.equal((await request("/api/category-memberships", { method: "POST", body: { changes: move }, origin: "https://foreign.example" })).status, 403);
  assert.deepEqual(await categoryIds(), [from.id]);

  const dry = await request("/api/category-memberships", { method: "POST", body: { changes: move, dryRun: true } });
  assert.equal(dry.status, 200);
  const dryResult = await dry.json();
  assert.equal(dryResult.dryRun, true);
  assert.equal(dryResult.changedCount, 2);
  assert.deepEqual(await categoryIds(), [from.id]);

  const moved = await request("/api/category-memberships", { method: "POST", body: { changes: move } });
  assert.equal(moved.status, 200);
  const movedResult = await moved.json();
  assert.equal(movedResult.dryRun, false);
  assert.equal(movedResult.changedCount, 2);
  assert.deepEqual(movedResult.results.map((item) => [item.categoryId, item.wasPresent, item.present, item.changed]), [[from.id, true, false, true], [to.id, false, true, true]]);
  assert.deepEqual(await categoryIds(), [to.id]);

  // A bad entry rejects the whole batch.
  const bad = await request("/api/category-memberships", { method: "POST", body: { changes: [{ categoryId: from.id, artifactId: artifact.id, present: true }, { categoryId: memberOnly.id, artifactId: artifact.id, present: true }] } });
  assert.equal(bad.status, 404);
  assert.deepEqual(await categoryIds(), [to.id]);
  const invalid = await request("/api/category-memberships", { method: "POST", body: { changes: [{ categoryId: from.id, artifactId: artifact.id, present: "yes" }] } });
  assert.equal(invalid.status, 400);
  assert.equal((await request("/api/category-memberships", { method: "POST", body: { changes: [] } })).status, 400);
  assert.equal((await request("/api/category-memberships", { method: "POST", body: [] })).status, 400);
  assert.equal((await request("/api/category-memberships", { method: "POST", body: { changes: move, dryRun: "yes" } })).status, 400);
  assert.deepEqual(await categoryIds(), [to.id]);

  const undone = await request("/api/category-memberships", { method: "POST", body: { changes: movedResult.undo } });
  assert.equal(undone.status, 200);
  assert.equal((await undone.json()).changedCount, 2);
  assert.deepEqual(await categoryIds(), [from.id]);
});

test("category preferences are returned with categories and saved from the account page", async (t) => {
  const { app, accounts, request } = await fixture(t);
  const categories = await (await request("/api/categories")).json();
  assert.deepEqual(categories.categories, []);
  assert.deepEqual(categories.preferences, { categoryDragDefault: "move" });

  const anonymous = await request("/account/preferences", { name: null, method: "POST", form: true, body: { categoryDragDefault: "copy" } });
  assert.equal(anonymous.status, 303);
  assert.match(anonymous.headers.get("location"), /\/login/);
  const foreign = await request("/account/preferences", { method: "POST", form: true, body: { categoryDragDefault: "copy" }, origin: "https://foreign.example" });
  assert.equal(foreign.status, 403);
  assert.deepEqual(await getUserPreferences(app.store, accounts.owner.user.id), { categoryDragDefault: "move" });

  const saved = await request("/account/preferences?lang=ko", { method: "POST", form: true, body: { categoryDragDefault: "copy" } });
  assert.equal(saved.status, 303);
  const savedLocation = new URL(saved.headers.get("location"), app.url);
  assert.equal(savedLocation.pathname, "/account");
  assert.equal(savedLocation.searchParams.get("lang"), "ko");
  assert.deepEqual(await getUserPreferences(app.store, accounts.owner.user.id), { categoryDragDefault: "copy" });
  assert.deepEqual((await (await request("/api/categories")).json()).preferences, { categoryDragDefault: "copy" });
  assert.deepEqual((await (await request("/api/categories", { name: "member" })).json()).preferences, { categoryDragDefault: "move" });
  const english = await request("/account/preferences", { method: "POST", form: true, body: { categoryDragDefault: "move" } });
  assert.equal(english.status, 303);
  assert.equal(new URL(english.headers.get("location"), app.url).pathname, "/account");

  const rejected = await request("/account/preferences", { method: "POST", form: true, body: { categoryDragDefault: "teleport" } });
  assert.equal(rejected.status, 400);
  assert.deepEqual(await getUserPreferences(app.store, accounts.owner.user.id), { categoryDragDefault: "move" });
  assert.equal((await request("/account")).status, 200);
});
