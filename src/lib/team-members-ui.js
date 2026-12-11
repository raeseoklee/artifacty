// Server markup for team membership on Admin → Access. Each team is a card with
// the plain checkbox form inside, so membership still works without JavaScript.
// /assets/team-members.js replaces that form with the member editor.
import { uiIcon } from "./ui-icons.js";
import { displayName, sortPeople } from "../client/team-members.js";

const escape = (value) => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");

// Messages the browser module reads; every key exists in each built-in locale.
export const TEAM_MEMBER_MESSAGE_KEYS = [
  "access.members", "access.noUsers", "team.memberCount", "team.memberCountOne", "team.you", "team.remove", "team.undoRemove",
  "team.undoAdd", "team.undo", "team.addHeading", "team.search", "team.searchPlaceholder", "team.searchHelp", "team.filterMembers",
  "team.filterPlaceholder", "team.add", "team.emptyMembers", "team.allMembers", "team.noMatches", "team.moreResults",
  "team.pendingAdded", "team.pendingRemoved", "team.pendingLabel", "team.save", "team.discard", "team.adding", "team.removing",
  "team.announceAdded", "team.announceRemoved", "team.announceUndone", "team.announceKept", "team.announceDiscarded", "team.saved",
  "team.rosterHelp", "team.select", "team.addOne", "team.selectAllShown", "team.addSelected", "team.removeSelected",
  "team.announceBulkAdded", "team.announceBulkRemoved"
];
const PLACEHOLDERS = { count: "{count}", name: "{name}", query: "{query}", shown: "{shown}", total: "{total}", team: "{team}" };

export function teamMemberCountText(view, count) {
  return view.text(count === 1 ? "team.memberCountOne" : "team.memberCount", { count });
}

// Teams open by default only when there are one or two; the browser then
// restores each card's last open state.
export function renderTeamCards({ teams = [], users = [], currentUserId = "", view, localeField = "" }) {
  const active = sortPeople(users.filter((person) => person.active !== false), view.locale);
  const activeIds = new Set(active.map((person) => person.id));
  const openByDefault = teams.length > 0 && teams.length <= 2;
  const cards = teams.map((team, index) => {
    const memberIds = (team.memberIds || []).filter((id) => activeIds.has(id));
    const inactiveCount = (team.memberIds || []).length - memberIds.length;
    const members = new Set(memberIds);
    const key = `team-${index + 1}`;
    // Members first, then everyone else, each in name order.
    const ordered = [...active.filter((person) => members.has(person.id)), ...active.filter((person) => !members.has(person.id))];
    const boxes = ordered.map((person) => {
      const label = `${escape(displayName(person))}${person.email && person.name ? ` (${escape(person.email)})` : ""}${person.id === currentUserId ? ` ${view.text("team.you")}` : ""}`;
      return `<label class="share-principal-name"><input type="checkbox" name="userIds" value="${escape(person.id)}"${members.has(person.id) ? " checked" : ""} class="form-check-input"> ${label}</label>`;
    }).join("");
    return `<details class="team-card" data-team-card data-team-id="${escape(team.id)}" data-team-key="${key}" data-team-name="${escape(team.name)}" data-member-ids="${escape(JSON.stringify(memberIds))}"${openByDefault ? " open" : ""}>
      <summary class="team-card-summary"><span class="team-card-chevron" aria-hidden="true"></span><h3 class="team-card-title"><span class="team-card-name">${escape(team.name)}</span><span class="team-card-sep" aria-hidden="true">·</span><span class="team-card-count" data-team-count>${teamMemberCountText(view, memberIds.length)}</span></h3><span class="team-card-unsaved" data-team-unsaved hidden>${view.text("team.unsaved")}</span></summary>
      <form class="team-card-body editor-form" method="post" action="/admin/teams/${encodeURIComponent(team.id)}/members" autocomplete="off" data-team-form>${localeField}
        ${inactiveCount > 0 ? `<p class="muted team-inactive-note">${view.text(inactiveCount === 1 ? "team.inactiveNoteOne" : "team.inactiveNote", { count: inactiveCount })}</p>` : ""}
        <fieldset class="team-fallback" data-team-fallback><legend>${view.text("access.members")}</legend>${boxes || `<p class="muted">${view.text("access.noUsers")}</p>`}</fieldset>
        <button type="submit" class="btn btn-primary" data-team-fallback-save>${view.text("access.saveMembers")}</button>
      </form>
    </details>`;
  }).join("");
  if (!teams.length) return `<p class="muted">${view.text("access.noTeams")}</p>`;
  const messages = Object.fromEntries(TEAM_MEMBER_MESSAGE_KEYS.map((key) => [key, view.raw(key, PLACEHOLDERS)]));
  const directory = { locale: view.locale, currentUserId, users: active.map(({ id, name, email }) => ({ id, name: name || "", email: email || "" })), messages };
  return `<div class="team-cards" data-team-members>${cards}
    <template data-team-icon="remove">${uiIcon("x", { size: 16 })}</template><template data-team-icon="add">${uiIcon("plus", { size: 16 })}</template><template data-team-icon="undo">${uiIcon("arrow-back-up", { size: 16 })}</template><template data-team-icon="search">${uiIcon("search", { size: 16 })}</template>
    <script type="application/json" id="team-directory">${JSON.stringify(directory).replaceAll("<", "\\u003c")}</script>
  </div>`;
}
