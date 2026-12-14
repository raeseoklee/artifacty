import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { startServer } from "../src/server.js";
import { createMcpRequestHandler } from "../src/mcp-server.js";
import {
  createStore, createUser, createTeam, setTeamMembers, createArtifact, createApiToken, setUserActive, setAccessMode,
  setArtifactSharing, getArtifactSharing, mergeArtifactSharing, openDatabase, awaitEmbeddingIndexing
} from "../src/lib/storage.js";
import { setArtifactDefaults } from "../src/lib/artifact-defaults.js";

process.env.ARTIFACTY_EMBEDDINGS_PROVIDER = "disabled";

async function people(store) {
  const admin = await createUser(store, { email: "admin@example.test", password: "fixture-password-1", role: "admin" });
  const owner = await createUser(store, { email: "owner@example.test", password: "fixture-password-2", role: "user" });
  const reader = await createUser(store, { email: "reader@example.test", password: "fixture-password-3", role: "user" });
  const other = await createUser(store, { email: "other@example.test", password: "fixture-password-4", role: "user" });
  const adminAccess = { userId: admin.id, role: "admin" };
  const research = await createTeam(store, { name: "Research" }, { access: adminAccess });
  const design = await createTeam(store, { name: "Design" }, { access: adminAccess });
  await setTeamMembers(store, research.id, [other.id], { access: adminAccess });
  await setAccessMode(store, "private", { access: adminAccess });
  const artifact = await createArtifact(store, { title: "Plan", content: "x", ownerUserId: owner.id, access: { userId: owner.id, role: "user" } });
  return { admin, owner, reader, other, adminAccess, ownerAccess: { userId: owner.id, role: "user" }, research, design, artifact };
}

function query(store, sql, ...params) {
  const db = openDatabase(store);
  try { return db.prepare(sql).all(...params); } finally { db.close(); }
}

async function storeFixture(t) {
  const home = await mkdtemp(path.join(tmpdir(), "artifacty-sharing-api-"));
  const store = createStore({ home });
  t.after(async () => { await awaitEmbeddingIndexing(store); await rm(home, { recursive: true, force: true }); });
  return store;
}

test("merge keeps other shares, sets the permission it is given, and validates input", async (t) => {
  const store = await storeFixture(t);
  const { owner, reader, other, ownerAccess, research, design, artifact } = await people(store);
  await setArtifactSharing(store, artifact.id, { userIds: [reader.id], teamIds: [design.id], userPermissions: { [reader.id]: "edit" } }, { access: ownerAccess });
  await setArtifactDefaults(store, { sharePermission: "comment" });
  const added = await mergeArtifactSharing(store, artifact.id, { add: { teams: [{ id: research.id }] } }, { access: ownerAccess });
  assert.deepEqual(added.userPermissions, { [reader.id]: "edit" });
  assert.deepEqual(added.teamPermissions, { [design.id]: "read", [research.id]: "comment" });
  // An add without a permission keeps an existing grant; with one, it sets it, even lower.
  assert.equal((await mergeArtifactSharing(store, artifact.id, { add: { users: [{ id: reader.id }] } }, { access: ownerAccess })).userPermissions[reader.id], "edit");
  assert.equal((await mergeArtifactSharing(store, artifact.id, { add: { users: [{ id: reader.id, permission: "read" }] } }, { access: ownerAccess })).userPermissions[reader.id], "read");
  const removed = await mergeArtifactSharing(store, artifact.id, { remove: { teamIds: [design.id], userIds: [owner.id] } }, { access: ownerAccess });
  assert.deepEqual(removed, { userIds: [reader.id], teamIds: [research.id], userPermissions: { [reader.id]: "read" }, teamPermissions: { [research.id]: "comment" } });
  const invalid = [[], { add: [] }, { extra: 1 }, { add: { users: "x" } }, { add: { users: [{ id: reader.id, permission: "owner" }] } },
    { add: { users: [{ id: reader.id }, { id: reader.id }] } }, { add: { users: [{ id: "" }] } }, { remove: { teamIds: [1] } },
    { add: { teams: [{ id: design.id }] }, remove: { teamIds: [design.id] } }, { add: { teams: [{ id: "missing-team" }] } }];
  for (const changes of invalid) {
    await assert.rejects(mergeArtifactSharing(store, artifact.id, changes, { access: ownerAccess }), { statusCode: 400 }, JSON.stringify(changes));
  }
  await assert.rejects(mergeArtifactSharing(store, artifact.id, { add: { users: [{ id: "missing-user" }] } }, { access: ownerAccess }), { statusCode: 400 });
  await assert.rejects(mergeArtifactSharing(store, artifact.id, { add: { users: [{ id: other.id }] } }, { access: { userId: reader.id, role: "user" } }), { statusCode: 403 });
  assert.deepEqual(await getArtifactSharing(store, artifact.id, { access: ownerAccess, includePermissions: true }), removed);
});

test("merge notifies only newly added users and team members and keeps inactive users' shares", async (t) => {
  const store = await storeFixture(t);
  const { reader, other, adminAccess, ownerAccess, research, artifact } = await people(store);
  await mergeArtifactSharing(store, artifact.id, { add: { users: [{ id: reader.id }] } }, { access: ownerAccess });
  await mergeArtifactSharing(store, artifact.id, { add: { teams: [{ id: research.id, permission: "edit" }] } }, { access: ownerAccess });
  await mergeArtifactSharing(store, artifact.id, { add: { users: [{ id: reader.id, permission: "comment" }] } }, { access: ownerAccess });
  const notes = query(store, "SELECT user_id, type FROM notifications WHERE artifact_id = ? ORDER BY user_id", artifact.id);
  assert.deepEqual(notes.map((row) => [row.user_id, row.type]).sort(), [[other.id, "shared-with-me"], [reader.id, "shared-with-me"]].sort());
  const audits = query(store, "SELECT metadata_json FROM audit_log WHERE action = 'artifact-sharing-change' AND artifact_id = ?", artifact.id);
  assert.equal(audits.length, 3);
  assert.ok(JSON.parse(audits[0].metadata_json).merge);
  await setUserActive(store, reader.id, false);
  const after = await mergeArtifactSharing(store, artifact.id, { remove: { teamIds: [research.id] } }, { access: ownerAccess });
  assert.deepEqual(after.userIds, [reader.id]);
});

test("HTTP sharing API: owner and admin manage shares with tokens; others and read-only tokens cannot", async (t) => {
  const home = await mkdtemp(path.join(tmpdir(), "artifacty-sharing-http-"));
  const app = await startServer({ home, port: 0 });
  t.after(async () => { await app.close(); await awaitEmbeddingIndexing(app.store); await rm(home, { recursive: true, force: true }); });
  const { admin, owner, reader, other, research, design, artifact } = await people(app.store);
  const tokenFor = async (user, scopes) => (await createApiToken(app.store, user.id, { name: `${user.email} token`, ...(scopes ? { scopes } : {}) })).token;
  const ownerToken = await tokenFor(owner), adminToken = await tokenFor(admin), otherToken = await tokenFor(other), readOnly = await tokenFor(owner, ["read"]);
  const send = async (method, token, body, headers = {}) => {
    const response = await fetch(`${app.url}/api/artifacts/${artifact.id}/sharing`, {
      method, headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  };
  const empty = { userIds: [], teamIds: [], userPermissions: {}, teamPermissions: {} };
  assert.deepEqual(await send("GET", ownerToken), { status: 200, body: empty });
  assert.equal((await send("GET", readOnly)).status, 200);
  await setArtifactDefaults(app.store, { sharePermission: "comment" });
  const put = await send("PUT", ownerToken, { userIds: [reader.id], teamIds: [design.id], teamPermissions: { [design.id]: "edit" } });
  assert.equal(put.status, 200);
  assert.deepEqual(put.body, { userIds: [reader.id], teamIds: [design.id], userPermissions: { [reader.id]: "comment" }, teamPermissions: { [design.id]: "edit" } });
  const patch = await send("PATCH", adminToken, { add: { teams: [{ id: research.id, permission: "read" }] }, remove: { userIds: [reader.id] } });
  assert.equal(patch.status, 200);
  assert.deepEqual(patch.body.teamPermissions, { [design.id]: "edit", [research.id]: "read" });
  assert.deepEqual(patch.body.userIds, []);
  // Another user, even one who can read through a team share, cannot manage sharing.
  for (const [method, body] of [["GET"], ["PUT", empty], ["PATCH", { remove: { teamIds: [design.id] } }]]) {
    assert.equal((await send(method, otherToken, body)).status, 403, method);
  }
  for (const [method, body] of [["PUT", empty], ["PATCH", { remove: { teamIds: [design.id] } }]]) {
    const denied = await send(method, readOnly, body);
    assert.equal(denied.status, 403, method);
  }
  assert.equal((await send("PUT", ownerToken, { userIds: [] })).status, 400);
  assert.equal((await send("PUT", ownerToken, { ...empty, extra: true })).status, 400);
  assert.equal((await send("PATCH", ownerToken, { add: { teams: [{ id: "missing" }] } })).status, 400);
  assert.equal((await send("PATCH", ownerToken, { remove: { teamIds: [design.id] } }, { origin: "https://evil.example" })).status, 403);
  assert.deepEqual((await send("GET", ownerToken)).body.teamPermissions, { [design.id]: "edit", [research.id]: "read" });
  const notified = query(app.store, "SELECT user_id FROM notifications WHERE artifact_id = ? AND type = 'shared-with-me'", artifact.id).map((row) => row.user_id).sort();
  assert.deepEqual(notified, [other.id, reader.id].sort());
});

test("MCP sharing tools merge or replace for the owner and return tool errors for others", async (t) => {
  const store = await storeFixture(t);
  const { owner, reader, other, research, design, artifact } = await people(store);
  const handler = (user, scopes = ["read", "write"]) => createMcpRequestHandler({ store, auth: { type: "api-token", user, scopes } });
  const call = (user, name, args, scopes) => handler(user, scopes)({ method: "tools/call", params: { name, arguments: args } });
  const tools = (await handler(owner)({ method: "tools/list" })).tools;
  assert.equal(tools.find((tool) => tool.name === "artifacty_get_sharing").annotations.readOnlyHint, true);
  assert.ok(tools.find((tool) => tool.name === "artifacty_set_sharing").inputSchema.properties.replace);
  const readOnlyTools = (await handler(owner, ["read"])({ method: "tools/list" })).tools.map((tool) => tool.name);
  assert.ok(readOnlyTools.includes("artifacty_get_sharing"));
  assert.ok(!readOnlyTools.includes("artifacty_set_sharing"));

  const first = await call(owner, "artifacty_set_sharing", { id: artifact.id, add: { users: [{ id: reader.id, permission: "comment" }] } });
  assert.equal(first.isError, false);
  const second = await call(owner, "artifacty_set_sharing", { id: artifact.id, add: { teams: [{ id: research.id, permission: "edit" }] } });
  assert.deepEqual(second.structuredContent, { userIds: [reader.id], teamIds: [research.id], userPermissions: { [reader.id]: "comment" }, teamPermissions: { [research.id]: "edit" } });
  const replaced = await call(owner, "artifacty_set_sharing", { id: artifact.id, replace: { userIds: [], teamIds: [design.id] } });
  assert.deepEqual(replaced.structuredContent, { userIds: [], teamIds: [design.id], userPermissions: {}, teamPermissions: { [design.id]: "read" } });
  assert.deepEqual((await call(owner, "artifacty_get_sharing", { id: artifact.id }, ["read"])).structuredContent.teamIds, [design.id]);

  for (const args of [{ id: artifact.id, add: { users: [{ id: reader.id, permission: "admin" }] } }, { id: artifact.id, replace: { userIds: [] } },
    { id: artifact.id, replace: { userIds: [], teamIds: [] }, add: { users: [] } }, { add: {} }]) {
    assert.equal((await call(owner, "artifacty_set_sharing", args)).isError, true, JSON.stringify(args));
  }
  assert.equal((await call(other, "artifacty_get_sharing", { id: artifact.id })).isError, true);
  assert.equal((await call(other, "artifacty_set_sharing", { id: artifact.id, remove: { teamIds: [design.id] } })).isError, true);
  assert.equal((await call(owner, "artifacty_set_sharing", { id: artifact.id, remove: { teamIds: [design.id] } }, ["read"])).isError, true);
  assert.deepEqual((await getArtifactSharing(store, artifact.id, { includePermissions: true })).teamIds, [design.id]);
});
