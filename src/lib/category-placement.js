import { listCategoryPaths, setCategoryMemberships } from "./categories.js";
import { MAX_DRAFT_TITLE_LENGTH, suggestCategories } from "./category-suggest.js";

// Category placement for an artifact at creation time. The caller (MCP
// create) either names categories explicitly, asks for automatic placement,
// or gets suggestions to show the person. Placement never fails the create:
// the artifact already exists, so a failed placement is reported, not thrown.
//
// Automatic placement applies the top draft suggestion only when it is a
// clear winner: the result is not noGoodMatch, the score is at least
// AUTO_CATEGORIZE_MIN_SCORE, and it leads the second candidate by at least
// AUTO_CATEGORIZE_MIN_LEAD. Explicit categoryIds always win over it.

export const MAX_CREATE_CATEGORY_IDS = 20;
// Calibrated semantic scores for a clear match sit around 0.2 to 0.45 with
// the bundled model, so the absolute floor matches the suggestion threshold,
// and confidence comes from the lead: clear matches led the runner-up by
// 0.14 to 0.30 in checks with the local model, unrelated text by under 0.05.
export const AUTO_CATEGORIZE_MIN_SCORE = 0.25;
export const AUTO_CATEGORIZE_MIN_LEAD = 0.15;
const SUGGESTION_LIMIT = 3;
const MAX_DRAFT_TAGS = 50;
const MAX_DRAFT_TAG_LENGTH = 100;

export const CREATE_CATEGORY_NEXT_STEPS = "This artifact was created without a category. Show the person these category suggestions with their paths and scores, ask which to use, and add the artifact with artifacty_category_set_membership only after they choose. Do not choose for them. Team categories are visible to every member of that team. Pass autoCategorize: true on create only when the person asked for automatic placement.";
const WEAK_SUGGESTIONS_NOTE = " No suggestion is a strong match: offer to create a new category or to leave the artifact uncategorized.";

function invalid(message) {
  return Object.assign(new Error(message), { code: "INVALID_INPUT", statusCode: 400 });
}

function categoryNotFound() {
  return Object.assign(new Error("Category not found"), { code: "CATEGORY_NOT_FOUND", statusCode: 404 });
}

// Validates the create arguments. Returns { categoryIds: string[] | null, autoCategorize }.
export function normalizeCreatePlacement({ categoryIds, autoCategorize } = {}) {
  if (autoCategorize !== undefined && typeof autoCategorize !== "boolean") throw invalid("autoCategorize must be true or false");
  let ids = null;
  if (categoryIds !== undefined && categoryIds !== null) {
    if (!Array.isArray(categoryIds)) throw invalid("categoryIds must be an array of category IDs");
    if (categoryIds.length > MAX_CREATE_CATEGORY_IDS) throw invalid(`categoryIds must contain at most ${MAX_CREATE_CATEGORY_IDS} IDs`);
    if (categoryIds.some((id) => typeof id !== "string" || !id.trim() || id.length > 80)) throw invalid("categoryIds must contain non-empty ID strings");
    ids = [...new Set(categoryIds.map((id) => id.trim()))];
    if (!ids.length) ids = null;
  }
  return { categoryIds: ids, autoCategorize: autoCategorize === true };
}

// Checks, before the artifact exists, that every requested category is
// usable by the caller, so a typo does not leave an uncategorized artifact.
// Throws `forbidden` for anonymous callers and CATEGORY_NOT_FOUND otherwise.
export async function assertPlacementCategories(store, placement, { access } = {}) {
  if (!placement.categoryIds) return;
  const accessible = new Set((await listCategoryPaths(store, { access })).map((category) => category.id));
  if (placement.categoryIds.some((id) => !accessible.has(id))) throw categoryNotFound();
}

const BINARY_FORMATS = new Set(["image", "video"]);

function draftFor(artifact, content) {
  const tags = (Array.isArray(artifact.tags) ? artifact.tags : [])
    .filter((tag) => typeof tag === "string" && tag.length <= MAX_DRAFT_TAG_LENGTH)
    .slice(0, MAX_DRAFT_TAGS);
  return {
    title: String(artifact.title || "").slice(0, MAX_DRAFT_TITLE_LENGTH),
    content: typeof content === "string" && !BINARY_FORMATS.has(artifact.version?.format) ? content : "",
    tags
  };
}

function errorSummary(error) {
  return { code: error?.code || "error", message: error?.message || "Category placement failed" };
}

async function applyPlacement(store, artifactId, entries, { access, audit }) {
  await setCategoryMemberships(store, entries.map((entry) => ({ categoryId: entry.categoryId, artifactId, present: true })), { access, audit });
  return entries;
}

// Decides whether the top suggestion is clear enough to apply on its own.
export function autoPlacementChoice(suggestion) {
  const [top, second] = suggestion?.candidates || [];
  if (!top) return { choice: null, reason: "No existing category matched the artifact." };
  if (suggestion.noGoodMatch) return { choice: null, reason: "No existing category is a good match." };
  if (top.score < AUTO_CATEGORIZE_MIN_SCORE) {
    return { choice: null, reason: `The best match scored ${top.score}, below ${AUTO_CATEGORIZE_MIN_SCORE}.` };
  }
  // Scores carry two decimals; compare the lead in whole hundredths.
  const lead = second ? Math.round((top.score - second.score) * 100) / 100 : top.score;
  if (lead < AUTO_CATEGORIZE_MIN_LEAD) {
    return { choice: null, reason: `The best match led the next candidate by only ${lead}, below ${AUTO_CATEGORIZE_MIN_LEAD}.` };
  }
  return { choice: top, reason: `The best match scored ${top.score} and led the next candidate by ${lead}.` };
}

// Places a just-created artifact and returns the fields to add to the create
// result: `categories`, and `categorySuggestions` with `categoryNextSteps`
// when nothing was placed and the caller has categories. Never throws.
export async function placeCreatedArtifact(store, artifact, content, placement, { access, audit, embeddingProvider = null } = {}) {
  const output = {};
  let known = null;
  try {
    known = await listCategoryPaths(store, { access });
  } catch {
    known = null; // anonymous callers have no categories
  }
  const byId = new Map((known || []).map((category) => [category.id, category]));
  const describe = (categoryId, score = null) => {
    const category = byId.get(categoryId);
    return { categoryId, path: category?.path ?? null, scope: category?.scope ?? null, teamName: category?.teamName ?? null, score };
  };

  if (placement.categoryIds) {
    const reason = placement.autoCategorize
      ? "categoryIds was given, so autoCategorize was not used: explicit categories win."
      : "Placed in the categories given in categoryIds.";
    try {
      const applied = await applyPlacement(store, artifact.id, placement.categoryIds.map((id) => describe(id)), { access, audit });
      return { categories: { applied, auto: false, reason } };
    } catch (error) {
      output.categories = {
        applied: [],
        auto: false,
        reason: "The artifact was created, but it could not be placed in the categories given in categoryIds.",
        error: errorSummary(error)
      };
    }
  }

  if (!known || !known.length) {
    if (placement.autoCategorize && !output.categories) {
      output.categories = {
        applied: [],
        auto: false,
        reason: known ? "This account has no categories yet." : "Automatic placement needs a signed-in account with categories."
      };
    }
    return output;
  }

  let suggestion;
  try {
    const result = await suggestCategories(store, { draft: draftFor(artifact, content), limit: SUGGESTION_LIMIT }, {
      access, embeddingProvider, excludeArtifactIds: [artifact.id]
    });
    suggestion = result.suggestions[0];
  } catch (error) {
    if (placement.autoCategorize && !output.categories) {
      output.categories = { applied: [], auto: false, reason: "Category suggestions are unavailable.", error: errorSummary(error) };
    }
    return output;
  }

  if (placement.autoCategorize && !output.categories) {
    const { choice, reason } = autoPlacementChoice(suggestion);
    if (choice) {
      try {
        const applied = await applyPlacement(store, artifact.id, [describe(choice.categoryId, choice.score)], { access, audit });
        return { categories: { applied, auto: true, reason } };
      } catch (error) {
        output.categories = { applied: [], auto: false, reason: `${reason} It could not be applied.`, error: errorSummary(error) };
      }
    } else {
      output.categories = { applied: [], auto: false, reason };
    }
  }

  output.categorySuggestions = suggestion.candidates;
  output.categoryNextSteps = CREATE_CATEGORY_NEXT_STEPS + (suggestion.noGoodMatch ? WEAK_SUGGESTIONS_NOTE : "");
  return output;
}
