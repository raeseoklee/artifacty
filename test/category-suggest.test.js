import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  createArtifact, createStore, createTeam, createUser, resetEmbeddingProvider, setEmbeddingProvider, setTeamMembers, upsertArtifactEmbedding
} from "../src/lib/storage.js";
import { createCategory, setCategoryArtifact } from "../src/lib/categories.js";
import { MAX_SUGGEST_ARTIFACTS, suggestCategories } from "../src/lib/category-suggest.js";

// Vectors are seeded explicitly; background indexing would only add noise.
test.before(() => setEmbeddingProvider(null));
test.after(() => resetEmbeddingProvider());

async function fixture(fn) {
  const home = await mkdtemp(path.join(tmpdir(), "artifacty-category-suggest-"));
  const store = createStore({ home });
  const users = {};
  try {
    for (const name of ["admin", "owner", "member", "stranger"]) {
      const user = await createUser(store, { name, email: `${name}@example.test`, password: "password-123", role: name === "admin" ? "admin" : "user" });
      users[name] = { userId: user.id, role: user.role };
    }
    await fn(store, users);
  } finally { await rm(home, { recursive: true, force: true }); }
}

// Path text containing a known word maps to a fixed axis; anything else is neutral.
function fakeProvider({ fail = false, calls = [] } = {}) {
  return {
    name: "fake", model: "m", dimensions: 3,
    async embed(texts, options) {
      calls.push({ texts, options });
      if (fail) throw new Error("provider down");
      return texts.map((text) => {
        const lower = text.toLowerCase();
        if (lower.includes("cooking")) return new Float32Array([1, 0, 0]);
        if (lower.includes("travel")) return new Float32Array([0, 1, 0]);
        return new Float32Array([0, 0, 1]);
      });
    }
  };
}

async function artifact(store, access, title, { tags = [], vector, visibility = "private" } = {}) {
  const created = await createArtifact(store, { title, content: title, tags, visibility, access });
  if (vector) await upsertArtifactEmbedding(store, { artifactId: created.id, version: 1, provider: "fake", model: "m", vector: Float32Array.from(vector) });
  return created;
}

async function category(store, access, name, memberIds = [], extra = {}) {
  const created = await createCategory(store, { name, ...extra }, { access });
  for (const id of memberIds) await setCategoryArtifact(store, created.id, id, true, { access });
  return created;
}

test("semantic ranking picks the category whose member centroid is closest", async () => {
  await fixture(async (store, { owner }) => {
    const a1 = await artifact(store, owner, "Alpha one", { vector: [1, 0.1, 0] });
    const a2 = await artifact(store, owner, "Alpha two", { vector: [0.9, 0, 0.1] });
    const b1 = await artifact(store, owner, "Beta one", { vector: [0, 1, 0] });
    const left = await category(store, owner, "Left", [a1.id, a2.id]);
    const right = await category(store, owner, "Right", [b1.id]);
    const target = await artifact(store, owner, "Unrelated words", { vector: [0.95, 0.05, 0] });
    const calls = [];
    const result = await suggestCategories(store, { artifactIds: [target.id], minScore: 0 }, { access: owner, embeddingProvider: fakeProvider({ calls }) });
    assert.equal(result.method, "semantic");
    assert.deepEqual(result.embeddings, { provider: "fake", model: "m" });
    assert.equal(result.truncated, false);
    const [suggestion] = result.suggestions;
    assert.equal(suggestion.artifactId, target.id);
    assert.equal(suggestion.title, "Unrelated words");
    assert.deepEqual(suggestion.currentCategoryIds, []);
    assert.equal(suggestion.candidates[0].categoryId, left.id);
    assert.equal(suggestion.candidates[1].categoryId, right.id);
    const top = suggestion.candidates[0];
    assert.equal(top.path, "Left");
    assert.equal(top.scope, "personal");
    assert.equal(top.teamId, null);
    assert.equal(top.memberCount, 2);
    assert.deepEqual([...top.examples].sort(), ["Alpha one", "Alpha two"]);
    assert.ok(top.signals.semantic > 0.9);
    assert.ok(top.score > 0.6 && top.score <= 1);
    assert.equal(Math.round(top.score * 100) / 100, top.score);
    assert.equal(suggestion.noGoodMatch, false);
    assert.equal(calls.length, 0, "categories with member vectors need no provider call");
  });
});

test("an empty category is compared through one embedding of its path", async () => {
  await fixture(async (store, { owner }) => {
    const parent = await category(store, owner, "Hobbies");
    const cooking = await category(store, owner, "Cooking", [], { parentId: parent.id });
    await category(store, owner, "Travel");
    const target = await artifact(store, owner, "Weekend plan", { vector: [1, 0, 0] });
    const calls = [];
    const result = await suggestCategories(store, { artifactIds: [target.id] }, { access: owner, embeddingProvider: fakeProvider({ calls }) });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].options.purpose, "query");
    assert.deepEqual([...calls[0].texts].sort(), ["Hobbies", "Hobbies / Cooking", "Travel"]);
    assert.equal(result.method, "semantic");
    const [top] = result.suggestions[0].candidates;
    assert.equal(top.categoryId, cooking.id);
    assert.equal(top.path, "Hobbies / Cooking");
    assert.equal(top.memberCount, 0);
    assert.deepEqual(top.examples, []);
    assert.equal(top.signals.semantic, 1);
  });
});

test("lexical fallback works without a provider, with a failing provider, and for targets without vectors", async () => {
  await fixture(async (store, { owner }) => {
    const r1 = await artifact(store, owner, "Quarterly budget review", { tags: ["Finance"], vector: [0, 1, 0] });
    const r2 = await artifact(store, owner, "Budget forecast", { tags: ["finance", "plan"], vector: [0, 1, 0] });
    const n1 = await artifact(store, owner, "Garden notes", { tags: ["home"], vector: [1, 0, 0] });
    const budget = await category(store, owner, "Budget", [r1.id, r2.id]);
    const garden = await category(store, owner, "Garden", [n1.id]);
    const target = await artifact(store, owner, "Annual budget review", { tags: ["FINANCE"] });

    for (const embeddingProvider of [null, fakeProvider({ fail: true })]) {
      const result = await suggestCategories(store, { artifactIds: [target.id] }, { access: owner, embeddingProvider });
      assert.equal(result.method, "lexical");
      assert.equal(result.embeddings, null);
      const [top] = result.suggestions[0].candidates;
      assert.equal(top.categoryId, budget.id);
      assert.equal(top.signals.semantic, null);
      assert.equal(top.signals.title, 1, "the path word appears in the title");
      assert.equal(top.signals.tags, 1);
      assert.equal(top.score, 1);
      assert.ok(!result.suggestions[0].candidates.some((item) => item.categoryId === garden.id));
    }

    // A healthy provider does not help a target that has no stored vector.
    const unvectored = await suggestCategories(store, { artifactIds: [target.id] }, { access: owner, embeddingProvider: fakeProvider() });
    assert.equal(unvectored.method, "lexical");
    assert.equal(unvectored.suggestions[0].candidates[0].signals.semantic, null);

    // A provider that fails while embedding paths still falls back silently.
    const vectored = await artifact(store, owner, "Budget memo", { vector: [0, 1, 0] });
    await category(store, owner, "Empty");
    const failed = await suggestCategories(store, { artifactIds: [vectored.id] }, { access: owner, embeddingProvider: fakeProvider({ fail: true }) });
    assert.equal(failed.method, "lexical");
    assert.equal(failed.embeddings, null);
    assert.equal(failed.suggestions[0].candidates[0].categoryId, budget.id);
  });
});

test("categories that already contain the artifact are excluded and listed as current", async () => {
  await fixture(async (store, { owner }) => {
    const target = await artifact(store, owner, "Budget plan");
    const one = await category(store, owner, "Budget", [target.id]);
    const two = await category(store, owner, "Plans", [target.id]);
    const three = await category(store, owner, "Budget plan archive");
    const result = await suggestCategories(store, { artifactIds: [target.id], categoryIds: [one.id, three.id] }, { access: owner });
    const [suggestion] = result.suggestions;
    assert.deepEqual([...suggestion.currentCategoryIds].sort(), [one.id, two.id].sort());
    assert.deepEqual(suggestion.candidates.map((item) => item.categoryId), [three.id]);
    await assert.rejects(suggestCategories(store, { artifactIds: [target.id], categoryIds: ["missing"] }, { access: owner }), { statusCode: 404, code: "CATEGORY_NOT_FOUND" });
  });
});

test("uncategorized mode selects only artifacts in none of the caller's categories and reports truncation", async () => {
  await fixture(async (store, { owner, member }) => {
    const filed = await artifact(store, owner, "Filed report");
    const loose = await artifact(store, owner, "Loose report");
    await category(store, owner, "Reports", [filed.id]);
    // Another user's category does not count as categorizing the owner's view.
    const shared = await artifact(store, member, "Shared report", { visibility: "team" });
    await category(store, member, "Member reports", [shared.id]);
    await artifact(store, member, "Member private draft");

    const result = await suggestCategories(store, { uncategorized: true }, { access: owner });
    const ids = result.suggestions.map((item) => item.artifactId);
    assert.ok(ids.includes(loose.id));
    assert.ok(ids.includes(shared.id));
    assert.ok(!ids.includes(filed.id));
    assert.equal(ids.length, 2);
    assert.equal(result.truncated, false);
    assert.ok(result.suggestions.every((item) => item.currentCategoryIds.length === 0));

    for (let index = 0; index < MAX_SUGGEST_ARTIFACTS; index += 1) await artifact(store, owner, `Bulk ${index}`);
    const many = await suggestCategories(store, { uncategorized: true }, { access: owner });
    assert.equal(many.suggestions.length, MAX_SUGGEST_ARTIFACTS);
    assert.equal(many.truncated, true);
    assert.ok(!many.suggestions.some((item) => item.artifactId === filed.id));
  });
});

test("access rules hide other people's categories and unreadable artifacts", async () => {
  await fixture(async (store, { owner, member, stranger }) => {
    const secret = await artifact(store, member, "Secret budget draft");
    const visibleMember = await artifact(store, member, "Budget open note", { visibility: "team" });
    await category(store, member, "Member budget", [visibleMember.id]);
    const ownerCategory = await category(store, owner, "Owner budget");
    const target = await artifact(store, owner, "Budget for next year");

    const result = await suggestCategories(store, { artifactIds: [target.id], minScore: 0 }, { access: owner });
    const text = JSON.stringify(result);
    assert.ok(!text.includes("Member budget"));
    assert.ok(!text.includes("Secret budget draft"));
    assert.deepEqual(result.suggestions[0].candidates.map((item) => item.categoryId), [ownerCategory.id]);
    await assert.rejects(suggestCategories(store, { artifactIds: [target.id], categoryIds: [result.suggestions[0].candidates[0].categoryId, "x"] }, { access: owner }), { statusCode: 404 });

    await assert.rejects(suggestCategories(store, { artifactIds: [target.id] }, {}), { statusCode: 403 });
    await assert.rejects(suggestCategories(store, { artifactIds: [target.id] }, { access: { userId: "", role: "user" } }), { statusCode: 403 });
    await assert.rejects(suggestCategories(store, { artifactIds: [secret.id] }, { access: owner }), { statusCode: 404, code: "ARTIFACT_NOT_FOUND" });
    await assert.rejects(suggestCategories(store, { artifactIds: [target.id, "does-not-exist"] }, { access: owner }), { statusCode: 404, code: "ARTIFACT_NOT_FOUND" });
    await assert.rejects(suggestCategories(store, { artifactIds: [target.id] }, { access: stranger }), { statusCode: 404, code: "ARTIFACT_NOT_FOUND" });
  });
});

test("team categories carry team details and only readable members become examples", async () => {
  await fixture(async (store, { admin, owner, member }) => {
    const team = await createTeam(store, { name: "Research" }, { access: admin });
    await setTeamMembers(store, team.id, [owner.userId, member.userId], { access: admin });
    const hidden = await artifact(store, member, "Private lab notes");
    const open = await artifact(store, member, "Lab notes summary", { visibility: "team" });
    const lab = await category(store, member, "Lab", [hidden.id, open.id], { scope: "team", teamId: team.id });
    const target = await artifact(store, owner, "Lab notes for March");

    const result = await suggestCategories(store, { artifactIds: [target.id] }, { access: owner });
    const [top] = result.suggestions[0].candidates;
    assert.equal(top.categoryId, lab.id);
    assert.equal(top.scope, "team");
    assert.equal(top.teamId, team.id);
    assert.equal(top.teamName, "Research");
    assert.equal(top.memberCount, 1);
    assert.deepEqual(top.examples, ["Lab notes summary"]);
    assert.ok(!JSON.stringify(result).includes("Private lab notes"));
  });
});

test("input validation rejects ambiguous targets and out-of-range options", async () => {
  await fixture(async (store, { owner }) => {
    const target = await artifact(store, owner, "Anything");
    const cases = [
      {},
      { artifactIds: [target.id], uncategorized: true },
      { uncategorized: false },
      { uncategorized: "yes" },
      { artifactIds: [] },
      { artifactIds: "id" },
      { artifactIds: [""] },
      { artifactIds: Array.from({ length: MAX_SUGGEST_ARTIFACTS + 1 }, (_, index) => `id-${index}`) },
      { artifactIds: [target.id], limit: 0 },
      { artifactIds: [target.id], limit: 11 },
      { artifactIds: [target.id], limit: 2.5 },
      { artifactIds: [target.id], minScore: -0.1 },
      { artifactIds: [target.id], minScore: 1.5 },
      { artifactIds: [target.id], minScore: "0.5" },
      { artifactIds: [target.id], categoryIds: [] }
    ];
    for (const input of cases) {
      await assert.rejects(suggestCategories(store, input, { access: owner }), { statusCode: 400, code: "INVALID_INPUT" }, JSON.stringify(input));
    }
    await assert.rejects(suggestCategories(store, null, { access: owner }), { statusCode: 400, code: "INVALID_INPUT" });
    for (const name of ["Anything one", "Anything two", "Anything three", "Anything four"]) await category(store, owner, name);
    const capped = await suggestCategories(store, { artifactIds: [target.id, target.id], limit: 2, minScore: 0 }, { access: owner });
    assert.equal(capped.suggestions.length, 1, "duplicate IDs are reported once");
    assert.equal(capped.suggestions[0].candidates.length, 2);
    assert.deepEqual(capped.suggestions[0].candidates.map((item) => item.name), ["Anything four", "Anything one"], "ties sort by name");
    const defaults = await suggestCategories(store, { artifactIds: [target.id] }, { access: owner });
    assert.equal(defaults.suggestions[0].candidates.length, 3);
  });
});

test("noGoodMatch is set when no candidate reaches minScore", async () => {
  await fixture(async (store, { owner }) => {
    const member = await artifact(store, owner, "Holiday photos trip");
    await category(store, owner, "Travel", [member.id]);
    await category(store, owner, "Recipes");
    const target = await artifact(store, owner, "Kernel scheduler trip notes");
    const weak = await suggestCategories(store, { artifactIds: [target.id], minScore: 0.9 }, { access: owner });
    assert.equal(weak.suggestions[0].noGoodMatch, true);
    assert.equal(weak.suggestions[0].candidates.length, 1);
    assert.ok(weak.suggestions[0].candidates.every((item) => item.score > 0 && item.score < 0.9), "weak matches stay visible");
    const none = await suggestCategories(store, { artifactIds: [target.id], categoryIds: [(await category(store, owner, "Zebra")).id] }, { access: owner });
    assert.equal(none.suggestions[0].noGoodMatch, true);
    assert.deepEqual(none.suggestions[0].candidates, []);
    const ok = await suggestCategories(store, { artifactIds: [target.id], minScore: 0.05 }, { access: owner });
    assert.equal(ok.suggestions[0].noGoodMatch, false);
  });
});

test("semantic scores are calibrated against the store's baseline similarity", async () => {
  await fixture(async (store, { owner }) => {
    // Every vector points roughly the same way, as with many real embedding
    // models: raw cosine between unrelated artifacts stays above 0.97.
    const a = [await artifact(store, owner, "Ledger alpha", { vector: [1.3, 1, 1] }), await artifact(store, owner, "Ledger beta", { vector: [1.35, 1, 1] })];
    const b = [await artifact(store, owner, "Garden alpha", { vector: [1, 1.3, 1] }), await artifact(store, owner, "Garden beta", { vector: [1, 1.35, 1] })];
    for (const [index, vector] of [[1, 1, 1.3], [1, 1, 1.35], [1, 1, 1.4], [1.1, 1, 1.3]].entries()) {
      await artifact(store, owner, `Filler ${index}`, { vector });
    }
    const ledgers = await category(store, owner, "Ledgers", a.map((item) => item.id));
    const gardens = await category(store, owner, "Gardens", b.map((item) => item.id));
    const target = await artifact(store, owner, "Untitled", { vector: [1, 1.32, 1] });
    const provider = fakeProvider();
    const all = await suggestCategories(store, { artifactIds: [target.id], minScore: 0 }, { access: owner, embeddingProvider: provider });
    const [suggestion] = all.suggestions;
    assert.ok(suggestion.semanticBaseline > 0.9, "the baseline reflects the store's high raw similarity");
    const byId = new Map(suggestion.candidates.map((candidate) => [candidate.categoryId, candidate]));
    assert.equal(suggestion.candidates[0].categoryId, gardens.id);
    assert.ok(byId.get(gardens.id).signals.semantic > 0.9);
    assert.equal(byId.get(ledgers.id).signals.semantic, 0, "a raw cosine near the baseline carries no signal");
    // Restricted to the unrelated category, nothing reaches the default minScore.
    const weak = await suggestCategories(store, { artifactIds: [target.id], categoryIds: [ledgers.id] }, { access: owner, embeddingProvider: provider });
    assert.equal(weak.suggestions[0].noGoodMatch, true);
  });
});

test("a small store uses raw cosine without a baseline", async () => {
  await fixture(async (store, { owner }) => {
    const member = await artifact(store, owner, "Member", { vector: [1, 0, 0] });
    await category(store, owner, "Only", [member.id]);
    const target = await artifact(store, owner, "Target", { vector: [1, 0, 0] });
    const result = await suggestCategories(store, { artifactIds: [target.id] }, { access: owner, embeddingProvider: fakeProvider() });
    assert.equal(result.suggestions[0].semanticBaseline, 0);
    assert.equal(result.suggestions[0].candidates[0].signals.semantic, 1);
    const lexical = await suggestCategories(store, { artifactIds: [target.id] }, { access: owner, embeddingProvider: null });
    assert.equal(lexical.suggestions[0].semanticBaseline, null);
  });
});
