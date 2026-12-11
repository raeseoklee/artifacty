import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createArtifact, createStore, createUser, resetEmbeddingProvider, setEmbeddingProvider, upsertArtifactEmbedding } from "../src/lib/storage.js";
import { createCategory, deleteCategory, listCategories, setCategoryArtifact } from "../src/lib/categories.js";
import { suggestCategories } from "../src/lib/category-suggest.js";
import {
  AUTO_CATEGORIZE_MIN_LEAD, AUTO_CATEGORIZE_MIN_SCORE, autoPlacementChoice, normalizeCreatePlacement, placeCreatedArtifact
} from "../src/lib/category-placement.js";

// Vectors are seeded explicitly; background indexing would only add noise.
test.before(() => setEmbeddingProvider(null));
test.after(() => resetEmbeddingProvider());

async function fixture(fn) {
  const home = await mkdtemp(path.join(tmpdir(), "artifacty-category-draft-"));
  const store = createStore({ home });
  try {
    const user = await createUser(store, { name: "owner", email: "owner@example.test", password: "password-123", role: "user" });
    await fn(store, { userId: user.id, role: user.role, anonymous: false });
  } finally { await rm(home, { recursive: true, force: true }); }
}

// Text that mentions cooking maps to one axis and travel to another.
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

async function artifact(store, access, title, { tags = [], vector } = {}) {
  const created = await createArtifact(store, { title, content: title, tags, visibility: "private", access });
  if (vector) await upsertArtifactEmbedding(store, { artifactId: created.id, version: 1, provider: "fake", model: "m", vector: Float32Array.from(vector) });
  return created;
}

async function category(store, access, name, memberIds = []) {
  const created = await createCategory(store, { name }, { access });
  for (const id of memberIds) await setCategoryArtifact(store, created.id, id, true, { access });
  return created;
}

async function semanticStore(store, owner) {
  const c1 = await artifact(store, owner, "Pasta", { vector: [1, 0.1, 0] });
  const c2 = await artifact(store, owner, "Soup", { vector: [0.9, 0, 0.1] });
  const t1 = await artifact(store, owner, "Lisbon", { vector: [0, 1, 0] });
  const t2 = await artifact(store, owner, "Kyoto", { vector: [0.1, 0.9, 0] });
  for (const name of ["Misc one", "Misc two", "Misc three"]) await artifact(store, owner, name, { vector: [0, 0.1, 1] });
  return {
    food: await category(store, owner, "Kitchen", [c1.id, c2.id]),
    trips: await category(store, owner, "Trips", [t1.id, t2.id])
  };
}

test("a draft is embedded once from title, tags, and a capped content excerpt and ranked semantically", async () => {
  await fixture(async (store, owner) => {
    const { food, trips } = await semanticStore(store, owner);
    const calls = [];
    const content = `Notes about cooking at home. ${"x".repeat(2100)}TAIL-MARKER`;
    const result = await suggestCategories(store, { draft: { title: "Weeknight dinner", content, tags: ["Home"] }, minScore: 0 }, {
      access: owner, embeddingProvider: fakeProvider({ calls })
    });
    assert.equal(calls.length, 1, "only the draft is embedded; categories use member centroids");
    assert.equal(calls[0].options.purpose, "document");
    assert.equal(calls[0].texts.length, 1);
    assert.match(calls[0].texts[0], /^Weeknight dinner\n\nHome\n\nNotes about cooking/);
    assert.ok(!calls[0].texts[0].includes("TAIL-MARKER"), "content is capped at 2000 characters");
    assert.equal(result.method, "semantic");
    assert.deepEqual(result.embeddings, { provider: "fake", model: "m" });
    assert.equal(result.truncated, false);
    assert.equal(result.suggestions.length, 1);
    const [suggestion] = result.suggestions;
    assert.equal(suggestion.artifactId, null);
    assert.equal(suggestion.title, "Weeknight dinner");
    assert.deepEqual(suggestion.currentCategoryIds, []);
    assert.equal(typeof suggestion.semanticBaseline, "number", "the draft is calibrated against the stored vectors");
    assert.equal(suggestion.candidates[0].categoryId, food.id);
    assert.equal(suggestion.candidates[1].categoryId, trips.id);
    assert.ok(suggestion.candidates[0].signals.semantic > suggestion.candidates[1].signals.semantic);
  });
});

test("excluded artifacts leave the members, the baseline, and the examples", async () => {
  await fixture(async (store, owner) => {
    const { trips } = await semanticStore(store, owner);
    const justCreated = await artifact(store, owner, "Cooking travel diary", { vector: [1, 0, 0] });
    await setCategoryArtifact(store, trips.id, justCreated.id, true, { access: owner });
    const input = { draft: { title: "Cooking travel diary" }, categoryIds: [trips.id], minScore: 0 };
    const included = await suggestCategories(store, input, { access: owner, embeddingProvider: fakeProvider() });
    assert.equal(included.suggestions[0].candidates[0].memberCount, 3);
    const excluded = await suggestCategories(store, input, { access: owner, embeddingProvider: fakeProvider(), excludeArtifactIds: [justCreated.id] });
    const [top] = excluded.suggestions[0].candidates;
    assert.equal(top.memberCount, 2);
    assert.ok(!top.examples.includes("Cooking travel diary"));
  });
});

test("draft suggestions fall back to title and tag overlap", async () => {
  await fixture(async (store, owner) => {
    const r1 = await artifact(store, owner, "Quarterly budget review", { tags: ["finance"], vector: [0, 1, 0] });
    const n1 = await artifact(store, owner, "Garden notes", { tags: ["home"], vector: [1, 0, 0] });
    const budget = await category(store, owner, "Budget", [r1.id]);
    await category(store, owner, "Garden", [n1.id]);
    const draft = { title: "Annual budget review", tags: ["Finance"] };

    const withoutProvider = await suggestCategories(store, { draft }, { access: owner });
    assert.equal(withoutProvider.method, "lexical");
    assert.equal(withoutProvider.embeddings, null);
    assert.equal(withoutProvider.suggestions[0].semanticBaseline, null);
    assert.equal(withoutProvider.suggestions[0].candidates[0].categoryId, budget.id);
    assert.equal(withoutProvider.suggestions[0].candidates[0].signals.tags, 1);

    const failing = await suggestCategories(store, { draft }, { access: owner, embeddingProvider: fakeProvider({ fail: true }) });
    assert.equal(failing.method, "lexical");
    assert.equal(failing.suggestions[0].candidates[0].categoryId, budget.id);
  });
});

test("a draft is not embedded when the store has no stored vectors or the caller has no categories", async () => {
  await fixture(async (store, owner) => {
    const calls = [];
    const empty = await suggestCategories(store, { draft: { title: "Cooking plan" } }, { access: owner, embeddingProvider: fakeProvider({ calls }) });
    assert.deepEqual(empty.suggestions[0].candidates, []);
    assert.equal(calls.length, 0, "no categories means no provider call");
    const plain = await artifact(store, owner, "Cooking basics");
    await category(store, owner, "Kitchen", [plain.id]);
    const lexical = await suggestCategories(store, { draft: { title: "Cooking plan" } }, { access: owner, embeddingProvider: fakeProvider({ calls }) });
    assert.equal(lexical.method, "lexical");
    assert.equal(calls.length, 0, "no stored vectors means nothing to compare the draft with");
  });
});

test("draft input is validated and combines with no other target mode", async () => {
  await fixture(async (store, owner) => {
    const existing = await artifact(store, owner, "Doc");
    for (const input of [
      { draft: null },
      { draft: "title" },
      { draft: [] },
      { draft: {} },
      { draft: { title: "   " } },
      { draft: { title: 42 } },
      { draft: { title: "x".repeat(501) } },
      { draft: { title: "Ok", content: 5 } },
      { draft: { title: "Ok", tags: "one" } },
      { draft: { title: "Ok", tags: [1] } },
      { draft: { title: "Ok", tags: Array.from({ length: 51 }, (_, index) => `t${index}`) } },
      { draft: { title: "Ok", tags: ["x".repeat(101)] } },
      { draft: { title: "Ok" }, artifactIds: [existing.id] },
      { draft: { title: "Ok" }, uncategorized: true },
      { artifactIds: [existing.id], uncategorized: true },
      {}
    ]) {
      await assert.rejects(suggestCategories(store, input, { access: owner }), { statusCode: 400, code: "INVALID_INPUT" }, JSON.stringify(input).slice(0, 80));
    }
    const ok = await suggestCategories(store, { draft: { title: "Ok", content: "", tags: [] }, uncategorized: false }, { access: owner });
    assert.equal(ok.suggestions[0].artifactId, null);
    await assert.rejects(suggestCategories(store, { draft: { title: "Ok" } }, { access: { userId: null, role: null, anonymous: true } }), { code: "forbidden" });
  });
});

test("automatic placement needs a clear, strong top candidate", () => {
  const candidate = (categoryId, score) => ({ categoryId, score });
  assert.equal(AUTO_CATEGORIZE_MIN_SCORE, 0.25);
  assert.equal(AUTO_CATEGORIZE_MIN_LEAD, 0.15);
  assert.equal(autoPlacementChoice({ candidates: [], noGoodMatch: true }).choice, null);
  assert.equal(autoPlacementChoice({ candidates: [candidate("a", 0.3)], noGoodMatch: true }).choice, null);
  assert.equal(autoPlacementChoice({ candidates: [candidate("a", 0.24)], noGoodMatch: false }).choice, null);
  assert.equal(autoPlacementChoice({ candidates: [candidate("a", 0.25)], noGoodMatch: false }).choice.categoryId, "a");
  // 0.36 - 0.21 is 0.14999... in floating point; the lead is compared in hundredths.
  assert.equal(autoPlacementChoice({ candidates: [candidate("a", 0.36), candidate("b", 0.21)], noGoodMatch: false }).choice.categoryId, "a");
  // A match like the local model's "Security 0.34 vs Printing 0.06" is placed.
  assert.equal(autoPlacementChoice({ candidates: [candidate("a", 0.34), candidate("b", 0.06)], noGoodMatch: false }).choice.categoryId, "a");
  const close = autoPlacementChoice({ candidates: [candidate("a", 0.45), candidate("b", 0.31)], noGoodMatch: false });
  assert.equal(close.choice, null);
  assert.match(close.reason, /led the next candidate by only 0.14/);
});

test("create placement arguments are validated", () => {
  assert.deepEqual(normalizeCreatePlacement({}), { categoryIds: null, autoCategorize: false });
  assert.deepEqual(normalizeCreatePlacement({ categoryIds: [" a ", "a", "b"], autoCategorize: true }), { categoryIds: ["a", "b"], autoCategorize: true });
  assert.deepEqual(normalizeCreatePlacement({ categoryIds: [] }), { categoryIds: null, autoCategorize: false });
  for (const input of [
    { categoryIds: "a" },
    { categoryIds: [""] },
    { categoryIds: [1] },
    { categoryIds: Array.from({ length: 21 }, (_, index) => `c${index}`) },
    { autoCategorize: "yes" }
  ]) {
    assert.throws(() => normalizeCreatePlacement(input), { code: "INVALID_INPUT", statusCode: 400 }, JSON.stringify(input).slice(0, 80));
  }
});

test("a placement that fails after the create is reported and leaves suggestions", async () => {
  await fixture(async (store, owner) => {
    const member = await artifact(store, owner, "Release notes 1.0", { tags: ["release"] });
    const releases = await category(store, owner, "Releases", [member.id]);
    const gone = await category(store, owner, "Gone");
    await deleteCategory(store, gone.id, { access: owner });
    const created = await createArtifact(store, { title: "Release notes 2.0", content: "notes", tags: ["release"], visibility: "private", access: owner });
    const output = await placeCreatedArtifact(store, created, "notes", { categoryIds: [releases.id, gone.id], autoCategorize: false }, { access: owner });
    assert.deepEqual(output.categories.applied, []);
    assert.equal(output.categories.auto, false);
    assert.equal(output.categories.error.code, "CATEGORY_NOT_FOUND");
    assert.equal(output.categorySuggestions[0].categoryId, releases.id);
    assert.match(output.categoryNextSteps, /artifacty_category_set_membership/);
    const counts = await listCategories(store, { access: owner });
    assert.equal(counts.find((item) => item.id === releases.id).artifactCount, 1, "memberships are all-or-nothing");

    const anonymous = await placeCreatedArtifact(store, created, "notes", { categoryIds: null, autoCategorize: true }, { access: { userId: null, role: null, anonymous: true } });
    assert.deepEqual(anonymous.categories.applied, []);
    assert.equal(anonymous.categorySuggestions, undefined);
  });
});
