// Administrator defaults for new artifacts and new shares. They apply only when
// the creator or sharer does not choose a value; each artifact can still be
// changed afterwards. The value lives as JSON in the existing `meta` table
// under `artifact_defaults`, so no schema migration is needed and full backups
// carry it with the other meta settings.
//
// storage.js imports readArtifactDefaultsInDb from this module, and this
// module imports storage.js. Keep storage bindings out of top-level code so the
// import cycle stays safe in either evaluation order.
import { ensureStore, openDatabase, transaction, insertAuditRow, ForbiddenError, VISIBILITY_VALUES } from "./storage.js";

export const ARTIFACT_DEFAULTS_KEY = "artifact_defaults";
export const SHARE_PERMISSION_VALUES = Object.freeze(["read", "comment", "edit"]);
export const MAX_AUTO_SHARE_TEAMS = 10;
// What MCP does when an agent creates an artifact without `autoShare` while
// automatic team sharing is configured and the client cannot ask the person
// through elicitation: "ask" refuses the create until the agent asks the
// person, "notify" creates it with the automatic shares and tells the agent.
export const MCP_SHARE_CONFIRMATION_VALUES = Object.freeze(["ask", "notify"]);

const ALLOWED_KEYS = ["visibility", "autoShareTeams", "sharePermission", "mcpShareConfirmation"];

export function baseArtifactDefaults() {
  return { visibility: "team", autoShareTeams: [], sharePermission: "read", mcpShareConfirmation: "ask" };
}

function invalid(message) {
  return Object.assign(new Error(message), { code: "INVALID_INPUT", statusCode: 400 });
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function normalizeChoice(value, allowed, label) {
  const normalized = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!allowed.includes(normalized)) throw invalid(`${label} must be one of: ${allowed.join(", ")}`);
  return normalized;
}

// Keeps one entry per team. When a team appears twice, the stronger
// permission wins, as it does when several sharing grants apply.
function normalizeAutoShareTeams(value) {
  if (!Array.isArray(value)) throw invalid("autoShareTeams must be an array of { teamId, permission }");
  const byTeam = new Map();
  for (const entry of value) {
    if (!isPlainObject(entry) || Object.keys(entry).some((key) => key !== "teamId" && key !== "permission")) {
      throw invalid("Each automatic team share must be an object with teamId and permission");
    }
    const teamId = typeof entry.teamId === "string" ? entry.teamId.trim() : "";
    if (!teamId || teamId.length > 200) throw invalid("Each automatic team share needs a team ID");
    const permission = normalizeChoice(entry.permission, SHARE_PERMISSION_VALUES, "permission");
    const previous = byTeam.get(teamId);
    if (!previous || SHARE_PERMISSION_VALUES.indexOf(permission) > SHARE_PERMISSION_VALUES.indexOf(previous)) byTeam.set(teamId, permission);
  }
  if (byTeam.size > MAX_AUTO_SHARE_TEAMS) throw invalid(`Choose at most ${MAX_AUTO_SHARE_TEAMS} teams for automatic sharing`);
  return [...byTeam].map(([teamId, permission]) => ({ teamId, permission }));
}

// Validates a complete value. Used for stored values and for admin input
// after it has been merged with the current value.
export function normalizeArtifactDefaults(value) {
  if (!isPlainObject(value) || Object.keys(value).some((key) => !ALLOWED_KEYS.includes(key))) {
    throw invalid(`Artifact defaults accept only ${ALLOWED_KEYS.join(", ")}`);
  }
  const base = baseArtifactDefaults();
  return {
    visibility: value.visibility === undefined ? base.visibility : normalizeChoice(value.visibility, VISIBILITY_VALUES, "visibility"),
    autoShareTeams: value.autoShareTeams === undefined ? base.autoShareTeams : normalizeAutoShareTeams(value.autoShareTeams),
    sharePermission: value.sharePermission === undefined ? base.sharePermission : normalizeChoice(value.sharePermission, SHARE_PERMISSION_VALUES, "sharePermission"),
    mcpShareConfirmation: value.mcpShareConfirmation === undefined ? base.mcpShareConfirmation : normalizeChoice(value.mcpShareConfirmation, MCP_SHARE_CONFIRMATION_VALUES, "mcpShareConfirmation")
  };
}

function existingTeams(db, entries) {
  return entries.filter((entry) => db.prepare("SELECT id FROM teams WHERE id = ?").get(entry.teamId));
}

// Reads the stored value with an open handle, inside the caller's transaction
// when there is one. A missing value gives the built-in defaults. A corrupt or
// invalid value must never block artifact creation, so it also falls back to
// the built-in defaults and reports `corrupt: true`. Teams that no longer
// exist are left out.
export function readArtifactDefaultsInDb(db) {
  const row = db.prepare("SELECT value FROM meta WHERE key = ?").get(ARTIFACT_DEFAULTS_KEY);
  if (!row) return { ...baseArtifactDefaults(), corrupt: false };
  let stored;
  try { stored = normalizeArtifactDefaults(JSON.parse(row.value)); }
  catch { return { ...baseArtifactDefaults(), corrupt: true }; }
  return { ...stored, autoShareTeams: existingTeams(db, stored.autoShareTeams), corrupt: false };
}

function publicShape({ visibility, autoShareTeams, sharePermission, mcpShareConfirmation }) {
  return { visibility, autoShareTeams: autoShareTeams.map((entry) => ({ ...entry })), sharePermission, mcpShareConfirmation };
}

// Adds each team's current name to the automatic team shares, for messages
// that must name the teams: the create forms, the MCP share confirmation,
// and create results. Reads with an open handle, inside the caller's
// transaction when there is one.
export function namedAutoShareTeamsInDb(db, entries) {
  const name = db.prepare("SELECT name FROM teams WHERE id = ?");
  return entries.map(({ teamId, permission }) => ({ teamId, teamName: name.get(teamId)?.name || teamId, permission }));
}

async function withDatabase(store, action) {
  await ensureStore(store);
  const db = openDatabase(store);
  try { return action(db); } finally { db.close(); }
}

export async function getArtifactDefaults(store) {
  return withDatabase(store, (db) => publicShape(readArtifactDefaultsInDb(db)));
}

// The automatic team shares with team names, plus the MCP confirmation
// setting. Used before a create to describe what it would share.
export async function getAutoSharePlan(store) {
  return withDatabase(store, (db) => {
    const state = readArtifactDefaultsInDb(db);
    return { teams: namedAutoShareTeamsInDb(db, state.autoShareTeams), mcpShareConfirmation: state.mcpShareConfirmation };
  });
}

// Same as getArtifactDefaults, plus `corrupt` so the admin page can warn
// that the stored value was ignored.
export async function getArtifactDefaultsState(store) {
  return withDatabase(store, (db) => {
    const state = readArtifactDefaultsInDb(db);
    return { defaults: publicShape(state), corrupt: state.corrupt };
  });
}

// Administrator only. Fields left out keep their current value. Writes one
// `artifact-defaults-change` audit row when the value changes.
export async function setArtifactDefaults(store, input, { access, audit } = {}) {
  if (access && access.role !== "admin") throw new ForbiddenError("Administrator access required");
  if (!isPlainObject(input) || Object.keys(input).some((key) => !ALLOWED_KEYS.includes(key))) {
    throw invalid(`Artifact defaults accept only ${ALLOWED_KEYS.join(", ")}`);
  }
  // Validate the input on its own first so errors name the submitted field.
  normalizeArtifactDefaults(input);
  audit = { ...audit, userId: access?.userId || audit?.userId };
  return withDatabase(store, (db) => transaction(db, () => {
    const current = readArtifactDefaultsInDb(db);
    const next = normalizeArtifactDefaults({ ...publicShape(current), ...input });
    for (const { teamId } of next.autoShareTeams) {
      if (!db.prepare("SELECT id FROM teams WHERE id = ?").get(teamId)) throw invalid(`Unknown team: ${teamId}`);
    }
    const previous = publicShape(current);
    if (!current.corrupt && JSON.stringify(previous) === JSON.stringify(next)) return next;
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)").run(ARTIFACT_DEFAULTS_KEY, JSON.stringify(next));
    insertAuditRow(db, {
      action: "artifact-defaults-change", artifactId: "", audit,
      metadata: { previous: current.corrupt ? null : previous, next }
    });
    return next;
  }));
}
