import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { startServer } from "../src/server.js";
import {
  createStore, createUser, createSession, createApiToken, createTeam, createArtifact, getArtifact, getArtifactSharing,
  setArtifactSharing, makeArtifactPrivate, setAccessMode, openDatabase, awaitEmbeddingIndexing
} from "../src/lib/storage.js";
import { setArtifactDefaults } from "../src/lib/artifact-defaults.js";
import { createShareLink, setShareLinkPolicy } from "../src/lib/share-links.js";

process.env.ARTIFACTY_EMBEDDINGS_PROVIDER = "disabled";
const run = promisify(execFile);

function query(store, sql, ...params) {
  const db = openDatabase(store);
  try { return db.prepare(sql).all(...params); } finally { db.close(); }
}

async function people(store) {
  const admin = await createUser(store, { email: "admin@example.test", password: "fixture-password-1", role: "admin" });
  const owner = await createUser(store, { email: "owner@example.test", password: "fixture-password-2", role: "user" });
  const other = await createUser(store, { email: "other@example.test", password: "fixture-password-3", role: "user" });
  const adminAccess = { userId: admin.id, role: "admin" };
  const research = await createTeam(store, { name: "연구소" }, { access: adminAccess });
  return { admin, owner, other, adminAccess, research, ownerAccess: { userId: owner.id, role: "user" }, otherAccess: { userId: other.id, role: "user" } };
}

async function storeFixture(t, prefix) {
  const home = await mkdtemp(path.join(tmpdir(), prefix));
  const store = createStore({ home });
  t.after(async () => { await awaitEmbeddingIndexing(store); await rm(home, { recursive: true, force: true }); });
  return { home, store };
}

test("createArtifact applies automatic team shares for autoShare true or omitted, and none for false", async (t) => {
  const { store } = await storeFixture(t, "artifacty-autoshare-");
  const { ownerAccess, adminAccess, research } = await people(store);
  // Without automatic teams, every value creates no shares.
  for (const autoShare of [true, false, undefined]) {
    const artifact = await createArtifact(store, { title: `No teams ${autoShare}`, content: "x", access: ownerAccess, autoShare });
    assert.deepEqual(artifact.sharing, { autoShared: [] });
  }
  await setArtifactDefaults(store, { autoShareTeams: [{ teamId: research.id, permission: "read" }] }, { access: adminAccess });
  const omitted = await createArtifact(store, { title: "Omitted", content: "x", access: ownerAccess });
  const yes = await createArtifact(store, { title: "Yes", content: "x", access: ownerAccess, autoShare: true });
  const no = await createArtifact(store, { title: "No", content: "x", access: ownerAccess, autoShare: false });
  const expected = [{ teamId: research.id, teamName: "연구소", permission: "read" }];
  assert.deepEqual(omitted.sharing.autoShared, expected);
  assert.deepEqual(yes.sharing.autoShared, expected);
  assert.deepEqual(no.sharing.autoShared, []);
  assert.deepEqual((await getArtifactSharing(store, no.id, { includePermissions: true })).teamIds, []);
  assert.deepEqual((await getArtifactSharing(store, yes.id, { includePermissions: true })).teamPermissions, { [research.id]: "read" });
  // skipAutoShare still works for internal callers, and autoShare wins when both are given.
  assert.deepEqual((await createArtifact(store, { title: "Internal", content: "x", skipAutoShare: true })).sharing.autoShared, []);
  assert.deepEqual((await createArtifact(store, { title: "Both", content: "x", skipAutoShare: true, autoShare: true })).sharing.autoShared, expected);
  await assert.rejects(createArtifact(store, { title: "Bad", content: "x", autoShare: "false" }), { code: "INVALID_INPUT", statusCode: 400 });
  // The create audit row records only the shares that were applied.
  const audit = query(store, "SELECT metadata_json FROM audit_log WHERE action = 'create' AND artifact_id = ?", no.id);
  assert.equal(JSON.parse(audit[0].metadata_json).autoShares, undefined);
});

test("makeArtifactPrivate removes every share, sets private visibility, and writes one audit row", async (t) => {
  const { store } = await storeFixture(t, "artifacty-make-private-");
  const { owner, other, adminAccess, ownerAccess, otherAccess, research } = await people(store);
  await setAccessMode(store, "private", { access: adminAccess });
  const artifact = await createArtifact(store, { title: "Plan", content: "x", access: ownerAccess, visibility: "team" });
  await setArtifactSharing(store, artifact.id, { userIds: [other.id], teamIds: [research.id], userPermissions: { [other.id]: "edit" } }, { access: ownerAccess });
  await assert.rejects(makeArtifactPrivate(store, artifact.id, { access: otherAccess }), { statusCode: 403 });
  assert.equal((await getArtifactSharing(store, artifact.id)).teamIds.length, 1);
  const result = await makeArtifactPrivate(store, artifact.id, { access: ownerAccess, audit: { actor: "owner", surface: "test" } });
  assert.deepEqual(result.userIds, []);
  assert.deepEqual(result.teamIds, []);
  assert.equal(result.visibility, "private");
  assert.equal(result.previousVisibility, "team");
  assert.deepEqual(result.removed, { userIds: [other.id], teamIds: [research.id] });
  assert.equal((await getArtifact(store, artifact.id)).visibility, "private");
  await assert.rejects(getArtifact(store, artifact.id, { access: otherAccess }), /not found|Not permitted/);
  const audit = query(store, "SELECT actor, metadata_json FROM audit_log WHERE action = 'artifact-make-private' AND artifact_id = ?", artifact.id);
  assert.equal(audit.length, 1);
  assert.equal(audit[0].actor, "owner");
  const metadata = JSON.parse(audit[0].metadata_json);
  assert.equal(metadata.previousVisibility, "team");
  assert.deepEqual(metadata.removedUserPermissions, { [other.id]: "edit" });
  assert.deepEqual(metadata.removedTeamPermissions, { [research.id]: "read" });
  assert.equal(query(store, "SELECT COUNT(*) AS count FROM audit_log WHERE action IN ('visibility-change', 'artifact-sharing-change') AND artifact_id = ?", artifact.id)[0].count, 1);
  // An administrator may also do it.
  const second = await createArtifact(store, { title: "Second", content: "x", access: ownerAccess });
  await setArtifactSharing(store, second.id, { userIds: [other.id], teamIds: [] }, { access: ownerAccess });
  assert.deepEqual((await makeArtifactPrivate(store, second.id, { access: adminAccess })).removed, { userIds: [other.id], teamIds: [] });
  assert.equal(owner.id, (await getArtifact(store, second.id)).ownerUserId);
});

async function httpFixture(t) {
  const home = await mkdtemp(path.join(tmpdir(), "artifacty-autoshare-http-"));
  const app = await startServer({ home, port: 0 });
  t.after(async () => { await app.close(); await awaitEmbeddingIndexing(app.store); await rm(home, { recursive: true, force: true }); });
  const ids = await people(app.store);
  const cookieFor = async (user) => `artifacty_session=${(await createSession(app.store, user.id)).token}`;
  const cookie = await cookieFor(ids.owner);
  const ownerToken = (await createApiToken(app.store, ids.owner.id, { name: "Owner API" })).token;
  const request = async (route, options = {}) => {
    const response = await fetch(`${app.url}${route}`, { redirect: "manual", ...options });
    return { status: response.status, headers: response.headers, body: await response.text() };
  };
  const form = (route, fields, sessionCookie = cookie) => request(route, {
    method: "POST",
    headers: { cookie: sessionCookie, origin: app.url, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields)
  });
  const api = (route, method, body, token = ownerToken) => request(route, {
    method, headers: { authorization: `Bearer ${token}`, origin: app.url, "content-type": "application/json" }, body: JSON.stringify(body)
  });
  return { app, ...ids, cookie, cookieFor, ownerToken, request, form, api };
}

const createdId = (response) => decodeURIComponent(response.headers.get("location").split("?")[0].split("/").pop());

test("the browser forms show the automatic sharing checkbox only when teams are configured", async (t) => {
  const { app, adminAccess, research, request, cookie, form } = await httpFixture(t);
  for (const route of ["/new", "/import", "/collections/new"]) {
    assert.doesNotMatch((await request(route, { headers: { cookie } })).body, /name="autoShare"/, route);
  }
  await setArtifactDefaults(app.store, { autoShareTeams: [{ teamId: research.id, permission: "read" }] }, { access: adminAccess });
  for (const route of ["/new", "/import", "/collections/new"]) {
    const page = await request(route, { headers: { cookie } });
    assert.match(page.body, /<input type="checkbox" name="autoShare" value="true" checked/, route);
    assert.match(page.body, /Share with the default teams: 연구소 \(Read\)/, route);
    assert.match(page.body, /name="autoShareChoice" value="1"/, route);
  }
  assert.match((await request("/new?lang=ko", { headers: { cookie } })).body, /기본 팀과 공유: 연구소 \(읽기\)/);
  // Checked: shared. Unchecked (marker only): not shared. No marker: the default applies.
  const checked = createdId(await form("/new", { title: "Checked", content: "x", format: "text", autoShareChoice: "1", autoShare: "true" }));
  const unchecked = createdId(await form("/new", { title: "Unchecked", content: "x", format: "text", autoShareChoice: "1" }));
  const legacy = createdId(await form("/new", { title: "Legacy", content: "x", format: "text" }));
  const imported = createdId(await form("/import", { agent: "generic", title: "Imported", content: "# x", autoShareChoice: "1" }));
  assert.deepEqual((await getArtifactSharing(app.store, checked)).teamIds, [research.id]);
  assert.deepEqual((await getArtifactSharing(app.store, unchecked)).teamIds, []);
  assert.deepEqual((await getArtifactSharing(app.store, legacy)).teamIds, [research.id]);
  assert.deepEqual((await getArtifactSharing(app.store, imported)).teamIds, []);
});

test("POST /api/artifacts and /api/import accept autoShare and report the applied shares", async (t) => {
  const { app, adminAccess, research, api } = await httpFixture(t);
  const none = JSON.parse((await api("/api/artifacts", "POST", { title: "Before teams", content: "x", format: "text" })).body);
  assert.deepEqual(none.sharing, { autoShared: [] });
  await setArtifactDefaults(app.store, { autoShareTeams: [{ teamId: research.id, permission: "comment" }] }, { access: adminAccess });
  const expected = [{ teamId: research.id, teamName: "연구소", permission: "comment" }];
  for (const [autoShare, shares] of [[undefined, expected], [true, expected], [false, []]]) {
    const response = await api("/api/artifacts", "POST", { title: `API ${autoShare}`, content: "x", format: "text", ...(autoShare === undefined ? {} : { autoShare }) });
    assert.equal(response.status, 201);
    const artifact = JSON.parse(response.body);
    assert.deepEqual(artifact.sharing.autoShared, shares, String(autoShare));
    assert.deepEqual((await getArtifactSharing(app.store, artifact.id)).teamIds, shares.map((entry) => entry.teamId));
  }
  const imported = await api("/api/import", "POST", { agent: "generic", title: "Imported", content: "# x", format: "markdown", autoShare: false });
  assert.equal(imported.status, 201);
  assert.deepEqual(JSON.parse(imported.body).sharing.autoShared, []);
  const invalid = await api("/api/artifacts", "POST", { title: "Bad", content: "x", autoShare: "no" });
  assert.equal(invalid.status, 400);
});

test("PATCH sharing with makePrivate and the Make private button", async (t) => {
  const { app, owner, other, admin, adminAccess, research, api, request, form, cookie, cookieFor } = await httpFixture(t);
  await setAccessMode(app.store, "private", { access: adminAccess });
  await setShareLinkPolicy(app.store, { enabledInPrivate: true }, { access: adminAccess });
  const ownerAccess = { userId: owner.id, role: "user" };
  const make = async (title) => {
    const artifact = await createArtifact(app.store, { title, content: "x", access: ownerAccess, visibility: "team" });
    await setArtifactSharing(app.store, artifact.id, { userIds: [other.id], teamIds: [research.id] }, { access: ownerAccess });
    return artifact;
  };
  const viaApi = await make("Via API");
  assert.equal((await api(`/api/artifacts/${viaApi.id}/sharing`, "PATCH", { makePrivate: true, add: { teams: [] } })).status, 400);
  assert.equal((await api(`/api/artifacts/${viaApi.id}/sharing`, "PATCH", { makePrivate: false })).status, 400);
  const otherToken = (await createApiToken(app.store, other.id, { name: "Other" })).token;
  assert.equal((await api(`/api/artifacts/${viaApi.id}/sharing`, "PATCH", { makePrivate: true }, otherToken)).status, 403);
  const patched = await api(`/api/artifacts/${viaApi.id}/sharing`, "PATCH", { makePrivate: true });
  assert.equal(patched.status, 200);
  const body = JSON.parse(patched.body);
  assert.deepEqual([body.userIds, body.teamIds, body.visibility], [[], [], "private"]);
  assert.deepEqual(body.removed, { userIds: [other.id], teamIds: [research.id] });

  const viaPage = await make("Via page");
  createShareLink(app.store, viaPage.id, {}, { access: ownerAccess });
  const page = await request(`/artifacts/${viaPage.id}/sharing`, { headers: { cookie } });
  assert.match(page.body, /<h2>Make private<\/h2>/);
  assert.match(page.body, /name="confirmMakePrivate" value="true" required/);
  assert.match(page.body, /1 active share links stay valid/);
  assert.match((await request(`/artifacts/${viaPage.id}/sharing?lang=ko`, { headers: { cookie } })).body, /비공개로 전환/);
  // Without the confirmation checkbox nothing changes.
  assert.equal((await form(`/artifacts/${viaPage.id}/sharing`, { makePrivate: "true" })).status, 400);
  assert.deepEqual((await getArtifactSharing(app.store, viaPage.id)).teamIds, [research.id]);
  // Another user cannot open the sharing page or make it private.
  assert.equal((await form(`/artifacts/${viaPage.id}/sharing`, { makePrivate: "true", confirmMakePrivate: "true" }, await cookieFor(other))).status, 403);
  const done = await form(`/artifacts/${viaPage.id}/sharing`, { makePrivate: "true", confirmMakePrivate: "true" });
  assert.equal(done.status, 303);
  assert.deepEqual(await getArtifactSharing(app.store, viaPage.id), { userIds: [], teamIds: [] });
  assert.equal((await getArtifact(app.store, viaPage.id)).visibility, "private");
  assert.match((await request(`/artifacts/${viaPage.id}/sharing`, { headers: { cookie } })).body, /already private and has no person or team shares/);
  // An administrator can use the button on someone else's artifact.
  const viaAdmin = await make("Via admin");
  assert.equal((await form(`/artifacts/${viaAdmin.id}/sharing`, { makePrivate: "true", confirmMakePrivate: "true" }, await cookieFor(admin))).status, 303);
  assert.deepEqual((await getArtifactSharing(app.store, viaAdmin.id)).userIds, []);
  assert.equal(query(app.store, "SELECT COUNT(*) AS count FROM audit_log WHERE action = 'artifact-make-private'")[0].count, 3);
});

test("the CLI --no-auto-share flag skips automatic team shares on publish and import", async (t) => {
  const { home, store } = await storeFixture(t, "artifacty-autoshare-cli-");
  const { adminAccess, research } = await people(store);
  await setArtifactDefaults(store, { autoShareTeams: [{ teamId: research.id, permission: "read" }] }, { access: adminAccess });
  const env = { ...process.env, ARTIFACTY_HOME: home };
  delete env.ARTIFACTY_DATABASE_URL;
  delete env.ARTIFACTY_URL;
  const cli = async (...args) => JSON.parse((await run(process.execPath, ["src/cli.js", ...args], { cwd: process.cwd(), env })).stdout);
  const shared = await cli("publish", "--title", "Shared", "--content", "x");
  const unshared = await cli("publish", "--title", "Unshared", "--content", "x", "--no-auto-share");
  const imported = await cli("import", "--agent", "generic", "--title", "Imported", "--content", "# x", "--no-auto-share", "--visibility", "private");
  assert.deepEqual(shared.sharing.autoShared, [{ teamId: research.id, teamName: "연구소", permission: "read" }]);
  assert.deepEqual(unshared.sharing.autoShared, []);
  assert.deepEqual(imported.sharing.autoShared, []);
  assert.equal(imported.visibility, "private");
  assert.deepEqual((await getArtifactSharing(store, unshared.id)).teamIds, []);
  assert.deepEqual((await getArtifactSharing(store, shared.id)).teamIds, [research.id]);
});
