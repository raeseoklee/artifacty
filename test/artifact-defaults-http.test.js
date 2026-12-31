import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { startServer } from "../src/server.js";
import { createUser, createSession, createApiToken, createTeam, createArtifact, getArtifactSharing, openDatabase, awaitEmbeddingIndexing } from "../src/lib/storage.js";
import { getArtifactDefaults, setArtifactDefaults } from "../src/lib/artifact-defaults.js";

process.env.ARTIFACTY_EMBEDDINGS_PROVIDER = "disabled";

async function fixture(t) {
  const home = await mkdtemp(path.join(tmpdir(), "artifacty-defaults-http-"));
  const app = await startServer({ home, port: 0 });
  t.after(async () => { await app.close(); await awaitEmbeddingIndexing(app.store); await rm(home, { recursive: true, force: true }); });
  const admin = await createUser(app.store, { email: "admin@example.test", password: "fixture-password-123", role: "admin" });
  const member = await createUser(app.store, { email: "member@example.test", password: "fixture-password-456", role: "user" });
  const adminAccess = { userId: admin.id, role: "admin" };
  const research = await createTeam(app.store, { name: "Research Lab" }, { access: adminAccess });
  const design = await createTeam(app.store, { name: "Design" }, { access: adminAccess });
  const cookie = `artifacty_session=${(await createSession(app.store, admin.id)).token}`;
  const memberCookie = `artifacty_session=${(await createSession(app.store, member.id)).token}`;
  const token = (await createApiToken(app.store, admin.id, { name: "API administrator" })).token;
  const request = async (route, options = {}) => {
    const response = await fetch(`${app.url}${route}`, { redirect: "manual", ...options });
    return { status: response.status, headers: response.headers, body: await response.text() };
  };
  const form = (route, fields, headers = {}) => request(route, {
    method: "POST",
    headers: { cookie, origin: app.url, "content-type": "application/x-www-form-urlencoded", ...headers },
    body: new URLSearchParams(fields)
  });
  return { app, admin, member, adminAccess, research, design, cookie, memberCookie, token, request, form };
}

const selectedOption = (html, name) => {
  const select = new RegExp(`<select name="${name}"[^>]*>([\\s\\S]*?)</select>`).exec(html)?.[1] || "";
  return /<option value="([^"]+)" selected>/.exec(select)?.[1];
};

test("admin access page shows the defaults section and saves it with the locale kept", async (t) => {
  const { app, research, design, request, form, cookie } = await fixture(t);
  const page = await request("/admin/access", { headers: { cookie } });
  assert.equal(page.status, 200);
  assert.match(page.body, /id="artifact-defaults"/);
  assert.match(page.body, /Defaults for new artifacts/);
  assert.match(page.body, /action="\/admin\/access\/artifact-defaults"/);
  assert.match(page.body, /Team: every signed-in user can open it\./);
  assert.match(page.body, /<script type="module" src="\/assets\/artifact-defaults.js\?v=[\d.]+">/);
  assert.equal((await request("/assets/artifact-defaults.js")).status, 200);

  const fields = new URLSearchParams([["visibility", "private"], ["sharePermission", "comment"],
    ["autoShareTeamId", research.id], ["autoSharePermission", "edit"],
    ["autoShareTeamId", ""], ["autoSharePermission", "read"],
    ["autoShareTeamId", design.id], ["autoSharePermission", "read"], ["mcpShareConfirmation", "notify"], ["lang", "ko"]]);
  const saved = await form("/admin/access/artifact-defaults", fields);
  assert.equal(saved.status, 303);
  assert.equal(saved.headers.get("location"), "/admin/access?saved=artifact-defaults&lang=ko#artifact-defaults");
  assert.deepEqual(await getArtifactDefaults(app.store), {
    visibility: "private", sharePermission: "comment",
    autoShareTeams: [{ teamId: research.id, permission: "edit" }, { teamId: design.id, permission: "read" }],
    mcpShareConfirmation: "notify"
  });
  const after = await request("/admin/access?saved=artifact-defaults&lang=ko", { headers: { cookie } });
  assert.match(after.body, /새 아티팩트 기본값/);
  assert.match(after.body, /기본값을 저장했습니다\./);
  assert.equal(selectedOption(after.body, "visibility"), "private");
  assert.equal(selectedOption(after.body, "sharePermission"), "comment");
  assert.match(after.body, /MCP 공유 전 확인/);
  assert.match(after.body, /name="mcpShareConfirmation" value="notify" checked/);
  assert.doesNotMatch(after.body, /name="mcpShareConfirmation" value="ask" checked/);
  assert.match(after.body, new RegExp(`<option value="${research.id}" selected>Research Lab</option>`));

  // Clearing every row removes automatic sharing.
  await form("/admin/access/artifact-defaults", { visibility: "team", sharePermission: "read", autoShareTeamId: "", autoSharePermission: "read", mcpShareConfirmation: "ask" });
  assert.deepEqual(await getArtifactDefaults(app.store), { visibility: "team", autoShareTeams: [], sharePermission: "read", mcpShareConfirmation: "ask" });
  const invalid = await form("/admin/access/artifact-defaults", { visibility: "everyone", sharePermission: "read" }, { accept: "application/json" });
  assert.equal(invalid.status, 400);
  assert.equal((await getArtifactDefaults(app.store)).visibility, "team");
});

test("only same-origin administrators can change the defaults", async (t) => {
  const { app, request, form, memberCookie, token } = await fixture(t);
  assert.equal((await request("/admin/access", { headers: { cookie: memberCookie } })).status, 403);
  assert.equal((await form("/admin/access/artifact-defaults", { visibility: "private", sharePermission: "read" }, { cookie: memberCookie })).status, 403);
  // Without a browser session (an API token is not one), the route sends the caller to sign in.
  for (const headers of [{ cookie: "" }, { cookie: "", authorization: `Bearer ${token}` }]) {
    const response = await form("/admin/access/artifact-defaults", { visibility: "private", sharePermission: "read" }, headers);
    assert.ok(response.status === 303 ? response.headers.get("location").startsWith("/login") : [401, 403].includes(response.status));
  }
  for (const origin of ["https://evil.example", "null"]) {
    assert.equal((await form("/admin/access/artifact-defaults", { visibility: "private", sharePermission: "read" }, { origin })).status, 403);
  }
  assert.deepEqual(await getArtifactDefaults(app.store), { visibility: "team", autoShareTeams: [], sharePermission: "read", mcpShareConfirmation: "ask" });
});

test("an empty team list shows a link to the Teams section", async (t) => {
  const home = await mkdtemp(path.join(tmpdir(), "artifacty-defaults-http-empty-"));
  const app = await startServer({ home, port: 0 });
  t.after(async () => { await app.close(); await rm(home, { recursive: true, force: true }); });
  const admin = await createUser(app.store, { email: "admin@example.test", password: "fixture-password-123", role: "admin" });
  const cookie = `artifacty_session=${(await createSession(app.store, admin.id)).token}`;
  const body = await (await fetch(`${app.url}/admin/access`, { headers: { cookie } })).text();
  assert.match(body, /No teams exist yet\./);
  assert.match(body, /<a href="#access-teams">Go to Teams<\/a>/);
  assert.match(body, /id="access-teams"/);
  assert.doesNotMatch(body, /name="autoShareTeamId"/);
});

test("browser forms preselect the default visibility and the API applies the defaults", async (t) => {
  const { app, adminAccess, research, request, cookie, form, token } = await fixture(t);
  await setArtifactDefaults(app.store, { visibility: "private", autoShareTeams: [{ teamId: research.id, permission: "comment" }] }, { access: adminAccess });
  for (const route of ["/new", "/import", "/collections/new"]) {
    const page = await request(route, { headers: { cookie } });
    assert.equal(page.status, 200, route);
    assert.equal(selectedOption(page.body, "visibility"), "private", route);
  }
  const created = await request("/api/artifacts", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, origin: app.url, "content-type": "application/json" },
    body: JSON.stringify({ title: "API create", content: "hello", format: "text" })
  });
  assert.equal(created.status, 201);
  const artifact = JSON.parse(created.body);
  assert.equal(artifact.visibility, "private");
  assert.deepEqual((await getArtifactSharing(app.store, artifact.id, { includePermissions: true })).teamPermissions, { [research.id]: "comment" });
  const explicit = JSON.parse((await request("/api/artifacts", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, origin: app.url, "content-type": "application/json" },
    body: JSON.stringify({ title: "API explicit", content: "hello", format: "text", visibility: "public" })
  })).body);
  assert.equal(explicit.visibility, "public");
  // The browser form posts the select value; an omitted field falls back to the default.
  const browser = await form("/new", { title: "Browser create", content: "hello", format: "text" });
  assert.equal(browser.status, 303);
  const browserId = decodeURIComponent(browser.headers.get("location").split("/").pop());
  const db = openDatabase(app.store);
  try { assert.equal(db.prepare("SELECT visibility FROM artifacts WHERE id = ?").get(browserId).visibility, "private"); } finally { db.close(); }
});

test("the sharing page preselects the default permission and shows automatic sharing", async (t) => {
  const { app, admin, member, adminAccess, research, design, request, form, cookie } = await fixture(t);
  const artifact = await createArtifact(app.store, { title: "Shared notes", content: "x", ownerUserId: admin.id, access: adminAccess });
  await setArtifactDefaults(app.store, { sharePermission: "edit", autoShareTeams: [{ teamId: research.id, permission: "edit" }] }, { access: adminAccess });
  const page = await request(`/artifacts/${artifact.id}/sharing`, { headers: { cookie } });
  assert.equal(page.status, 200);
  assert.equal(selectedOption(page.body, `userPermission:${member.id}`), "edit");
  assert.equal(selectedOption(page.body, `teamPermission:${design.id}`), "edit");
  assert.match(page.body, /New artifacts are shared automatically with: Research Lab \(Edit\)\./);
  // A caller that omits the permission field gets the default.
  const saved = await form(`/artifacts/${artifact.id}/sharing`, new URLSearchParams([["teamIds", design.id], ["userIds", member.id], ["userPermission:" + member.id, "read"]]));
  assert.equal(saved.status, 303);
  const sharing = await getArtifactSharing(app.store, artifact.id, { includePermissions: true });
  assert.deepEqual(sharing.teamPermissions, { [design.id]: "edit" });
  assert.deepEqual(sharing.userPermissions, { [member.id]: "read" });
  const again = await request(`/artifacts/${artifact.id}/sharing`, { headers: { cookie } });
  assert.equal(selectedOption(again.body, `userPermission:${member.id}`), "read");
});
