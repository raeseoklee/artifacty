import { listArtifactEmbeddings, openDatabase, visibilityClause } from "./storage.js";
import { categoryAccessClause, currentCategoryAccess } from "./category-schema.js";
import { categoryPathLabel } from "./category-ui.js";
import { cosineSimilarity, embeddingTextForArtifact } from "./embeddings.js";
import { titleTokens } from "./related.js";

// Suggests existing categories for artifacts so an agent can ask the person
// where to file them. The server never decides and never calls an LLM; it
// only ranks the caller's own accessible categories by similarity.
//
// Signals, each 0..1:
// - semantic: cosine similarity between the artifact's stored vector and the
//   category centroid (the mean of its readable members' stored vectors). A
//   category with no member vectors uses an embedding of its path text.
//   Stored artifact vectors are never computed here; a target without a
//   stored vector is scored lexically. A draft (an artifact that is about to
//   be created, or was just created and is not indexed yet) is embedded once,
//   from the same text shape the indexer uses (title, tags, and a content
//   excerpt of at most DRAFT_CONTENT_CHARS characters, purpose "document"),
//   and only when the store has stored vectors to compare it with.
//   Raw cosine is calibrated per target. Many embedding models, including the
//   bundled one, give unrelated text a cosine of 0.6 to 0.8, so a raw value
//   says little on its own. The baseline is the median cosine between the
//   target and the other readable artifacts with stored vectors, which stand
//   in for "unrelated" text in this store. The semantic signal is
//   (cosine - baseline) / (1 - baseline), clamped to 0..1. With fewer than
//   MIN_BASELINE_SAMPLES other vectors the baseline is 0 (raw cosine).
// - title: the larger of (a) the share of category path words that appear in
//   the artifact title and (b) the mean Jaccard overlap with the three most
//   similar member titles.
// - tags: the share of the artifact's tags that some member also carries.
//
// Combined score, kept simple and explainable:
//   with a semantic signal:    0.7 * semantic + 0.2 * title + 0.1 * tags
//   without a semantic signal: 0.7 * title + 0.3 * tags
//
// Exactly one target mode is used per call: artifactIds, uncategorized: true,
// or draft: { title, content?, tags? }. A draft suggestion has artifactId null.
//
// `embeddings` names the provider and model only when at least one score used
// vectors, so it is non-null exactly when `method` is "semantic".

export const MAX_SUGGEST_ARTIFACTS = 50;
const MAX_LIMIT = 10;
const DEFAULT_LIMIT = 3;
const DEFAULT_MIN_SCORE = 0.25;
const MAX_CATEGORY_IDS = 500;
const MEMBER_TOP_K = 3;
const MAX_EXAMPLES = 3;
const MIN_BASELINE_SAMPLES = 5;
const DRAFT_CONTENT_CHARS = 2000;
export const MAX_DRAFT_TITLE_LENGTH = 500;
const MAX_DRAFT_TAGS = 50;
const MAX_DRAFT_TAG_LENGTH = 100;
const SEMANTIC_WEIGHTS = { semantic: 0.7, title: 0.2, tags: 0.1 };
const LEXICAL_WEIGHTS = { title: 0.7, tags: 0.3 };

function invalid(message) {
  return Object.assign(new Error(message), { code: "INVALID_INPUT", statusCode: 400 });
}

function artifactNotFound() {
  return Object.assign(new Error("Artifact not found"), { code: "ARTIFACT_NOT_FOUND", statusCode: 404 });
}

function categoryNotFound() {
  return Object.assign(new Error("Category not found"), { code: "CATEGORY_NOT_FOUND", statusCode: 404 });
}

function idList(value, name, max) {
  if (!Array.isArray(value)) throw invalid(`${name} must be an array of IDs`);
  if (!value.length) throw invalid(`${name} must contain at least one ID`);
  if (value.length > max) throw invalid(`${name} must contain at most ${max} IDs`);
  if (value.some((id) => typeof id !== "string" || !id.trim() || id.length > 80)) throw invalid(`${name} must contain non-empty ID strings`);
  return [...new Set(value.map((id) => id.trim()))];
}

function normalizeDraft(draft) {
  if (!draft || typeof draft !== "object" || Array.isArray(draft)) throw invalid("draft must be an object with a title");
  const { title, content, tags } = draft;
  if (typeof title !== "string" || !title.trim()) throw invalid("draft.title must be a non-empty string");
  if (title.length > MAX_DRAFT_TITLE_LENGTH) throw invalid(`draft.title must contain at most ${MAX_DRAFT_TITLE_LENGTH} characters`);
  if (content !== undefined && content !== null && typeof content !== "string") throw invalid("draft.content must be a string");
  if (tags !== undefined && tags !== null) {
    if (!Array.isArray(tags) || tags.length > MAX_DRAFT_TAGS) throw invalid(`draft.tags must be an array of at most ${MAX_DRAFT_TAGS} strings`);
    if (tags.some((tag) => typeof tag !== "string" || tag.length > MAX_DRAFT_TAG_LENGTH)) {
      throw invalid(`draft.tags must contain strings of at most ${MAX_DRAFT_TAG_LENGTH} characters`);
    }
  }
  return {
    title: title.trim(),
    content: typeof content === "string" ? content.slice(0, DRAFT_CONTENT_CHARS) : "",
    tags: Array.isArray(tags) ? tags.map((tag) => tag.trim()).filter(Boolean) : []
  };
}

function normalizeInput(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw invalid("Suggestion input must be an object");
  const { artifactIds, uncategorized, draft, categoryIds, limit, minScore } = input;
  if (uncategorized !== undefined && typeof uncategorized !== "boolean") throw invalid("uncategorized must be true or false");
  const explicit = artifactIds !== undefined;
  const modes = [explicit, uncategorized === true, draft !== undefined].filter(Boolean).length;
  if (modes !== 1) throw invalid("Provide exactly one of artifactIds, uncategorized: true, or draft");
  if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_LIMIT)) {
    throw invalid(`limit must be an integer from 1 to ${MAX_LIMIT}`);
  }
  if (minScore !== undefined && (typeof minScore !== "number" || !Number.isFinite(minScore) || minScore < 0 || minScore > 1)) {
    throw invalid("minScore must be a number from 0 to 1");
  }
  return {
    artifactIds: explicit ? idList(artifactIds, "artifactIds", MAX_SUGGEST_ARTIFACTS) : null,
    draft: draft !== undefined ? normalizeDraft(draft) : null,
    categoryIds: categoryIds === undefined ? null : idList(categoryIds, "categoryIds", MAX_CATEGORY_IDS),
    limit: limit ?? DEFAULT_LIMIT,
    minScore: minScore ?? DEFAULT_MIN_SCORE
  };
}

function lowerTags(tagsJson) {
  let tags;
  try { tags = JSON.parse(tagsJson || "[]"); } catch { tags = []; }
  return Array.isArray(tags) ? [...new Set(tags.map((tag) => String(tag).trim().toLowerCase()).filter(Boolean))] : [];
}

function jaccard(left, right) {
  if (!left.length || !right.length) return 0;
  const set = new Set(right);
  const shared = left.filter((token) => set.has(token)).length;
  return shared / new Set([...left, ...right]).size;
}

function coverage(part, whole) {
  if (!part.length || !whole.length) return 0;
  const set = new Set(whole);
  return part.filter((token) => set.has(token)).length / part.length;
}

function placeholders(values) {
  return values.map(() => "?").join(", ");
}

const round = (value) => Math.round(value * 100) / 100;
const clamp = (value) => Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));

function targetRow(row) {
  return { id: row.id, title: row.title, tokens: titleTokens(row.title), tags: lowerTags(row.tags_json) };
}

// Reads targets, categories, and memberships in one database session.
function loadSnapshot(store, access, options) {
  const db = openDatabase(store);
  try {
    access = currentCategoryAccess(db, access);
    const categoryClause = categoryAccessClause(access);
    const categories = db.prepare(`SELECT c.id, c.name, c.scope, c.parent_id, c.team_id, t.name AS team_name
      FROM categories c LEFT JOIN teams t ON t.id = c.team_id WHERE ${categoryClause.sql}`)
      .all(...categoryClause.params)
      .map((row) => ({ id: row.id, name: row.name, scope: row.scope, parentId: row.parent_id || null, teamId: row.team_id || null, teamName: row.team_name || null }));

    const visible = visibilityClause("a.", access);
    let targets;
    let truncated = false;
    if (options.draft) {
      const { title, tags } = options.draft;
      targets = [{ id: null, title, tokens: titleTokens(title), tags: [...new Set(tags.map((tag) => tag.toLowerCase()))], draft: options.draft }];
    } else if (options.artifactIds) {
      const rows = db.prepare(`SELECT a.id, a.title, a.tags_json FROM artifacts a
        WHERE a.id IN (${placeholders(options.artifactIds)}) AND ${visible.sql}`).all(...options.artifactIds, ...visible.params);
      const byId = new Map(rows.map((row) => [row.id, row]));
      // Unknown and unreadable IDs fail the same way so existence is not revealed.
      if (options.artifactIds.some((id) => !byId.has(id))) throw artifactNotFound();
      targets = options.artifactIds.map((id) => targetRow(byId.get(id)));
    } else {
      const member = categoryAccessClause(access, "uc");
      const rows = db.prepare(`SELECT a.id, a.title, a.tags_json FROM artifacts a
        WHERE a.archived_at IS NULL AND ${visible.sql}
          AND NOT EXISTS (SELECT 1 FROM category_artifacts uca JOIN categories uc ON uc.id = uca.category_id
            WHERE uca.artifact_id = a.id AND ${member.sql})
        ORDER BY a.updated_at DESC, a.id LIMIT ?`).all(...visible.params, ...member.params, MAX_SUGGEST_ARTIFACTS + 1);
      truncated = rows.length > MAX_SUGGEST_ARTIFACTS;
      targets = rows.slice(0, MAX_SUGGEST_ARTIFACTS).map(targetRow);
    }

    // Current memberships of the targets, limited to the caller's categories.
    const currentByTarget = new Map(targets.map((target) => [target.id, []]));
    const ids = targets.map((target) => target.id).filter(Boolean);
    if (ids.length) {
      const rows = db.prepare(`SELECT ca.category_id, ca.artifact_id FROM category_artifacts ca
        JOIN categories c ON c.id = ca.category_id
        WHERE ca.artifact_id IN (${placeholders(ids)}) AND ${categoryClause.sql}`).all(...ids, ...categoryClause.params);
      for (const row of rows) currentByTarget.get(row.artifact_id)?.push(row.category_id);
    }

    // Readable, non-archived members of every accessible category, newest first.
    const members = db.prepare(`SELECT ca.category_id, a.id, a.title, a.tags_json FROM category_artifacts ca
      JOIN categories c ON c.id = ca.category_id JOIN artifacts a ON a.id = ca.artifact_id
      WHERE ${categoryClause.sql} AND a.archived_at IS NULL AND ${visible.sql}
      ORDER BY a.updated_at DESC, a.id`).all(...categoryClause.params, ...visible.params);
    return { access, categories, targets, truncated, currentByTarget, members };
  } finally { db.close(); }
}

function categoryProfiles(categories, members, candidateIds) {
  const profiles = new Map();
  for (const category of categories) {
    if (candidateIds && !candidateIds.has(category.id)) continue;
    const path = categoryPathLabel(category, categories);
    profiles.set(category.id, {
      category, path, pathTokens: titleTokens(path),
      memberIds: [], memberTokens: [], tags: new Set(), examples: [], centroid: null
    });
  }
  for (const row of members) {
    const profile = profiles.get(row.category_id);
    if (!profile) continue;
    profile.memberIds.push(row.id);
    profile.memberTokens.push(titleTokens(row.title));
    for (const tag of lowerTags(row.tags_json)) profile.tags.add(tag);
    if (profile.examples.length < MAX_EXAMPLES) profile.examples.push(row.title);
  }
  return profiles;
}

function centroid(vectors) {
  const dimensions = vectors[0].length;
  const sum = new Float64Array(dimensions);
  let count = 0;
  for (const vector of vectors) {
    if (vector.length !== dimensions) continue;
    for (let index = 0; index < dimensions; index += 1) sum[index] += vector[index];
    count += 1;
  }
  return Float32Array.from(sum, (value) => value / count);
}

// Embeds a draft from the same text shape the indexer stores for artifacts,
// so the draft vector is comparable with stored ones.
async function draftVector(provider, draft) {
  const text = embeddingTextForArtifact({ title: draft.title, tags: draft.tags }, draft.content, DRAFT_CONTENT_CHARS);
  if (!text) return null;
  const embedded = await provider.embed([text], { purpose: "document" });
  if (!Array.isArray(embedded) || embedded.length !== 1) throw new Error("Embedding provider returned an unexpected result");
  return embedded[0]?.length ? embedded[0] : null;
}

// Targets are keyed by artifact ID; the single draft target uses this key.
const DRAFT_KEY = Symbol("draft");
const targetKey = (target) => target.id ?? DRAFT_KEY;

// Returns target vectors and category vectors, or null when embeddings are
// unavailable. Any provider or lookup failure falls back to lexical scoring.
async function semanticVectors(store, access, provider, profiles, targets, excludeIds) {
  if (!provider || typeof provider.embed !== "function") return null;
  try {
    const stored = (await listArtifactEmbeddings(store, { provider: provider.name, model: provider.model, access }))
      .filter((row) => !excludeIds.has(row.artifactId));
    const byArtifact = new Map(stored.map((row) => [row.artifactId, row.vector]));
    const targetVectors = new Map();
    for (const target of targets) {
      if (target.draft) {
        // Without stored vectors there is nothing to compare a draft with,
        // so the provider is not called at all.
        if (!stored.length) continue;
        const vector = await draftVector(provider, target.draft);
        if (vector) targetVectors.set(DRAFT_KEY, vector);
      } else if (byArtifact.has(target.id)) targetVectors.set(target.id, byArtifact.get(target.id));
    }
    const categoryVectors = new Map();
    const missing = [];
    for (const [id, profile] of profiles) {
      const vectors = profile.memberIds.map((memberId) => byArtifact.get(memberId)).filter((vector) => vector?.length);
      if (vectors.length) categoryVectors.set(id, centroid(vectors));
      else missing.push(id);
    }
    // Path text is embedded only when it can be compared with a target vector.
    if (missing.length && targetVectors.size) {
      const embedded = await provider.embed(missing.map((id) => profiles.get(id).path), { purpose: "query" });
      if (!Array.isArray(embedded) || embedded.length !== missing.length) throw new Error("Embedding provider returned an unexpected result");
      missing.forEach((id, index) => {
        if (embedded[index]?.length) categoryVectors.set(id, embedded[index]);
      });
    }
    const baselines = new Map();
    for (const [targetId, targetVector] of targetVectors) baselines.set(targetId, semanticBaseline(targetId, targetVector, stored));
    return { targetVectors, categoryVectors, baselines };
  } catch {
    return null;
  }
}

function semanticBaseline(targetId, targetVector, stored) {
  const values = [];
  for (const row of stored) {
    if (row.artifactId === targetId || row.vector?.length !== targetVector.length) continue;
    const value = cosineSimilarity(targetVector, row.vector);
    if (Number.isFinite(value)) values.push(value);
  }
  if (values.length < MIN_BASELINE_SAMPLES) return 0;
  values.sort((a, b) => a - b);
  const middle = values.length >> 1;
  const median = values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
  // A baseline at or above 1 would divide by zero; such a store carries no signal.
  return Math.min(Math.max(median, 0), 0.99);
}

function calibrated(cosine, baseline) {
  return clamp((cosine - baseline) / (1 - baseline));
}

function lexicalSignals(target, profile) {
  const memberScores = profile.memberTokens.map((tokens) => jaccard(target.tokens, tokens)).sort((a, b) => b - a).slice(0, MEMBER_TOP_K);
  const memberScore = memberScores.length ? memberScores.reduce((sum, value) => sum + value, 0) / memberScores.length : 0;
  return {
    title: Math.max(coverage(profile.pathTokens, target.tokens), memberScore),
    tags: coverage(target.tags, [...profile.tags])
  };
}

// `excludeArtifactIds` (internal) leaves artifacts out of every signal, for
// example an artifact that was just created from the draft being scored.
export async function suggestCategories(store, input = {}, { access, embeddingProvider = null, excludeArtifactIds = [] } = {}) {
  const options = normalizeInput(input);
  const excluded = new Set(excludeArtifactIds);
  const snapshot = loadSnapshot(store, access, options);
  if (excluded.size) snapshot.members = snapshot.members.filter((row) => !excluded.has(row.id));
  const accessible = new Set(snapshot.categories.map((category) => category.id));
  if (options.categoryIds?.some((id) => !accessible.has(id))) throw categoryNotFound();
  const profiles = categoryProfiles(snapshot.categories, snapshot.members, options.categoryIds ? new Set(options.categoryIds) : null);
  const vectors = profiles.size && snapshot.targets.length
    ? await semanticVectors(store, snapshot.access, embeddingProvider, profiles, snapshot.targets, excluded)
    : null;
  let usedVectors = false;

  const suggestions = snapshot.targets.map((target) => {
    const currentCategoryIds = target.id ? snapshot.currentByTarget.get(target.id) || [] : [];
    const current = new Set(currentCategoryIds);
    const targetVector = vectors?.targetVectors.get(targetKey(target));
    const baseline = targetVector ? vectors.baselines.get(targetKey(target)) : null;
    const scored = [];
    for (const [id, profile] of profiles) {
      if (current.has(id)) continue;
      const lexical = lexicalSignals(target, profile);
      const categoryVector = targetVector && vectors.categoryVectors.get(id);
      const semantic = categoryVector ? calibrated(cosineSimilarity(targetVector, categoryVector), baseline) : null;
      if (semantic !== null) usedVectors = true;
      const score = semantic !== null
        ? SEMANTIC_WEIGHTS.semantic * semantic + SEMANTIC_WEIGHTS.title * lexical.title + SEMANTIC_WEIGHTS.tags * lexical.tags
        : LEXICAL_WEIGHTS.title * lexical.title + LEXICAL_WEIGHTS.tags * lexical.tags;
      scored.push({ profile, score: round(clamp(score)), signals: { semantic: semantic === null ? null : round(semantic), title: round(lexical.title), tags: round(lexical.tags) } });
    }
    scored.sort((a, b) => b.score - a.score
      || a.profile.category.name.localeCompare(b.profile.category.name)
      || a.profile.category.id.localeCompare(b.profile.category.id));
    const good = scored.filter((item) => item.score >= options.minScore);
    // When nothing reaches minScore, the closest non-zero matches are still
    // listed so the agent can tell the person they are weak.
    const chosen = (good.length ? good : scored.filter((item) => item.score > 0)).slice(0, options.limit);
    return {
      artifactId: target.id,
      title: target.title,
      currentCategoryIds,
      semanticBaseline: baseline === null ? null : round(baseline),
      candidates: chosen.map(({ profile, score, signals }) => ({
        categoryId: profile.category.id,
        name: profile.category.name,
        path: profile.path,
        scope: profile.category.scope,
        teamId: profile.category.teamId,
        teamName: profile.category.teamName,
        score,
        signals,
        memberCount: profile.memberIds.length,
        examples: [...profile.examples]
      })),
      noGoodMatch: !good.length
    };
  });

  return {
    method: usedVectors ? "semantic" : "lexical",
    embeddings: usedVectors ? { provider: embeddingProvider.name, model: embeddingProvider.model } : null,
    suggestions,
    truncated: snapshot.truncated
  };
}

// What the agent should do with the suggestions. Kept beside the lookup so
// every surface gives the same instruction.
export const CATEGORY_SUGGEST_NEXT_STEPS = "Show the person the candidates with their scores and examples, and ask which categories to use before changing anything. When noGoodMatch is true, say that no existing category fits well and offer to create one or leave the artifact uncategorized. Do not choose for the person.";
