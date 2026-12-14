import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createMcpRequestHandler } from "../src/mcp-server.js";
import { createApiToken, createStore, createTeam, createUser, getArtifactSharing, setTeamMembers } from "../src/lib/storage.js";
import { setArtifactDefaults } from "../src/lib/artifact-defaults.js";

process.env.ARTIFACTY_EMBEDDINGS_PROVIDER = "disabled";

const call = (handler, name, args = {}) => handler({ method: "tools/call", params: { name, arguments: args } });

async function setup(prefix) {
  const home = await mkdtemp(path.join(tmpdir(), prefix));
  const store = createStore({ home });
  const admin = await createUser(store, { email: "admin@example.test", password: "test-password-admin", role: "admin" });
  const member = await createUser(store, { email: "member@example.test", password: "test-password-member", role: "user" });
  const adminAccess = { userId: admin.id, role: "admin", anonymous: false };
  const team = await createTeam(store, { name: "Research" }, { access: adminAccess });
  await setTeamMembers(store, team.id, [member.id], { access: adminAccess });
  // "notify" keeps these older tests on the create-and-share path; the share
  // confirmation tests are in mcp-share-confirmation.test.js.
  await setArtifactDefaults(store, { visibility: "private", autoShareTeams: [{ teamId: team.id, permission: "comment" }], sharePermission: "edit", mcpShareConfirmation: "notify" }, { access: adminAccess });
  return { home, store, admin, member, team };
}

// Minimal line-delimited JSON-RPC client for the spawned stdio server.
function lineClient(child) {
  let nextId = 1, buffer = "";
  const pending = new Map();
  child.stdout.on("data", (chunk) => {
    buffer += chunk.toString("utf8");
    let newline;
    while ((newline = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      if (!line.trim()) continue;
      const message = JSON.parse(line);
      const resolver = pending.get(message.id);
      if (!resolver) continue;
      pending.delete(message.id);
      if (message.error) resolver.reject(new Error(message.error.message));
      else resolver.resolve(message.result);
    }
  });
  return {
    request(method, params) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      });
    }
  };
}

test("spawned MCP artifacty_create without visibility gets the configured defaults", async () => {
  const { home, store, member, team } = await setup("artifacty-mcp-defaults-spawn-");
  const token = (await createApiToken(store, member.id, { name: "MCP member" })).token;
  const env = { ...process.env, ARTIFACTY_HOME: home, ARTIFACTY_API_TOKEN: token };
  delete env.ARTIFACTY_URL;
  delete env.ARTIFACTY_DATABASE_URL;
  const child = spawn(process.execPath, ["src/mcp-server.js"], { cwd: process.cwd(), env, stdio: ["pipe", "pipe", "pipe"] });
  try {
    const client = lineClient(child);
    await client.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0.0.0" } });
    const created = await client.request("tools/call", { name: "artifacty_create", arguments: { title: "Field notes", content: "observations", format: "text" } });
    assert.equal(created.isError, false);
    const artifact = created.structuredContent;
    assert.equal(artifact.visibility, "private");
    assert.equal(artifact.ownerUserId, member.id);
    assert.deepEqual((await getArtifactSharing(store, artifact.id, { includePermissions: true })).teamPermissions, { [team.id]: "comment" });
    const explicit = await client.request("tools/call", { name: "artifacty_create", arguments: { title: "Open notes", content: "x", format: "text", visibility: "team" } });
    assert.equal(explicit.structuredContent.visibility, "team");
    const info = await client.request("tools/call", { name: "artifacty_info", arguments: {} });
    assert.deepEqual(info.structuredContent.artifactDefaults, { visibility: "private", autoShareTeams: [{ teamId: team.id, permission: "comment" }], sharePermission: "edit", mcpShareConfirmation: "notify" });
  } finally {
    child.kill();
    await new Promise((resolve) => child.once("exit", resolve));
    await rm(home, { recursive: true, force: true });
  }
});

test("MCP publish, import and collection creates apply the defaults; descriptions explain them", async () => {
  const { home, member, team, store } = await setup("artifacty-mcp-defaults-");
  try {
    const handler = createMcpRequestHandler({ store, auth: { type: "api-token", user: member, scopes: ["read", "write"] } });
    const tools = (await handler({ method: "tools/list" })).tools;
    for (const name of ["artifacty_create", "artifacty_publish"]) {
      assert.match(tools.find((tool) => tool.name === name).inputSchema.properties.visibility.description, /Omit to use the server's default visibility/);
    }
    assert.match(tools.find((tool) => tool.name === "artifacty_update").inputSchema.properties.visibility.description, /keeps the artifact's current visibility/);
    assert.ok(tools.find((tool) => tool.name === "artifacty_info").outputSchema.properties.artifactDefaults);
    const published = (await call(handler, "artifacty_publish", { title: "Published", content: "x", format: "text" })).structuredContent;
    const imported = (await call(handler, "artifacty_import", { agent: "generic", title: "Imported", content: "# Imported", format: "markdown" })).structuredContent;
    const collection = (await call(handler, "artifacty_collection_create", { title: "Handbook", description: "Start here", sections: [{ id: "intro", title: "Intro", items: [{ artifactId: published.id }] }] })).structuredContent;
    for (const artifact of [published, imported, collection]) {
      assert.equal(artifact.visibility, "private", artifact.title);
      assert.deepEqual((await getArtifactSharing(store, artifact.id, { includePermissions: true })).teamPermissions, { [team.id]: "comment" });
    }
    const updated = await call(handler, "artifacty_update", { id: published.id, content: "y", visibility: "public" });
    assert.equal(updated.structuredContent.visibility, "private");
  } finally { await rm(home, { recursive: true, force: true }); }
});
