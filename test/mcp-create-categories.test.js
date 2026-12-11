import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createMcpRequestHandler } from "../src/mcp-server.js";
import { createArtifact, createStore, createTeam, createUser, listArtifacts, setTeamMembers } from "../src/lib/storage.js";

process.env.ARTIFACTY_EMBEDDINGS_PROVIDER = "disabled";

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

async function categoryWith(handler, store, owner, name, members, extra = {}) {
  const category = (await call(handler, "artifacty_category_create", { name, ...extra })).structuredContent;
  for (const [title, tags] of members) {
    const created = await createArtifact(store, { title, content: title, tags, ownerUserId: owner.id });
    await call(handler, "artifacty_category_set_membership", { categoryId: category.id, artifactIds: [created.id], present: true });
  }
  return category;
}

async function contains(handler, categoryId, artifactId) {
  const listed = await call(handler, "artifacty_category_list", { artifactId });
  return listed.structuredContent.categories.find((item) => item.id === categoryId).containsArtifact;
}

test("tools/list exposes the create placement arguments and the draft suggestion mode", async () => {
  const { home, member, handlerFor } = await setup("artifacty-mcp-create-cat-list-");
  try {
    const tools = (await handlerFor(member)({ method: "tools/list" })).tools;
    for (const name of ["artifacty_create", "artifacty_publish"]) {
      const tool = tools.find((item) => item.name === name);
      assert.equal(tool.inputSchema.properties.categoryIds.type, "array");
      assert.equal(tool.inputSchema.properties.categoryIds.maxItems, 20);
      assert.equal(tool.inputSchema.properties.autoCategorize.type, "boolean");
      assert.equal(tool.outputSchema.type, "object");
      const extra = tool.outputSchema.allOf.find((part) => part.properties?.categorySuggestions);
      assert.ok(extra, `${name} outputSchema lists the placement fields`);
      assert.ok(extra.properties.categories && extra.properties.categoryNextSteps);
    }
    const suggest = tools.find((item) => item.name === "artifacty_category_suggest");
    assert.deepEqual(suggest.inputSchema.properties.draft.required, ["title"]);
    assert.match(suggest.description, /draft/);
    const initialized = await handlerFor(member)({ method: "initialize", params: {} });
    assert.match(initialized.instructions, /autoCategorize only when the person asked/);
    const prompt = await handlerFor(member)({ method: "prompts/get", params: { name: "artifacty_categorize", arguments: {} } });
    assert.match(prompt.messages[0].content.text, /artifacty_category_suggest with draft/);
  } finally { await rm(home, { recursive: true, force: true }); }
});

test("artifacty_category_suggest accepts a draft", async () => {
  const { home, store, member, handlerFor } = await setup("artifacty-mcp-create-cat-draft-");
  try {
    const handler = handlerFor(member);
    const releases = await categoryWith(handler, store, member, "Releases", [["Release notes 1.0", ["release"]]]);
    const result = await call(handler, "artifacty_category_suggest", { draft: { title: "Release notes 2.0", content: "Changes", tags: ["release"] } });
    assert.equal(result.isError, false);
    assert.equal(result.structuredContent.method, "lexical");
    assert.equal(result.structuredContent.suggestions[0].artifactId, null);
    assert.equal(result.structuredContent.suggestions[0].candidates[0].categoryId, releases.id);
    const invalid = await call(handler, "artifacty_category_suggest", { draft: { content: "no title" } });
    assert.equal(invalid.isError, true);
    assert.equal(invalid.structuredContent.code, "INVALID_INPUT");
  } finally { await rm(home, { recursive: true, force: true }); }
});

test("create with categoryIds places the artifact, and an inaccessible ID creates nothing", async () => {
  const { home, store, admin, member, team, handlerFor } = await setup("artifacty-mcp-create-cat-ids-");
  try {
    const handler = handlerFor(member);
    const personal = (await call(handler, "artifacty_category_create", { name: "Plans" })).structuredContent;
    const shared = (await call(handler, "artifacty_category_create", { name: "Shared", scope: "team", teamId: team.id })).structuredContent;
    const created = await call(handler, "artifacty_create", { title: "Q3 plan", content: "# Plan", categoryIds: [personal.id, shared.id], autoCategorize: true });
    assert.equal(created.isError, false);
    const data = created.structuredContent;
    assert.equal(data.categories.auto, false);
    assert.match(data.categories.reason, /explicit categories win/);
    assert.deepEqual(data.categories.applied.map((item) => [item.categoryId, item.path, item.scope, item.teamName, item.score]), [
      [personal.id, "Plans", "personal", null, null],
      [shared.id, "Shared", "team", "Docs team", null]
    ]);
    assert.equal(data.categorySuggestions, undefined, "nothing to suggest after an explicit placement");
    assert.equal(data.categoryNextSteps, undefined);
    assert.equal(await contains(handler, personal.id, data.id), true);
    assert.equal(await contains(handler, shared.id, data.id), true);

    const foreign = (await call(handlerFor(admin), "artifacty_category_create", { name: "Admin only" })).structuredContent;
    for (const categoryIds of [[foreign.id], [personal.id, "missing"]]) {
      const denied = await call(handler, "artifacty_create", { title: "Typo plan", content: "# Typo", categoryIds });
      assert.equal(denied.isError, true);
      assert.equal(denied.structuredContent.code, "CATEGORY_NOT_FOUND");
    }
    const invalid = await call(handler, "artifacty_create", { title: "Typo plan", content: "# Typo", categoryIds: "nope" });
    assert.equal(invalid.isError, true);
    assert.equal(invalid.structuredContent.code, "INVALID_INPUT");
    const all = await listArtifacts(store, { access: { userId: member.id, role: "user", anonymous: false } });
    assert.ok(!all.some((item) => item.title === "Typo plan"), "a rejected placement creates no artifact");
  } finally { await rm(home, { recursive: true, force: true }); }
});

test("autoCategorize applies a clear lexical match and leaves an ambiguous one to the person", async () => {
  const { home, store, member, handlerFor } = await setup("artifacty-mcp-create-cat-auto-");
  try {
    const handler = handlerFor(member);
    const releases = await categoryWith(handler, store, member, "Release notes", [["Release notes 1.0", ["release"]], ["Release notes 1.1", ["release"]]]);
    await categoryWith(handler, store, member, "Lunch", [["Lunch menu", ["food"]]]);

    const clear = await call(handler, "artifacty_create", { title: "Release notes 2.0", content: "# Changes", tags: ["release"], autoCategorize: true });
    assert.equal(clear.isError, false);
    const placed = clear.structuredContent.categories;
    assert.equal(placed.auto, true);
    assert.equal(placed.applied.length, 1);
    assert.equal(placed.applied[0].categoryId, releases.id);
    assert.equal(placed.applied[0].path, "Release notes");
    assert.ok(placed.applied[0].score >= 0.25);
    assert.match(placed.reason, /led the next candidate/);
    assert.equal(clear.structuredContent.categorySuggestions, undefined);
    assert.equal(await contains(handler, releases.id, clear.structuredContent.id), true);

    const alpha = await categoryWith(handler, store, member, "Alpha", [["Weekly report", ["report"]]]);
    const beta = await categoryWith(handler, store, member, "Beta", [["Weekly report", ["report"]]]);
    const ambiguous = await call(handler, "artifacty_create", { title: "Weekly report", content: "# Week", tags: ["report"], autoCategorize: true });
    assert.equal(ambiguous.isError, false);
    const data = ambiguous.structuredContent;
    assert.equal(data.categories.auto, false);
    assert.deepEqual(data.categories.applied, []);
    assert.match(data.categories.reason, /only 0/);
    assert.deepEqual(data.categorySuggestions.slice(0, 2).map((item) => item.categoryId).sort(), [alpha.id, beta.id].sort());
    assert.match(data.categoryNextSteps, /ask which to use/);
    assert.equal(await contains(handler, alpha.id, data.id), false);
    assert.equal(await contains(handler, beta.id, data.id), false);

    const weak = await call(handler, "artifacty_create", { title: "Garden layout", content: "# Beds", autoCategorize: true });
    assert.equal(weak.structuredContent.categories.auto, false);
    assert.deepEqual(weak.structuredContent.categories.applied, []);
  } finally { await rm(home, { recursive: true, force: true }); }
});

test("create lists category suggestions for an account with categories only", async () => {
  const { home, store, member, handlerFor } = await setup("artifacty-mcp-create-cat-suggest-");
  try {
    const handler = handlerFor(member);
    const none = await call(handler, "artifacty_create", { title: "Release notes 0.9", content: "# Early", tags: ["release"] });
    assert.equal(none.isError, false);
    assert.equal(none.structuredContent.categorySuggestions, undefined, "no categories, no suggestions");
    assert.equal(none.structuredContent.categoryNextSteps, undefined);
    assert.equal(none.structuredContent.categories, undefined);

    const releases = await categoryWith(handler, store, member, "Releases", [["Release notes 1.0", ["release"]]]);
    const created = await call(handler, "artifacty_create", { title: "Release notes 2.0", content: "# Changes", tags: ["release"] });
    const data = created.structuredContent;
    assert.equal(data.categories, undefined, "nothing is placed without categoryIds or autoCategorize");
    assert.ok(data.categorySuggestions.length >= 1 && data.categorySuggestions.length <= 3);
    assert.equal(data.categorySuggestions[0].categoryId, releases.id);
    assert.equal(data.categorySuggestions[0].path, "Releases");
    assert.match(data.categoryNextSteps, /artifacty_category_set_membership/);
    assert.match(data.categoryNextSteps, /Team categories are visible/);
    assert.match(data.categoryNextSteps, /autoCategorize: true on create only when the person asked/);
    assert.ok(Array.isArray(data.relatedCandidates), "the related-artifact candidates are still listed");
    assert.equal(await contains(handler, releases.id, data.id), false, "suggestions never place the artifact");

    const anonymous = createMcpRequestHandler({ store, auth: { type: "anonymous", scopes: ["read", "write"] } });
    const anonymousCreate = await call(anonymous, "artifacty_create", { title: "Release notes 3.0", content: "# Anonymous", tags: ["release"], autoCategorize: true });
    assert.equal(anonymousCreate.isError, false, "anonymous callers can still create when the store allows it");
    assert.equal(anonymousCreate.structuredContent.categorySuggestions, undefined);
    assert.equal(anonymousCreate.structuredContent.categoryNextSteps, undefined);
    assert.deepEqual(anonymousCreate.structuredContent.categories.applied, []);
    assert.equal(anonymousCreate.structuredContent.categories.auto, false);
    const anonymousPlain = await call(anonymous, "artifacty_create", { title: "Release notes 3.1", content: "# Anonymous", tags: ["release"] });
    assert.equal(anonymousPlain.structuredContent.categories, undefined);
    assert.equal(anonymousPlain.structuredContent.categorySuggestions, undefined);
    const anonymousPlacement = await call(anonymous, "artifacty_create", { title: "Release notes 4.0", content: "# Anonymous", categoryIds: [releases.id] });
    assert.equal(anonymousPlacement.isError, true);
    assert.equal(anonymousPlacement.structuredContent.code, "forbidden");
  } finally { await rm(home, { recursive: true, force: true }); }
});

test("artifacty_publish places and suggests like artifacty_create", async () => {
  const { home, store, member, handlerFor } = await setup("artifacty-mcp-create-cat-publish-");
  try {
    const handler = handlerFor(member);
    const releases = await categoryWith(handler, store, member, "Release notes", [["Release notes 1.0", ["release"]]]);
    await categoryWith(handler, store, member, "Lunch", [["Lunch menu", ["food"]]]);

    const explicit = await call(handler, "artifacty_publish", { title: "Lunch plan", content: "# Food", categoryIds: [releases.id] });
    assert.equal(explicit.isError, false);
    assert.equal(explicit.structuredContent.categories.applied[0].categoryId, releases.id);
    assert.equal(await contains(handler, releases.id, explicit.structuredContent.id), true);

    const auto = await call(handler, "artifacty_publish", { title: "Release notes 2.0", content: "# Changes", tags: ["release"], autoCategorize: true });
    assert.equal(auto.structuredContent.categories.auto, true);
    assert.equal(auto.structuredContent.categories.applied[0].categoryId, releases.id);
    assert.equal(auto.structuredContent.relatedCandidates, undefined, "the alias keeps its original related behaviour");

    const plain = await call(handler, "artifacty_publish", { title: "Release notes 3.0", content: "# More", tags: ["release"] });
    assert.equal(plain.structuredContent.categorySuggestions[0].categoryId, releases.id);
    assert.match(plain.structuredContent.categoryNextSteps, /ask which to use/);

    const denied = await call(handler, "artifacty_publish", { title: "Typo", content: "# Typo", categoryIds: ["missing"] });
    assert.equal(denied.isError, true);
    assert.equal(denied.structuredContent.code, "CATEGORY_NOT_FOUND");
  } finally { await rm(home, { recursive: true, force: true }); }
});
