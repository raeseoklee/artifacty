import { ensureStore, openDatabase, transaction, insertAuditRow } from "./storage.js";

// Personal browser preferences live in the existing meta key/value table so
// stores need no schema change (PostgreSQL skips initialization when the
// store version already matches).
export const CATEGORY_DRAG_DEFAULTS = ["move", "copy"];
const DEFAULTS = Object.freeze({ categoryDragDefault: "move" });

function invalid(message) {
  return Object.assign(new Error(message), { code: "INVALID_INPUT", statusCode: 400 });
}

function preferenceKey(userId) {
  if (typeof userId !== "string" || !userId) throw invalid("A user ID is required for preferences");
  return `user_preferences:${userId}`;
}

// A corrupt stored value only affects one person's convenience setting, so it
// falls back to the defaults instead of blocking the page.
function readPreferences(db, key) {
  const row = db.prepare("SELECT value FROM meta WHERE key = ?").get(key);
  if (!row) return { ...DEFAULTS };
  try {
    const value = JSON.parse(row.value);
    return {
      categoryDragDefault: CATEGORY_DRAG_DEFAULTS.includes(value?.categoryDragDefault) ? value.categoryDragDefault : DEFAULTS.categoryDragDefault
    };
  } catch {
    return { ...DEFAULTS };
  }
}

async function withDatabase(store, action) {
  await ensureStore(store);
  const db = openDatabase(store);
  try { return action(db); } finally { db.close(); }
}

export async function getUserPreferences(store, userId) {
  const key = preferenceKey(userId);
  return withDatabase(store, (db) => readPreferences(db, key));
}

export async function setUserPreferences(store, userId, input = {}, { audit } = {}) {
  const key = preferenceKey(userId);
  if (!input || typeof input !== "object" || Array.isArray(input)) throw invalid("Preferences must be an object");
  const { categoryDragDefault } = input;
  if (!CATEGORY_DRAG_DEFAULTS.includes(categoryDragDefault)) {
    throw invalid(`categoryDragDefault must be one of: ${CATEGORY_DRAG_DEFAULTS.join(", ")}`);
  }
  return withDatabase(store, (db) => transaction(db, () => {
    const previous = readPreferences(db, key);
    const next = { ...previous, categoryDragDefault };
    const stored = db.prepare("SELECT value FROM meta WHERE key = ?").get(key);
    if (stored?.value === JSON.stringify(next)) return next;
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)").run(key, JSON.stringify(next));
    insertAuditRow(db, {
      action: "user-preferences-change",
      artifactId: "",
      audit: { ...audit, userId },
      metadata: { previousCategoryDragDefault: previous.categoryDragDefault, categoryDragDefault: next.categoryDragDefault }
    });
    return next;
  }));
}
