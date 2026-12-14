import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  createStore, openDatabase, createArtifact, updateArtifact, getArtifact, createUser, createTeam, setTeamMembers,
  setAccessMode, setArtifactSharing, getArtifactSharing, awaitEmbeddingIndexing, listNotifications
} from "../src/lib/storage.js";
import { getArtifactDefaults, getArtifactDefaultsState, setArtifactDefaults } from "../src/lib/artifact-defaults.js";
import { exportStoreToString, importStoreFromString } from "../src/lib/backup.js";
import { installSamples } from "../src/lib/samples.js";
import { createSourceExplainer } from "../src/lib/explainer-service.js";

process.env.ARTIFACTY_EMBEDDINGS_PROVIDER = "disabled";

async function fixture(t) {
  const home = await mkdtemp(path.join(tmpdir(), "artifacty-defaults-"));
  const store = createStore({ home });
  t.after(async () => { await awaitEmbeddingIndexing(store); await rm(home, { recursive: true, force: true }); });
  return store;
}

// An administrator, a team member, a non-member, and two teams.
async function people(store) {
  const admin = await createUser(store, { email: "admin@example.test", password: "fixture-password-1", role: "admin" });
  const member = await createUser(store, { email: "member@example.test", password: "fixture-password-2", role: "user" });
  const outsider = await createUser(store, { email: "outsider@example.test", password: "fixture-password-3", role: "user" });
  const adminAccess = { userId: admin.id, role: "admin" };
  const research = await createTeam(store, { name: "Research" }, { access: adminAccess });
  const design = await createTeam(store, { name: "Design" }, { access: adminAccess });
  await setTeamMembers(store, research.id, [member.id], { access: adminAccess });
  return { admin, member, outsider, adminAccess, research, design, memberAccess: { userId: member.id, role: "user" }, outsiderAccess: { userId: outsider.id, role: "user" } };
}

function query(store, sql, ...params) {
  const db = openDatabase(store);
  try { return db.prepare(sql).all(...params); } finally { db.close(); }
}

test("built-in defaults apply without persisting a value", async (t) => {
  const store = await fixture(t);
  assert.deepEqual(await getArtifactDefaults(store), { visibility: "team", autoShareTeams: [], sharePermission: "read", mcpShareConfirmation: "ask" });
  assert.deepEqual(await getArtifactDefaultsState(store), { defaults: { visibility: "team", autoShareTeams: [], sharePermission: "read", mcpShareConfirmation: "ask" }, corrupt: false });
  assert.equal(query(store, "SELECT value FROM meta WHERE key = 'artifact_defaults'").length, 0);
  assert.equal((await createArtifact(store, { title: "Plain", content: "hello" })).visibility, "team");
});

test("saving validates input, de-duplicates teams, and audits each change once", async (t) => {
  const store = await fixture(t);
  const { adminAccess, memberAccess, research, design } = await people(store);
  const invalid = [null, [], "team", { unknown: true }, { visibility: "everyone" }, { sharePermission: "admin" },
    { autoShareTeams: "x" }, { autoShareTeams: [{ teamId: research.id }] }, { autoShareTeams: [{ teamId: "", permission: "read" }] },
    { autoShareTeams: [{ teamId: research.id, permission: "read", extra: 1 }] }, { mcpShareConfirmation: "never" }, { mcpShareConfirmation: true }];
  for (const input of invalid) {
    await assert.rejects(setArtifactDefaults(store, input, { access: adminAccess }), { code: "INVALID_INPUT", statusCode: 400 });
  }
  await assert.rejects(setArtifactDefaults(store, { autoShareTeams: [{ teamId: "missing-team", permission: "read" }] }, { access: adminAccess }), { statusCode: 400, message: /Unknown team/ });
  const many = Array.from({ length: 11 }, (_, index) => ({ teamId: `team-${index}`, permission: "read" }));
  await assert.rejects(setArtifactDefaults(store, { autoShareTeams: many }, { access: adminAccess }), { code: "INVALID_INPUT", message: /at most 10/ });
  await assert.rejects(setArtifactDefaults(store, { visibility: "private" }, { access: memberAccess }), { statusCode: 403 });
  assert.deepEqual(await getArtifactDefaults(store), { visibility: "team", autoShareTeams: [], sharePermission: "read", mcpShareConfirmation: "ask" });

  const saved = await setArtifactDefaults(store, {
    visibility: " PRIVATE ", sharePermission: "comment",
    autoShareTeams: [{ teamId: research.id, permission: "read" }, { teamId: design.id, permission: "comment" }, { teamId: research.id, permission: "edit" }]
  }, { access: adminAccess, audit: { actor: "admin@example.test", surface: "test" } });
  assert.deepEqual(saved, { visibility: "private", autoShareTeams: [{ teamId: research.id, permission: "edit" }, { teamId: design.id, permission: "comment" }], sharePermission: "comment", mcpShareConfirmation: "ask" });
  assert.deepEqual(await getArtifactDefaults(store), saved);
  // Fields left out keep their current value; saving the same value is not a change.
  assert.deepEqual(await setArtifactDefaults(store, { sharePermission: "comment" }, { access: adminAccess }), saved);
  assert.deepEqual((await setArtifactDefaults(store, { visibility: "public" }, { access: adminAccess })).autoShareTeams, saved.autoShareTeams);
  const audits = query(store, "SELECT actor, metadata_json FROM audit_log WHERE action = 'artifact-defaults-change' ORDER BY created_at");
  assert.equal(audits.length, 2);
  assert.equal(audits[0].actor, "admin@example.test");
  const first = JSON.parse(audits[0].metadata_json);
  assert.deepEqual(first.previous, { visibility: "team", autoShareTeams: [], sharePermission: "read", mcpShareConfirmation: "ask" });
  assert.deepEqual(first.next, saved);
  // Trusted local callers (no access context) may also save, as with other admin settings.
  assert.equal((await setArtifactDefaults(store, { visibility: "team" })).visibility, "team");
});

test("a corrupt stored value never blocks creation and can be repaired", async (t) => {
  const store = await fixture(t);
  const { adminAccess } = await people(store);
  for (const value of ["not json", '{"visibility":"everyone"}', '{"autoShareTeams":[{"teamId":"x"}]}', "[]", '{"mcpShareConfirmation":"silent"}']) {
    const db = openDatabase(store);
    try { db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('artifact_defaults', ?)").run(value); } finally { db.close(); }
    assert.deepEqual(await getArtifactDefaultsState(store), { defaults: { visibility: "team", autoShareTeams: [], sharePermission: "read", mcpShareConfirmation: "ask" }, corrupt: true });
    const created = await createArtifact(store, { title: `After ${value}`, content: "still works", access: adminAccess });
    assert.equal(created.visibility, "team");
  }
  // Saving the same value as the fallback still replaces the corrupt row.
  await setArtifactDefaults(store, { visibility: "team" }, { access: adminAccess });
  assert.equal((await getArtifactDefaultsState(store)).corrupt, false);
  const audit = query(store, "SELECT metadata_json FROM audit_log WHERE action = 'artifact-defaults-change'");
  assert.equal(audit.length, 1);
  assert.equal(JSON.parse(audit[0].metadata_json).previous, null);
});

test("default visibility applies only when the creator omits it and never on update", async (t) => {
  const store = await fixture(t);
  const { adminAccess } = await people(store);
  await setArtifactDefaults(store, { visibility: "private" }, { access: adminAccess });
  for (const visibility of [undefined, null, ""]) {
    assert.equal((await createArtifact(store, { title: "Default", content: "x", visibility, access: adminAccess })).visibility, "private");
  }
  const explicit = await createArtifact(store, { title: "Explicit", content: "x", visibility: "public", access: adminAccess });
  assert.equal(explicit.visibility, "public");
  await setArtifactDefaults(store, { visibility: "team" }, { access: adminAccess });
  const updated = await updateArtifact(store, explicit.id, { content: "y", access: adminAccess });
  assert.equal(updated.visibility, "public");
  assert.equal((await getArtifact(store, explicit.id)).visibility, "public");
});

test("automatic team shares are created with the artifact, audited, and send no notifications", async (t) => {
  const store = await fixture(t);
  const { admin, adminAccess, member, memberAccess, outsiderAccess, research, design } = await people(store);
  await setAccessMode(store, "private", { access: adminAccess });
  await setArtifactDefaults(store, { autoShareTeams: [{ teamId: research.id, permission: "edit" }, { teamId: design.id, permission: "read" }] }, { access: adminAccess });
  const artifact = await createArtifact(store, { title: "Lab notes", content: "result", ownerUserId: admin.id, access: adminAccess, audit: { actor: "admin@example.test" } });
  const shares = query(store, "SELECT team_id, user_id, permission FROM artifact_shares WHERE artifact_id = ? ORDER BY permission", artifact.id);
  assert.deepEqual(shares.map((row) => [row.team_id, row.user_id, row.permission]), [[research.id, null, "edit"], [design.id, null, "read"]]);
  const audit = query(store, "SELECT action, metadata_json FROM audit_log WHERE artifact_id = ?", artifact.id);
  assert.deepEqual(audit.map((row) => row.action), ["create"]);
  assert.deepEqual(JSON.parse(audit[0].metadata_json).autoShares, [{ teamId: research.id, permission: "edit" }, { teamId: design.id, permission: "read" }]);
  assert.equal((await listNotifications(store, { access: memberAccess })).notifications.length, 0);
  assert.equal(query(store, "SELECT COUNT(*) AS count FROM notifications")[0].count, 0);
  // Private mode: the team member can read and edit; a non-member cannot read.
  assert.equal((await getArtifact(store, artifact.id, { access: memberAccess })).content, "result");
  assert.equal((await updateArtifact(store, artifact.id, { content: "member edit", access: memberAccess })).latestVersion, 2);
  await assert.rejects(getArtifact(store, artifact.id, { access: outsiderAccess }), { statusCode: 404 });
  assert.ok(member);
});

test("automatic sharing skips deleted teams and rolls back with a failed create", async (t) => {
  const store = await fixture(t);
  const { adminAccess, research, design } = await people(store);
  await setArtifactDefaults(store, { autoShareTeams: [{ teamId: research.id, permission: "comment" }, { teamId: design.id, permission: "read" }] }, { access: adminAccess });
  const db = openDatabase(store);
  try { db.prepare("DELETE FROM teams WHERE id = ?").run(design.id); } finally { db.close(); }
  assert.deepEqual((await getArtifactDefaults(store)).autoShareTeams, [{ teamId: research.id, permission: "comment" }]);
  const artifact = await createArtifact(store, { title: "After delete", content: "x", access: adminAccess });
  assert.deepEqual(query(store, "SELECT team_id FROM artifact_shares WHERE artifact_id = ?", artifact.id).map((row) => row.team_id), [research.id]);
  // A create that fails inside the transaction leaves no artifact and no share rows behind.
  const before = query(store, "SELECT COUNT(*) AS count FROM artifact_shares")[0].count;
  await assert.rejects(createArtifact(store, { title: "Broken", content: "x", access: adminAccess, relations: [{ toId: "missing-artifact", relation: "references" }] }));
  assert.equal(query(store, "SELECT COUNT(*) AS count FROM artifact_shares")[0].count, before);
  assert.equal(query(store, "SELECT COUNT(*) AS count FROM artifacts WHERE title = 'Broken'")[0].count, 0);
});

test("sample manuals and private explanations are not shared automatically", async (t) => {
  const store = await fixture(t);
  const { admin, adminAccess, research } = await people(store);
  await setArtifactDefaults(store, { visibility: "private", autoShareTeams: [{ teamId: research.id, permission: "read" }] }, { access: adminAccess });
  const samples = await installSamples(store, { access: adminAccess, catalog: [{ key: "guide", title: "Guide", content: "# Guide", format: "markdown" }] });
  const sample = await getArtifact(store, samples.artifactIds[0]);
  assert.equal(sample.visibility, "team");
  assert.equal(query(store, "SELECT COUNT(*) AS count FROM artifact_shares WHERE artifact_id = ?", sample.id)[0].count, 0);
  const source = await createArtifact(store, { title: "Source", content: "# Queue\n\nJobs wait.", format: "markdown", ownerUserId: admin.id, access: adminAccess });
  const document = { schemaVersion: 1, goal: "Understand queues", summary: "Follow the work", limitations: [], blocks: [{ id: "flow", title: "Flow", type: "steps", items: [{ id: "queue", label: "Queue", explanation: "Jobs wait.", basis: "source", citation: "Queue" }] }] };
  const explanation = await createSourceExplainer(store, { sourceId: source.id, explainer: document }, { access: adminAccess });
  assert.equal(explanation.visibility, "private");
  assert.equal(query(store, "SELECT COUNT(*) AS count FROM artifact_shares WHERE artifact_id = ?", explanation.id)[0].count, 0);
  assert.equal(query(store, "SELECT COUNT(*) AS count FROM artifact_shares WHERE artifact_id = ?", source.id)[0].count, 1);
});

test("shares without a permission use the default share permission; existing shares keep theirs", async (t) => {
  const store = await fixture(t);
  const { admin, adminAccess, member, research, design } = await people(store);
  const artifact = await createArtifact(store, { title: "Shared", content: "x", ownerUserId: admin.id, access: adminAccess });
  await setArtifactSharing(store, artifact.id, { teamIds: [design.id] }, { access: adminAccess });
  await setArtifactDefaults(store, { sharePermission: "comment" }, { access: adminAccess });
  assert.deepEqual((await getArtifactSharing(store, artifact.id, { access: adminAccess, includePermissions: true })).teamPermissions, { [design.id]: "read" });
  await setArtifactSharing(store, artifact.id, { userIds: [member.id], teamIds: [research.id, design.id], teamPermissions: { [design.id]: "edit" } }, { access: adminAccess });
  const sharing = await getArtifactSharing(store, artifact.id, { access: adminAccess, includePermissions: true });
  assert.deepEqual(sharing.userPermissions, { [member.id]: "comment" });
  assert.deepEqual(sharing.teamPermissions, { [research.id]: "comment", [design.id]: "edit" });
  const audit = query(store, "SELECT metadata_json FROM audit_log WHERE action = 'artifact-sharing-change' ORDER BY created_at DESC LIMIT 1");
  assert.deepEqual(JSON.parse(audit[0].metadata_json).teamPermissions, { [research.id]: "comment", [design.id]: "edit" });
});

test("full backups carry the artifact defaults", async (t) => {
  const store = await fixture(t), target = await fixture(t);
  const { adminAccess, research } = await people(store);
  const saved = await setArtifactDefaults(store, { visibility: "private", sharePermission: "edit", autoShareTeams: [{ teamId: research.id, permission: "comment" }] }, { access: adminAccess });
  await importStoreFromString(target, await exportStoreToString(store, { scope: "full" }), { confirm: "replace-all" });
  assert.deepEqual(await getArtifactDefaults(target), saved);
});

test("CLI publish and import without --visibility use the defaults and auto-share", async (t) => {
  const store = await fixture(t);
  const { adminAccess, research } = await people(store);
  await setArtifactDefaults(store, { visibility: "private", autoShareTeams: [{ teamId: research.id, permission: "read" }] }, { access: adminAccess });
  const env = { ...process.env, ARTIFACTY_HOME: store.home };
  delete env.ARTIFACTY_DATABASE_URL;
  delete env.ARTIFACTY_URL;
  const run = async (...args) => JSON.parse((await promisify(execFile)(process.execPath, ["src/cli.js", ...args], { env })).stdout);
  const published = await run("publish", "--title", "CLI notes", "--content", "hello");
  const imported = await run("import", "--agent", "generic", "--title", "CLI import", "--content", "# Imported");
  const explicit = await run("publish", "--title", "CLI public", "--content", "hello", "--visibility", "public");
  assert.equal(published.visibility, "private");
  assert.equal(imported.visibility, "private");
  assert.equal(explicit.visibility, "public");
  for (const artifact of [published, imported, explicit]) {
    assert.deepEqual(query(store, "SELECT team_id FROM artifact_shares WHERE artifact_id = ?", artifact.id).map((row) => row.team_id), [research.id]);
  }
});

test("the MCP share confirmation setting round-trips, keeps other fields, and is audited", async (t) => {
  const store = await fixture(t);
  const { adminAccess, research } = await people(store);
  await setArtifactDefaults(store, { autoShareTeams: [{ teamId: research.id, permission: "read" }] }, { access: adminAccess });
  const saved = await setArtifactDefaults(store, { mcpShareConfirmation: " Notify " }, { access: adminAccess });
  assert.equal(saved.mcpShareConfirmation, "notify");
  assert.deepEqual(saved.autoShareTeams, [{ teamId: research.id, permission: "read" }]);
  assert.equal((await getArtifactDefaults(store)).mcpShareConfirmation, "notify");
  // Saving another field keeps the setting.
  assert.equal((await setArtifactDefaults(store, { sharePermission: "edit" }, { access: adminAccess })).mcpShareConfirmation, "notify");
  const audits = query(store, "SELECT metadata_json FROM audit_log WHERE action = 'artifact-defaults-change' ORDER BY created_at");
  assert.equal(JSON.parse(audits[1].metadata_json).previous.mcpShareConfirmation, "ask");
  assert.equal(JSON.parse(audits[1].metadata_json).next.mcpShareConfirmation, "notify");
  // A stored value without the field (saved by 0.27.0) reads as "ask".
  const db = openDatabase(store);
  try { db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('artifact_defaults', ?)").run(JSON.stringify({ visibility: "team", autoShareTeams: [], sharePermission: "read" })); } finally { db.close(); }
  assert.deepEqual(await getArtifactDefaultsState(store), { defaults: { visibility: "team", autoShareTeams: [], sharePermission: "read", mcpShareConfirmation: "ask" }, corrupt: false });
});
