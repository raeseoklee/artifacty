import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createMcpRequestHandler } from "../src/mcp-server.js";
import { createArtifact, createStore, createTeam, createUser, setTeamMembers } from "../src/lib/storage.js";
import { listCategories } from "../src/lib/categories.js";

process.env.ARTIFACTY_EMBEDDINGS_PROVIDER = "disabled";

const CATEGORY_TOOLS = [
  "artifacty_category_list",
  "artifacty_category_create",
  "artifacty_category_set_membership",
  "artifacty_category_suggest",
  "artifacty_category_apply"
];
const READ_TOOLS = ["artifacty_category_list", "artifacty_category_suggest"];

const call = (handler, name, args = {}) => handler({ method: "tools/call", params: { name, arguments: args } });

async function setup(prefix) {
  const home = await mkdtemp(path.join(tmpdir(), prefix));
  const store = createStore({ home });
  const admin = await createUser(store, { email: "admin@example.test", password: "test-password-admin", role: "admin" });
  const member = await createUser(store, { email: "member@example.test", password: "test-password-member", role: "user" });
  const adminAccess = { userId: admin.id, role: "admin", anonymous: false };
  const team = await createTeam(store, { name: "Docs team" }, { access: adminAccess });
  await setTeamMembers(store, team.id, [member.id], { access: adminAccess });
  const handlerFor = (user, scopes = ["read", "write"]) => createMcpRequestHandler({ store, auth: { type: "api-token", user, scopes } });
  return { home, store, admin, member, team, handlerFor };
}

async function memberCount(store, user, categoryId) {
  const categories = await listCategories(store, { access: { userId: user.id, role: user.role, anonymous: false } });
  return categories.find((category) => category.id === categoryId).artifactCount;
}

test("MCP lists the category tools and the categorize prompt", async () => {
  const { home, member, handlerFor } = await setup("artifacty-mcp-categories-list-");
  try {
    const writer = handlerFor(member);
    const names = (await writer({ method: "tools/list" })).tools.map((tool) => tool.name);
    for (const name of CATEGORY_TOOLS) assert.ok(names.includes(name), `expected ${name} in tools/list`);
    const apply = (await writer({ method: "tools/list" })).tools.find((tool) => tool.name === "artifacty_category_apply");
    assert.match(apply.description, /dryRun true first/);
    assert.equal(apply.inputSchema.properties.changes.maxItems, 100);

    const prompts = (await writer({ method: "prompts/list" })).prompts;
    assert.ok(prompts.some((prompt) => prompt.name === "artifacty_categorize"));
    const prompt = await writer({ method: "prompts/get", params: { name: "artifacty_categorize", arguments: { artifactIds: "a-1, a-2" } } });
    const text = prompt.messages[0].content.text;
    assert.match(text, /artifacty_category_suggest with artifactIds: \["a-1","a-2"\]/);
    assert.match(text, /dryRun: true/);
    assert.match(text, /Only after the person approves/);

    const initialized = await writer({ method: "initialize", params: {} });
    assert.match(initialized.instructions, /artifacty_find_related/);
    assert.match(initialized.instructions, /artifacty_category_suggest/);

    const reader = handlerFor(member, ["read"]);
    const readNames = (await reader({ method: "tools/list" })).tools.map((tool) => tool.name);
    for (const name of CATEGORY_TOOLS) {
      assert.equal(readNames.includes(name), READ_TOOLS.includes(name), `read-only tools/list visibility of ${name}`);
    }
  } finally { await rm(home, { recursive: true, force: true }); }
});

test("MCP category tools create, add, remove a mistaken addition, and report counts", async () => {
  const { home, store, member, team, handlerFor } = await setup("artifacty-mcp-categories-flow-");
  try {
    const handler = handlerFor(member);
    const first = await createArtifact(store, { title: "Alpha plan", content: "plan", ownerUserId: member.id });
    const second = await createArtifact(store, { title: "Alpha notes", content: "notes", ownerUserId: member.id });
    const wrong = await createArtifact(store, { title: "Lunch menu", content: "menu", ownerUserId: member.id });

    const initial = await call(handler, "artifacty_category_list");
    assert.equal(initial.isError, false);
    assert.deepEqual(initial.structuredContent.categories, []);
    assert.deepEqual(initial.structuredContent.teams.map((item) => item.id), [team.id]);

    const parent = await call(handler, "artifacty_category_create", { name: "Projects" });
    assert.equal(parent.isError, false);
    assert.equal(parent.structuredContent.scope, "personal");
    assert.equal(parent.structuredContent.path, "Projects");
    const child = await call(handler, "artifacty_category_create", { name: "Alpha", parentId: parent.structuredContent.id });
    assert.equal(child.structuredContent.path, "Projects / Alpha");
    const shared = await call(handler, "artifacty_category_create", { name: "Shared", scope: "team", teamId: team.id });
    assert.equal(shared.isError, false);
    assert.equal(shared.structuredContent.teamId, team.id);
    const categoryId = child.structuredContent.id;

    const preview = await call(handler, "artifacty_category_set_membership", { categoryId, artifactIds: [first.id, second.id, wrong.id], present: true, dryRun: true });
    assert.equal(preview.isError, false);
    assert.equal(preview.structuredContent.dryRun, true);
    assert.equal(preview.structuredContent.changedCount, 3);
    assert.equal(await memberCount(store, member, categoryId), 0, "a dry run must not write");

    const added = await call(handler, "artifacty_category_set_membership", { categoryId, artifactIds: [first.id, second.id, wrong.id], present: true });
    assert.equal(added.isError, false);
    assert.equal(added.structuredContent.dryRun, false);
    assert.equal(added.structuredContent.changedCount, 3);
    assert.equal(added.structuredContent.results[0].categoryName, "Alpha");
    assert.equal(await memberCount(store, member, categoryId), 3);

    const removed = await call(handler, "artifacty_category_set_membership", { categoryId, artifactIds: [wrong.id], present: false });
    assert.equal(removed.isError, false);
    assert.deepEqual(removed.structuredContent.undo, [{ categoryId, artifactId: wrong.id, present: true }]);

    const listed = await call(handler, "artifacty_category_list", { artifactId: wrong.id });
    const byId = new Map(listed.structuredContent.categories.map((category) => [category.id, category]));
    assert.equal(byId.get(categoryId).artifactCount, 2);
    assert.equal(byId.get(categoryId).containsArtifact, false);
    assert.equal(byId.get(categoryId).path, "Projects / Alpha");
    assert.equal(byId.get(shared.structuredContent.id).path, "Shared");

    const missing = await call(handler, "artifacty_category_set_membership", { categoryId: "missing", artifactIds: [first.id], present: true });
    assert.equal(missing.isError, true);
    assert.equal(missing.structuredContent.code, "CATEGORY_NOT_FOUND");
    const unknownArtifact = await call(handler, "artifacty_category_set_membership", { categoryId, artifactIds: [first.id, "missing"], present: false });
    assert.equal(unknownArtifact.structuredContent.code, "ARTIFACT_NOT_FOUND");
    assert.equal(await memberCount(store, member, categoryId), 2, "a failed call must change nothing");
  } finally { await rm(home, { recursive: true, force: true }); }
});

test("artifacty_category_apply defaults to a dry run and returns undo after writing", async () => {
  const { home, store, member, handlerFor } = await setup("artifacty-mcp-categories-apply-");
  try {
    const handler = handlerFor(member);
    const artifact = await createArtifact(store, { title: "Design review", content: "review", ownerUserId: member.id });
    const category = (await call(handler, "artifacty_category_create", { name: "Reviews" })).structuredContent;
    const changes = [{ categoryId: category.id, artifactId: artifact.id, present: true }];

    const plan = await call(handler, "artifacty_category_apply", { changes });
    assert.equal(plan.isError, false);
    assert.equal(plan.structuredContent.dryRun, true);
    assert.equal(plan.structuredContent.results[0].changed, true);
    assert.equal(await memberCount(store, member, category.id), 0, "apply must not write without dryRun:false");

    const applied = await call(handler, "artifacty_category_apply", { changes, dryRun: false });
    assert.equal(applied.isError, false);
    assert.equal(applied.structuredContent.dryRun, false);
    assert.equal(applied.structuredContent.changedCount, 1);
    assert.deepEqual(applied.structuredContent.undo, [{ categoryId: category.id, artifactId: artifact.id, present: false }]);
    assert.equal(await memberCount(store, member, category.id), 1);

    const again = await call(handler, "artifacty_category_apply", { changes, dryRun: false });
    assert.equal(again.structuredContent.changedCount, 0);
    assert.deepEqual(again.structuredContent.undo, []);

    const undone = await call(handler, "artifacty_category_apply", { changes: applied.structuredContent.undo, dryRun: false });
    assert.equal(undone.isError, false);
    assert.equal(await memberCount(store, member, category.id), 0);
  } finally { await rm(home, { recursive: true, force: true }); }
});

test("artifacty_category_suggest returns lexical suggestions and review guidance without embeddings", async () => {
  const { home, store, member, handlerFor } = await setup("artifacty-mcp-categories-suggest-");
  try {
    const handler = handlerFor(member);
    const existing = await createArtifact(store, { title: "Release notes 1.0", content: "first release", tags: ["release"], ownerUserId: member.id });
    const target = await createArtifact(store, { title: "Release notes 2.0", content: "second release", tags: ["release"], ownerUserId: member.id });
    const category = (await call(handler, "artifacty_category_create", { name: "Releases" })).structuredContent;
    await call(handler, "artifacty_category_apply", { changes: [{ categoryId: category.id, artifactId: existing.id, present: true }], dryRun: false });

    const result = await call(handler, "artifacty_category_suggest", { artifactIds: [target.id] });
    assert.equal(result.isError, false);
    const data = result.structuredContent;
    assert.equal(data.method, "lexical");
    assert.equal(data.embeddings, null);
    assert.match(data.nextSteps, /ask which/i);
    assert.match(data.nextSteps, /Never apply suggestions on your own/);
    assert.match(data.nextSteps, /Team categories are shared/);
    assert.equal(data.suggestions.length, 1);
    assert.equal(data.suggestions[0].artifactId, target.id);
    assert.equal(data.suggestions[0].candidates[0].categoryId, category.id);
    assert.equal(data.suggestions[0].candidates[0].path, "Releases");
    assert.ok(data.suggestions[0].candidates[0].score > 0);
    assert.equal(await memberCount(store, member, category.id), 1, "suggest must not change memberships");

    const uncategorized = await call(handler, "artifacty_category_suggest", { uncategorized: true });
    assert.equal(uncategorized.isError, false);
    assert.ok(uncategorized.structuredContent.suggestions.some((item) => item.artifactId === target.id));

    const reader = handlerFor(member, ["read"]);
    assert.equal((await call(reader, "artifacty_category_suggest", { artifactIds: [target.id] })).isError, false);
  } finally { await rm(home, { recursive: true, force: true }); }
});

test("category tools reject anonymous callers, read-only tokens for writes, and invalid arguments", async () => {
  const { home, store, member, handlerFor } = await setup("artifacty-mcp-categories-errors-");
  const savedToken = process.env.ARTIFACTY_API_TOKEN;
  try {
    const artifact = await createArtifact(store, { title: "Doc", content: "x", ownerUserId: member.id });
    const writer = handlerFor(member);
    const category = (await call(writer, "artifacty_category_create", { name: "Docs" })).structuredContent;

    const anonymous = createMcpRequestHandler({ store, auth: { type: "anonymous", scopes: ["read", "write"] } });
    for (const [name, args] of [
      ["artifacty_category_list", {}],
      ["artifacty_category_create", { name: "Nope" }],
      ["artifacty_category_apply", { changes: [{ categoryId: category.id, artifactId: artifact.id, present: true }] }],
      ["artifacty_category_suggest", { artifactIds: [artifact.id] }]
    ]) {
      const result = await call(anonymous, name, args);
      assert.equal(result.isError, true, `${name} must reject anonymous callers`);
      assert.equal(result.structuredContent.code, "forbidden");
    }

    delete process.env.ARTIFACTY_API_TOKEN;
    const stdioWithoutUser = createMcpRequestHandler({ store });
    const noUser = await call(stdioWithoutUser, "artifacty_category_list");
    assert.equal(noUser.isError, true);
    assert.equal(noUser.structuredContent.code, "forbidden");

    const reader = handlerFor(member, ["read"]);
    for (const [name, args] of [
      ["artifacty_category_create", { name: "Denied" }],
      ["artifacty_category_set_membership", { categoryId: category.id, artifactIds: [artifact.id], present: true }],
      ["artifacty_category_apply", { changes: [{ categoryId: category.id, artifactId: artifact.id, present: true }] }]
    ]) {
      const result = await call(reader, name, args);
      assert.equal(result.isError, true, `${name} must require the write scope`);
      assert.equal(result.structuredContent.code, "scope_denied");
    }
    assert.equal((await call(reader, "artifacty_category_list")).isError, false);

    const tooMany = Array.from({ length: 101 }, (_, index) => `a-${index}`);
    for (const [name, args] of [
      ["artifacty_category_create", {}],
      ["artifacty_category_create", { name: "Bad", scope: "galaxy" }],
      ["artifacty_category_set_membership", { categoryId: category.id, artifactIds: [], present: true }],
      ["artifacty_category_set_membership", { categoryId: category.id, artifactIds: tooMany, present: true }],
      ["artifacty_category_set_membership", { categoryId: category.id, artifactIds: [artifact.id], present: "yes" }],
      ["artifacty_category_set_membership", { artifactIds: [artifact.id], present: true }],
      ["artifacty_category_apply", {}],
      ["artifacty_category_apply", { changes: [{ categoryId: category.id, artifactId: artifact.id }] }],
      ["artifacty_category_apply", { changes: [{ categoryId: category.id, artifactId: artifact.id, present: true }], dryRun: "no" }],
      ["artifacty_category_suggest", {}],
      ["artifacty_category_suggest", { artifactIds: [artifact.id], limit: 0 }]
    ]) {
      const result = await call(writer, name, args);
      assert.equal(result.isError, true, `${name} ${JSON.stringify(args).slice(0, 80)} must be a tool error`);
      assert.ok(result.structuredContent.code, "tool errors carry a code");
    }
    assert.equal(await memberCount(store, member, category.id), 0);
  } finally {
    if (savedToken === undefined) delete process.env.ARTIFACTY_API_TOKEN; else process.env.ARTIFACTY_API_TOKEN = savedToken;
    await rm(home, { recursive: true, force: true });
  }
});
