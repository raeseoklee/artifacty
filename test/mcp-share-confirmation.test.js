import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createMcpRequestHandler } from "../src/mcp-server.js";
import { createApiToken, createStore, createTeam, createUser, getArtifactSharing, listArtifacts, setTeamMembers } from "../src/lib/storage.js";
import { setArtifactDefaults } from "../src/lib/artifact-defaults.js";
import { saveLanguageSettings } from "../src/lib/language-settings.js";

process.env.ARTIFACTY_EMBEDDINGS_PROVIDER = "disabled";

async function setup(t, { confirmation = "ask", teams = true } = {}) {
  const home = await mkdtemp(path.join(tmpdir(), "artifacty-mcp-share-confirm-"));
  const store = createStore({ home });
  const admin = await createUser(store, { email: "admin@example.test", password: "test-password-admin", role: "admin" });
  const member = await createUser(store, { email: "member@example.test", password: "test-password-member", role: "user" });
  const adminAccess = { userId: admin.id, role: "admin", anonymous: false };
  const team = await createTeam(store, { name: "연구소" }, { access: adminAccess });
  await setTeamMembers(store, team.id, [member.id], { access: adminAccess });
  await setArtifactDefaults(store, { autoShareTeams: teams ? [{ teamId: team.id, permission: "read" }] : [], mcpShareConfirmation: confirmation }, { access: adminAccess });
  const token = (await createApiToken(store, member.id, { name: "MCP member" })).token;
  t.after(() => rm(home, { recursive: true, force: true }));
  return { home, store, admin, adminAccess, member, team, token };
}

// Plays the MCP client over the spawned server's stdio. Responses to the
// client's own requests resolve `request`; server-initiated requests are
// queued and read with `nextServerRequest`.
function spawnClient(t, { home, token, env: extraEnv = {} }) {
  const env = { ...process.env, ARTIFACTY_HOME: home, ARTIFACTY_API_TOKEN: token, ...extraEnv };
  delete env.ARTIFACTY_URL;
  delete env.ARTIFACTY_DATABASE_URL;
  delete env.ARTIFACTY_MCP_MODE;
  delete env.ARTIFACTY_REMOTE;
  const child = spawn(process.execPath, ["src/mcp-server.js"], { cwd: process.cwd(), env, stdio: ["pipe", "pipe", "pipe"] });
  t.after(async () => {
    if (child.exitCode === null) {
      child.kill();
      await new Promise((resolve) => child.once("exit", resolve));
    }
  });
  let nextId = 1, buffer = "";
  const pending = new Map();
  const serverRequests = [];
  const notifications = [];
  let waiter = null;
  child.stdout.on("data", (chunk) => {
    buffer += chunk.toString("utf8");
    let newline;
    while ((newline = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      if (!line.trim()) continue;
      const message = JSON.parse(line);
      if (message.method && message.id !== undefined) {
        serverRequests.push(message);
        if (waiter) { const resolve = waiter; waiter = null; resolve(); }
      } else if (message.method) {
        notifications.push(message);
      } else {
        const resolver = pending.get(message.id);
        if (!resolver) continue;
        pending.delete(message.id);
        if (message.error) resolver.reject(new Error(message.error.message));
        else resolver.resolve(message.result);
      }
    }
  });
  const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  return {
    notifications,
    request(method, params) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        send({ id, method, params });
      });
    },
    async nextServerRequest() {
      if (!serverRequests.length) await new Promise((resolve) => { waiter = resolve; });
      return serverRequests.shift();
    },
    get serverRequestCount() { return serverRequests.length; },
    respond(id, result) { send({ id, result }); },
    respondError(id, code, message) { send({ id, error: { code, message } }); }
  };
}

const initialize = (client, { elicitation = false, protocolVersion = "2025-06-18" } = {}) => client.request("initialize", {
  protocolVersion, capabilities: elicitation ? { elicitation: protocolVersion === "2025-11-25" ? { form: {} } : {} } : {}, clientInfo: { name: "test-client", version: "0.0.0" }
});

const create = (client, args) => client.request("tools/call", { name: "artifacty_create", arguments: { content: "notes", format: "text", skipRelatedCheck: true, ...args } });

async function titles(store) {
  return (await listArtifacts(store, {})).map((artifact) => artifact.title).sort();
}

test("without elicitation, the ask setting refuses the create until autoShare is given", async (t) => {
  const { home, token, store, team } = await setup(t);
  const client = spawnClient(t, { home, token });
  const init = await initialize(client);
  assert.match(init.instructions, /ask the person whether this artifact should be shared with those teams/);
  const tools = (await client.request("tools/list", {})).tools;
  for (const name of ["artifacty_create", "artifacty_publish", "artifacty_import", "artifacty_collection_create"]) {
    assert.equal(tools.find((tool) => tool.name === name).inputSchema.properties.autoShare.type, "boolean", name);
  }
  assert.equal(tools.find((tool) => tool.name === "artifacty_collection_update").inputSchema.properties.autoShare, undefined);
  assert.ok(tools.find((tool) => tool.name === "artifacty_set_sharing").inputSchema.properties.makePrivate);

  const refused = await create(client, { title: "Private memo" });
  assert.equal(refused.isError, true);
  assert.equal(refused.structuredContent.code, "SHARE_CONFIRMATION_REQUIRED");
  assert.deepEqual(refused.structuredContent.teams, [{ teamId: team.id, teamName: "연구소", permission: "read" }]);
  assert.match(refused.content[0].text, /연구소 \(read\)/);
  assert.match(refused.content[0].text, /autoShare: true/);
  assert.match(refused.content[0].text, /autoShare: false/);
  for (const name of ["artifacty_publish", "artifacty_import"]) {
    const result = await client.request("tools/call", { name, arguments: { title: `Refused ${name}`, content: "x", format: "text", agent: "generic" } });
    assert.equal(result.structuredContent.code, "SHARE_CONFIRMATION_REQUIRED", name);
  }
  assert.deepEqual(await titles(store), []);

  const unshared = await create(client, { title: "Private memo", autoShare: false });
  assert.equal(unshared.isError, false);
  assert.deepEqual(unshared.structuredContent.sharing, { autoShared: [], confirmation: "argument" });
  assert.deepEqual((await getArtifactSharing(store, unshared.structuredContent.id)).teamIds, []);
  const shared = await create(client, { title: "Team memo", autoShare: true });
  assert.deepEqual(shared.structuredContent.sharing.autoShared, [{ teamId: team.id, teamName: "연구소", permission: "read" }]);
  assert.deepEqual((await getArtifactSharing(store, shared.structuredContent.id)).teamIds, [team.id]);
  const imported = await client.request("tools/call", { name: "artifacty_import", arguments: { agent: "generic", title: "Imported", content: "# x", format: "markdown", autoShare: false } });
  assert.deepEqual(imported.structuredContent.sharing.autoShared, []);
  const invalid = await create(client, { title: "Bad", autoShare: "yes" });
  assert.equal(invalid.isError, true);
  assert.equal(invalid.structuredContent.code, "invalid_arguments");
  assert.equal(client.serverRequestCount, 0);

  // makePrivate through artifacty_set_sharing.
  const madePrivate = await client.request("tools/call", { name: "artifacty_set_sharing", arguments: { id: shared.structuredContent.id, makePrivate: true } });
  assert.equal(madePrivate.isError, false);
  assert.deepEqual([madePrivate.structuredContent.teamIds, madePrivate.structuredContent.visibility], [[], "private"]);
  assert.deepEqual(madePrivate.structuredContent.removed.teamIds, [team.id]);
  const combined = await client.request("tools/call", { name: "artifacty_set_sharing", arguments: { id: shared.structuredContent.id, makePrivate: true, remove: { teamIds: [] } } });
  assert.equal(combined.isError, true);
});

test("without elicitation, the notify setting shares and returns sharingNextSteps", async (t) => {
  const { home, token, store, team } = await setup(t, { confirmation: "notify" });
  const client = spawnClient(t, { home, token });
  await initialize(client);
  const created = await create(client, { title: "Shared memo" });
  assert.equal(created.isError, false);
  assert.deepEqual(created.structuredContent.sharing, { autoShared: [{ teamId: team.id, teamName: "연구소", permission: "read" }], confirmation: "notify" });
  assert.match(created.structuredContent.sharingNextSteps, /shared automatically with: 연구소 \(read\)/);
  assert.match(created.structuredContent.sharingNextSteps, /artifacty_set_sharing/);
  assert.deepEqual((await getArtifactSharing(store, created.structuredContent.id)).teamIds, [team.id]);
  const collection = await client.request("tools/call", { name: "artifacty_collection_create", arguments: { title: "Handbook", sections: [{ id: "a", title: "A", items: [{ artifactId: created.structuredContent.id }] }] } });
  assert.equal(collection.structuredContent.sharing.confirmation, "notify");
});

test("without automatic teams, creates need no confirmation and send no elicitation", async (t) => {
  const { home, token } = await setup(t, { teams: false });
  const client = spawnClient(t, { home, token });
  await initialize(client, { elicitation: true });
  const created = await create(client, { title: "Plain" });
  assert.equal(created.isError, false);
  assert.deepEqual(created.structuredContent.sharing, { autoShared: [], confirmation: "none" });
  assert.equal(created.structuredContent.sharingNextSteps, undefined);
  assert.equal(client.serverRequestCount, 0);
});

test("with elicitation, the server asks the person and follows the answer", async (t) => {
  const { home, token, store, team } = await setup(t);
  const client = spawnClient(t, { home, token });
  await initialize(client, { elicitation: true });

  // accept + share false: created without shares.
  let pendingCall = create(client, { title: "Answer no" });
  let ask = await client.nextServerRequest();
  assert.equal(ask.method, "elicitation/create");
  assert.match(String(ask.id), /^artifacty-\d+$/);
  assert.equal(ask.params.mode, undefined, "2025-06-18 requests omit mode");
  assert.match(ask.params.message, /"Answer no"/);
  assert.match(ask.params.message, /연구소 \(Read\)/);
  assert.deepEqual(ask.params.requestedSchema.required, ["share"]);
  assert.equal(ask.params.requestedSchema.type, "object");
  assert.equal(ask.params.requestedSchema.properties.share.type, "boolean");
  assert.equal(ask.params.requestedSchema.properties.share.default, true);
  assert.match(ask.params.requestedSchema.properties.share.title, /연구소/);
  client.respond(ask.id, { action: "accept", content: { share: false } });
  let result = await pendingCall;
  assert.equal(result.isError, false);
  assert.deepEqual(result.structuredContent.sharing, { autoShared: [], confirmation: "accepted" });
  assert.deepEqual((await getArtifactSharing(store, result.structuredContent.id)).teamIds, []);

  // accept + share true: shared.
  pendingCall = create(client, { title: "Answer yes" });
  ask = await client.nextServerRequest();
  client.respond(ask.id, { action: "accept", content: { share: true } });
  result = await pendingCall;
  assert.deepEqual(result.structuredContent.sharing.autoShared, [{ teamId: team.id, teamName: "연구소", permission: "read" }]);
  assert.deepEqual((await getArtifactSharing(store, result.structuredContent.id)).teamIds, [team.id]);

  // decline: created private without shares, and the result says so.
  pendingCall = create(client, { title: "Declined" });
  ask = await client.nextServerRequest();
  client.respond(ask.id, { action: "decline" });
  result = await pendingCall;
  assert.equal(result.isError, false);
  assert.equal(result.structuredContent.visibility, "private");
  assert.deepEqual(result.structuredContent.sharing, { autoShared: [], confirmation: "declined" });
  assert.match(result.structuredContent.sharingNextSteps, /declined sharing/);
  assert.deepEqual((await getArtifactSharing(store, result.structuredContent.id)).teamIds, []);

  // cancel: tool error and nothing created.
  pendingCall = create(client, { title: "Cancelled" });
  ask = await client.nextServerRequest();
  client.respond(ask.id, { action: "cancel" });
  result = await pendingCall;
  assert.equal(result.isError, true);
  assert.equal(result.structuredContent.code, "SHARE_CONFIRMATION_CANCELLED");
  assert.ok(!(await titles(store)).includes("Cancelled"));

  // An accept without a boolean share is rejected and creates nothing.
  pendingCall = create(client, { title: "Malformed" });
  ask = await client.nextServerRequest();
  client.respond(ask.id, { action: "accept", content: { share: "yes" } });
  result = await pendingCall;
  assert.equal(result.structuredContent.code, "SHARE_CONFIRMATION_INVALID");

  // An explicit autoShare skips the question.
  result = await create(client, { title: "Explicit", autoShare: false });
  assert.equal(result.structuredContent.sharing.confirmation, "argument");
  assert.equal(client.serverRequestCount, 0);
  assert.deepEqual(await titles(store), ["Answer no", "Answer yes", "Declined", "Explicit"]);
});

test("other requests are answered while an elicitation is pending, and unknown responses are ignored", async (t) => {
  const { home, token, store } = await setup(t);
  const client = spawnClient(t, { home, token });
  await initialize(client, { elicitation: true, protocolVersion: "2025-11-25" });
  const pendingCall = create(client, { title: "Waiting" });
  const ask = await client.nextServerRequest();
  assert.equal(ask.params.mode, "form", "2025-11-25 requests name the form mode");
  // A response to an id the server never used must not disturb anything.
  client.respond("artifacty-999", { action: "accept", content: { share: true } });
  client.respond(1, { action: "accept" });
  assert.deepEqual(await client.request("ping", {}), {});
  const list = await client.request("tools/call", { name: "artifacty_list", arguments: {} });
  assert.equal(list.isError, false);
  // A second create asks separately, with its own id.
  const secondCall = create(client, { title: "Second" });
  const secondAsk = await client.nextServerRequest();
  assert.notEqual(secondAsk.id, ask.id);
  client.respond(secondAsk.id, { action: "accept", content: { share: false } });
  assert.equal((await secondCall).structuredContent.title, "Second");
  client.respond(ask.id, { action: "accept", content: { share: false } });
  assert.equal((await pendingCall).structuredContent.title, "Waiting");
  assert.deepEqual(await titles(store), ["Second", "Waiting"]);
});

test("an unanswered elicitation times out with a tool error and nothing created", async (t) => {
  const { home, token, store } = await setup(t);
  const client = spawnClient(t, { home, token, env: { ARTIFACTY_MCP_ELICITATION_TIMEOUT_MS: "300" } });
  await initialize(client, { elicitation: true });
  const pendingCall = create(client, { title: "Too late" });
  const ask = await client.nextServerRequest();
  const result = await pendingCall;
  assert.equal(result.isError, true);
  assert.equal(result.structuredContent.code, "SHARE_CONFIRMATION_TIMEOUT");
  assert.ok(client.notifications.some((message) => message.method === "notifications/cancelled" && message.params.requestId === ask.id));
  // A late answer is ignored.
  client.respond(ask.id, { action: "accept", content: { share: true } });
  assert.deepEqual(await client.request("ping", {}), {});
  assert.deepEqual(await titles(store), []);
});

test("a client error to the elicitation falls back to the administrator's setting", async (t) => {
  const { home, token, store } = await setup(t);
  const client = spawnClient(t, { home, token });
  await initialize(client, { elicitation: true });
  const pendingCall = create(client, { title: "Unsupported" });
  const ask = await client.nextServerRequest();
  client.respondError(ask.id, -32602, "Elicitation is not available");
  const result = await pendingCall;
  assert.equal(result.structuredContent.code, "SHARE_CONFIRMATION_REQUIRED");
  assert.deepEqual(await titles(store), []);
});

test("the elicitation message follows the server's default language", async (t) => {
  const { home, token, store } = await setup(t);
  await saveLanguageSettings(store, { defaultLocale: "ko", enabledLocales: ["en", "ko"] });
  const client = spawnClient(t, { home, token });
  await initialize(client, { elicitation: true });
  const pendingCall = create(client, { title: "한국어 메모" });
  const ask = await client.nextServerRequest();
  assert.match(ask.params.message, /"한국어 메모" 아티팩트를 만들려고 합니다/);
  assert.match(ask.params.message, /연구소 \(읽기\)/);
  assert.match(ask.params.requestedSchema.properties.share.title, /^다음 팀과 공유: /);
  client.respond(ask.id, { action: "accept", content: { share: false } });
  assert.equal((await pendingCall).isError, false);
});

test("in-process and HTTP-style handlers cannot elicit and follow the setting", async (t) => {
  const { store, member } = await setup(t);
  const handler = createMcpRequestHandler({ store, auth: { type: "api-token", user: member, scopes: ["read", "write"] } });
  // A client may declare elicitation, but without a channel back the server cannot use it.
  await handler({ method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: { elicitation: {} } } });
  const result = await handler({ method: "tools/call", params: { name: "artifacty_create", arguments: { title: "HTTP", content: "x" } } });
  assert.equal(result.structuredContent.code, "SHARE_CONFIRMATION_REQUIRED");
  // A context with a request channel elicits; a url-only capability does not count as form support.
  const asked = [];
  const withChannel = createMcpRequestHandler({ store, auth: { type: "api-token", user: member, scopes: ["read", "write"] }, sendRequest: async (method, params) => { asked.push(method); return { action: "accept", content: { share: false } }; } });
  await withChannel({ method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: { elicitation: { url: {} } } } });
  assert.equal((await withChannel({ method: "tools/call", params: { name: "artifacty_create", arguments: { title: "URL only", content: "x" } } })).structuredContent.code, "SHARE_CONFIRMATION_REQUIRED");
  await withChannel({ method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: { elicitation: { form: {} } } } });
  const created = await withChannel({ method: "tools/call", params: { name: "artifacty_create", arguments: { title: "Form", content: "x" } } });
  assert.equal(created.structuredContent.sharing.confirmation, "accepted");
  assert.deepEqual(asked, ["elicitation/create"]);
});
