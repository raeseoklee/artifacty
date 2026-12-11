// Team membership editor for Admin → Access. The server renders each team as a
// <details> card holding the plain checkbox form; this module replaces that form
// with a member list, a people search, bulk selection, and a staged-change
// summary. Saving still submits the same form, so the server route, its checks,
// and the audit stay the same.
import { rangeSelection } from "./category-organizer.js";

const HANGUL_START = 0xac00;
const HANGUL_END = 0xd7a3;
const CHOSEONG = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";
const RESULT_LIMIT = 50;
const MEMBER_FILTER_THRESHOLD = 10;
const OPEN_STATE_KEY = "artifacty.access.teamOpen";
const FLASH_KEY = "artifacty.access.teamSaved";

// Ids in `next` but not in `original` are added; the reverse are removed.
// Both lists keep the order of their source so the summary reads predictably.
export function pendingMembership(original, next) {
  const before = new Set(original);
  const after = new Set(next);
  return {
    added: [...after].filter((id) => !before.has(id)),
    removed: [...before].filter((id) => !after.has(id))
  };
}

// NFC first: macOS input and pasted text can arrive as decomposed jamo.
export function normalizeSearchText(value) {
  return String(value ?? "").normalize("NFC").toLocaleLowerCase().replace(/\s+/g, " ").trim();
}

// The initial consonant of a precomposed Hangul syllable, or the character itself.
export function choseong(text) {
  return [...String(text ?? "")].map((char) => {
    const code = char.codePointAt(0);
    return code >= HANGUL_START && code <= HANGUL_END ? CHOSEONG[Math.floor((code - HANGUL_START) / 588)] : char;
  }).join("");
}

// A query character matches when it is the same character, or when it is a
// lone initial consonant (ㄱ, ㅁ, …) and the name has a syllable starting with it.
function charMatches(queryChar, char) {
  return queryChar === char || (CHOSEONG.includes(queryChar) && choseong(char) === queryChar);
}

function hangulAwareIncludes(haystack, needle) {
  const hay = [...haystack];
  const pins = [...needle];
  for (let start = 0; start + pins.length <= hay.length; start += 1) {
    if (pins.every((char, offset) => charMatches(char, hay[start + offset]))) return true;
  }
  return false;
}

// Substring match on name or email. Spaces are optional ("김 민수" finds
// "김민수"), and initial consonants match syllables ("ㄱㅁㅅ" or "김ㅁ" finds "김민수").
export function matchesPerson(person, query) {
  const needle = normalizeSearchText(query);
  if (!needle) return true;
  const compact = needle.replace(/ /g, "");
  return [person?.name, person?.email].some((field) => {
    const value = normalizeSearchText(field);
    if (!value) return false;
    return value.includes(needle) || hangulAwareIncludes(value.replace(/ /g, ""), compact);
  });
}

export function displayName(person) {
  return String(person?.name || person?.email || person?.id || "");
}

// Name order for the reader's language; email breaks ties between equal names.
export function sortPeople(people, locale) {
  let collator;
  try { collator = new Intl.Collator(locale || undefined, { sensitivity: "base", numeric: true }); }
  catch { collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true }); }
  return [...people].sort((left, right) => collator.compare(displayName(left), displayName(right))
    || collator.compare(String(left?.email || ""), String(right?.email || ""))
    || String(left?.id).localeCompare(String(right?.id)));
}

// Moves the focused row of a list. Returns -1 for an empty list.
export function moveActiveIndex(current, delta, length) {
  if (length <= 0) return -1;
  if (current < 0) return delta > 0 ? 0 : length - 1;
  return Math.min(length - 1, Math.max(0, current + delta));
}

// Whether a saved-change notice still describes the page: the reloaded
// membership must equal the set the browser submitted.
export function sameMembers(left, right) {
  const a = new Set(left);
  const b = new Set(right);
  return a.size === b.size && [...a].every((id) => b.has(id));
}

// Bulk selection. A selection survives filtering, but bulk actions and their
// counts apply only to the rows that are shown, so nothing hidden changes.
export function visibleSelection(selected, shownIds) {
  return shownIds.filter((id) => selected.has(id));
}

export function selectAllState(selected, shownIds) {
  const count = visibleSelection(selected, shownIds).length;
  return count === 0 ? "none" : count === shownIds.length ? "all" : "some";
}

// "Select all shown": selects every shown row, or clears them when all are selected.
export function toggleAllShown(selected, shownIds) {
  const next = new Set(selected);
  if (selectAllState(selected, shownIds) === "all") for (const id of shownIds) next.delete(id);
  else for (const id of shownIds) next.add(id);
  return next;
}

// Shift-click: sets every row between the anchor and the clicked row to the
// clicked row's new state. Without a shown anchor, only the clicked row changes.
export function rangeToggle(order, selected, anchorId, targetId, checked) {
  const from = order.indexOf(anchorId);
  const to = order.indexOf(targetId);
  if (from < 0 || to < 0) {
    const next = new Set(selected);
    checked ? next.add(targetId) : next.delete(targetId);
    return next;
  }
  if (checked) return rangeSelection(order, selected, anchorId, targetId, Infinity);
  const next = new Set(selected);
  for (const id of order.slice(Math.min(from, to), Math.max(from, to) + 1)) next.delete(id);
  return next;
}

// Stages a bulk action on the membership set: "add" puts ids in, "remove" takes them out.
export function applyBulk(next, ids, operation) {
  const result = new Set(next);
  for (const id of ids) operation === "add" ? result.add(id) : result.delete(id);
  return result;
}

function readJson(storage, key) {
  try { return JSON.parse(storage?.getItem(key) || "null"); } catch { return null; }
}

function writeJson(storage, key, value) {
  try { value === null ? storage?.removeItem(key) : storage?.setItem(key, JSON.stringify(value)); } catch { /* storage may be unavailable */ }
}

function element(document, tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "className") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key === "dataset") Object.assign(node.dataset, value);
    else node.setAttribute(key, value === true ? "" : String(value));
  }
  node.append(...children.filter((child) => child !== null && child !== undefined && child !== false));
  return node;
}

function iconNode(root, name) {
  const template = root.querySelector(`template[data-team-icon="${name}"]`);
  return template ? template.content.firstElementChild.cloneNode(true) : null;
}

function isComposing(event) {
  return event.isComposing || event.keyCode === 229;
}

export function enhanceTeamMembers(document, { window: win = globalThis.window } = {}) {
  const root = document.querySelector("[data-team-members]");
  const data = JSON.parse(document.getElementById("team-directory")?.textContent || "null");
  if (!root || !data) return null;
  const messages = data.messages || {};
  const text = (key, params = {}) => String(messages[key] ?? key).replace(/\{(\w+)\}/g, (match, name) => params[name] ?? match);
  const people = new Map((data.users || []).map((person) => [person.id, person]));
  const localStore = (() => { try { return win?.localStorage; } catch { return null; } })();
  const sessionStore = (() => { try { return win?.sessionStorage; } catch { return null; } })();
  const reduceMotion = win?.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const countText = (count) => text(count === 1 ? "team.memberCountOne" : "team.memberCount", { count });
  const editors = [];

  // Open state per browser. Saving a team reopens it so the result is visible.
  const openState = readJson(localStore, OPEN_STATE_KEY) || {};
  const flash = readJson(sessionStore, FLASH_KEY);
  writeJson(sessionStore, FLASH_KEY, null);

  for (const card of root.querySelectorAll("[data-team-card]")) {
    const editor = enhanceCard(card);
    if (editor) editors.push(editor);
  }

  win?.addEventListener?.("beforeunload", (event) => {
    if (!editors.some((editor) => editor.isDirty() && !editor.submitting)) return;
    event.preventDefault();
    event.returnValue = "";
  });

  function enhanceCard(card) {
    const teamId = card.dataset.teamId;
    const teamName = card.dataset.teamName || "";
    const form = card.querySelector("form[data-team-form]");
    const fallback = card.querySelector("[data-team-fallback]");
    if (!form || !fallback) return null;
    const original = new Set(JSON.parse(card.dataset.memberIds || "[]").filter((id) => people.has(id)));
    let next = new Set(original);
    const ids = card.dataset.teamKey;
    const state = { query: "", filter: "", submitting: false };
    // One selection, anchor, and focused row per list.
    const lists = {
      roster: { selected: new Set(), anchor: null, focusId: null, shown: [] },
      candidates: { selected: new Set(), anchor: null, focusId: null, shown: [] }
    };

    if (Object.hasOwn(openState, teamId)) card.open = Boolean(openState[teamId]);
    card.addEventListener("toggle", () => {
      openState[teamId] = card.open;
      writeJson(localStore, OPEN_STATE_KEY, openState);
    });

    const status = element(document, "p", { className: "visually-hidden", role: "status", "aria-live": "polite" });

    function bulkBar(listName, buttonClass) {
      const all = element(document, "input", { type: "checkbox", className: "form-check-input", dataset: { selectAll: listName } });
      const button = element(document, "button", { type: "button", className: `btn ${buttonClass} team-bulk-action`, disabled: true, dataset: { bulk: listName } });
      return { all, button, node: element(document, "div", { className: "team-bulk" }, element(document, "label", { className: "team-select-all" }, all, element(document, "span", { text: text("team.selectAllShown") })), button) };
    }

    // Members pane.
    const rosterHeading = element(document, "h4", { id: `${ids}-roster-heading`, text: text("access.members") });
    const rosterCount = element(document, "span", { className: "team-pane-count" });
    const filterInput = element(document, "input", { type: "search", className: "form-control", placeholder: text("team.filterPlaceholder"), autocomplete: "off", spellcheck: "false", "aria-label": text("team.filterMembers"), maxlength: 200 });
    const filterField = element(document, "label", { className: "team-search team-filter" }, iconNode(root, "search"), filterInput);
    const rosterBulk = bulkBar("roster", "btn-outline-danger");
    const roster = element(document, "ul", { className: "team-roster", "aria-labelledby": `${ids}-roster-heading`, dataset: { list: "roster" } });
    const rosterEmpty = element(document, "p", { className: "team-empty", hidden: true });
    const rosterHelp = element(document, "p", { className: "team-help", text: text("team.rosterHelp") });
    const rosterPane = element(document, "section", { className: "team-pane team-pane-roster", "aria-labelledby": `${ids}-roster-heading` },
      element(document, "header", { className: "team-pane-head" }, rosterHeading, rosterCount), filterField, rosterBulk.node, roster, rosterEmpty, rosterHelp);

    // Add pane.
    const addHeading = element(document, "h4", { id: `${ids}-add-heading`, text: text("team.addHeading") });
    const helpId = `${ids}-search-help`;
    const searchInput = element(document, "input", {
      type: "search", className: "form-control", "aria-describedby": helpId, "aria-label": text("team.search"),
      placeholder: text("team.searchPlaceholder"), autocomplete: "off", spellcheck: "false", maxlength: 200
    });
    const searchField = element(document, "label", { className: "team-search" }, iconNode(root, "search"), searchInput);
    const help = element(document, "p", { className: "team-help", id: helpId, text: text("team.searchHelp") });
    const addBulk = bulkBar("candidates", "btn-primary");
    const candidates = element(document, "ul", { className: "team-candidates", "aria-labelledby": `${ids}-add-heading`, dataset: { list: "candidates" } });
    const candidatesEmpty = element(document, "p", { className: "team-empty", hidden: true });
    const candidatesMore = element(document, "p", { className: "team-more", hidden: true });
    const addPane = element(document, "section", { className: "team-pane team-pane-add", "aria-labelledby": `${ids}-add-heading` },
      element(document, "header", { className: "team-pane-head" }, addHeading), searchField, help, addBulk.node, candidates, candidatesEmpty, candidatesMore);

    // Pending summary.
    const pendingText = element(document, "p", { className: "team-pending-summary" });
    const pendingChips = element(document, "div", { className: "team-pending-chips" });
    const discard = element(document, "button", { type: "button", className: "btn btn-ghost", text: text("team.discard") });
    const save = element(document, "button", { type: "submit", className: "btn btn-primary", text: text("team.save") });
    const pending = element(document, "div", { className: "team-pending", role: "region", "aria-label": text("team.pendingLabel", { team: teamName }), hidden: true },
      element(document, "div", { className: "team-pending-body" }, pendingText, pendingChips),
      element(document, "div", { className: "team-pending-actions" }, discard, save));

    const editor = element(document, "div", { className: "team-editor" }, rosterPane, addPane);
    fallback.hidden = true;
    form.querySelector("[data-team-fallback-save]")?.setAttribute("hidden", "");
    form.append(editor, pending, status);
    card.classList.add("is-enhanced");

    const summaryCount = card.querySelector("[data-team-count]");
    const summaryUnsaved = card.querySelector("[data-team-unsaved]");
    const listNodes = { roster, candidates };
    let focusAfter = null;

    function announce(message) {
      status.textContent = "";
      // Clearing first makes a repeated identical message speak again.
      win?.requestAnimationFrame ? win.requestAnimationFrame(() => { status.textContent = message; }) : (status.textContent = message);
    }

    const nameOf = (id) => displayName(people.get(id));
    const chipName = (id) => id === data.currentUserId ? `${nameOf(id)} ${text("team.you")}` : nameOf(id);
    const avatar = (name) => element(document, "span", { className: "team-avatar", "aria-hidden": "true", text: [...name.trim()][0]?.toLocaleUpperCase() || "?" });
    const personText = (person, extra) => element(document, "span", { className: "team-person-text" },
      element(document, "span", { className: "team-person-name" }, displayName(person), extra),
      person.email && person.name ? element(document, "span", { className: "team-person-email", text: person.email }) : null);

    // Each row has one focus target (its checkbox, or its action when it has
    // none). Only the list's current row is in the tab order; arrows move it.
    function rowFocusTarget(row) {
      return row?.querySelector("input[type=checkbox]") || row?.querySelector(".team-row-action");
    }

    function rosterRow(person) {
      const id = person.id;
      const rowState = !original.has(id) ? "added" : next.has(id) ? "member" : "removed";
      const name = displayName(person);
      const you = id === data.currentUserId ? element(document, "span", { className: "team-you", text: ` ${text("team.you")}` }) : null;
      const box = rowState === "removed" ? element(document, "span", { className: "team-check-spacer", "aria-hidden": "true" })
        : element(document, "input", { type: "checkbox", className: "form-check-input team-check", "aria-label": text("team.select", { name }), dataset: { id }, tabindex: -1 });
      if (box.type === "checkbox") box.checked = lists.roster.selected.has(id);
      const badge = rowState === "member" ? null
        : element(document, "span", { className: `team-badge is-${rowState}`, text: text(rowState === "added" ? "team.adding" : "team.removing") });
      const label = text(rowState === "removed" ? "team.undoRemove" : rowState === "added" ? "team.undoAdd" : "team.remove", { name });
      const action = rowState === "removed"
        ? element(document, "button", { type: "button", className: "btn btn-outline-secondary team-row-action", "aria-label": label, tabindex: -1, dataset: { action: "keep", id } },
          iconNode(root, "undo"), element(document, "span", { text: text("team.undo") }))
        : element(document, "button", { type: "button", className: "btn btn-ghost team-row-action team-row-remove", "aria-label": label, title: label, tabindex: -1, dataset: { action: rowState === "added" ? "unadd" : "remove", id } },
          iconNode(root, "remove"));
      return element(document, "li", { className: `team-person is-${rowState}${lists.roster.selected.has(id) && rowState !== "removed" ? " is-selected" : ""}`, dataset: { id } },
        box, avatar(name), personText(person, you), badge, action);
    }

    function candidateRow(person) {
      const name = displayName(person);
      const box = element(document, "input", { type: "checkbox", className: "form-check-input team-check", "aria-label": text("team.select", { name }), dataset: { id: person.id }, tabindex: -1 });
      box.checked = lists.candidates.selected.has(person.id);
      return element(document, "li", { className: `team-candidate${box.checked ? " is-selected" : ""}`, dataset: { id: person.id } },
        box, avatar(name), personText(person),
        element(document, "button", { type: "button", className: "btn team-row-action team-add-pill", "aria-label": text("team.addOne", { name }), tabindex: -1, dataset: { action: "add", id: person.id } },
          iconNode(root, "add"), element(document, "span", { text: text("team.add") })));
    }

    function syncBulk(listName, bulk, label) {
      const list = lists[listName];
      const selectable = list.shown.filter((id) => listName === "candidates" || next.has(id));
      const count = visibleSelection(list.selected, selectable).length;
      const allState = selectAllState(list.selected, selectable);
      bulk.all.checked = allState === "all";
      bulk.all.indeterminate = allState === "some";
      bulk.all.disabled = selectable.length === 0;
      bulk.node.hidden = selectable.length === 0;
      bulk.button.disabled = count === 0;
      bulk.button.textContent = text(label, { count });
      list.selectable = selectable;
    }

    function rovingTabindex(listName) {
      const list = lists[listName];
      const rows = [...listNodes[listName].children];
      if (!rows.some((row) => row.dataset.id === list.focusId)) list.focusId = rows[0]?.dataset.id ?? null;
      for (const row of rows) {
        const target = rowFocusTarget(row);
        if (target) target.tabIndex = row.dataset.id === list.focusId ? 0 : -1;
      }
    }

    function render() {
      const { added, removed } = pendingMembership(original, next);
      const dirty = added.length + removed.length > 0;

      // Members: current members plus staged additions, in name order.
      const listed = sortPeople([...new Set([...original, ...next])].map((id) => people.get(id)).filter(Boolean), data.locale);
      filterField.hidden = original.size <= MEMBER_FILTER_THRESHOLD && next.size <= MEMBER_FILTER_THRESHOLD;
      if (filterField.hidden && state.filter) { state.filter = ""; filterInput.value = ""; }
      const shownMembers = listed.filter((person) => matchesPerson(person, state.filter));
      lists.roster.shown = shownMembers.map((person) => person.id);
      roster.replaceChildren(...shownMembers.map(rosterRow));
      rosterCount.textContent = countText(next.size);
      rosterEmpty.hidden = shownMembers.length > 0;
      rosterEmpty.textContent = listed.length ? text("team.noMatches", { query: state.filter.trim() }) : text("team.emptyMembers");
      rosterHelp.hidden = shownMembers.length === 0;
      syncBulk("roster", rosterBulk, "team.removeSelected");
      rovingTabindex("roster");

      // Candidates: everyone active who is not in the staged set.
      const outside = sortPeople([...people.values()].filter((person) => !next.has(person.id)), data.locale);
      const matches = outside.filter((person) => matchesPerson(person, state.query));
      const shown = matches.slice(0, RESULT_LIMIT);
      lists.candidates.shown = shown.map((person) => person.id);
      candidates.replaceChildren(...shown.map(candidateRow));
      candidates.hidden = shown.length === 0;
      candidatesEmpty.hidden = shown.length > 0;
      candidatesEmpty.textContent = !people.size ? text("access.noUsers")
        : !outside.length ? text("team.allMembers") : text("team.noMatches", { query: state.query.trim() });
      candidatesMore.hidden = matches.length <= RESULT_LIMIT;
      candidatesMore.textContent = text("team.moreResults", { shown: RESULT_LIMIT, total: matches.length });
      syncBulk("candidates", addBulk, "team.addSelected");
      rovingTabindex("candidates");

      // Pending summary and the card heading.
      const parts = [];
      if (added.length) parts.push(text("team.pendingAdded", { count: added.length }));
      if (removed.length) parts.push(text("team.pendingRemoved", { count: removed.length }));
      pendingText.textContent = parts.join(" · ");
      const chip = (id, kind) => {
        const label = text(kind === "added" ? "team.undoAdd" : "team.undoRemove", { name: nameOf(id) });
        return element(document, "button", { type: "button", className: `team-chip is-${kind}`, "aria-label": label, title: label, dataset: { action: kind === "added" ? "unadd" : "keep", id } },
          element(document, "span", { "aria-hidden": "true", text: kind === "added" ? "+" : "−" }),
          kind === "added" ? chipName(id) : element(document, "s", { text: chipName(id) }));
      };
      pendingChips.replaceChildren(
        ...sortPeople(added.map((id) => people.get(id)), data.locale).map((person) => chip(person.id, "added")),
        ...sortPeople(removed.map((id) => people.get(id)), data.locale).map((person) => chip(person.id, "removed")));
      const wasHidden = pending.hidden;
      pending.hidden = !dirty;
      if (wasHidden && dirty && !reduceMotion) pending.classList.add("is-entering");
      if (!dirty) pending.classList.remove("is-entering");
      card.classList.toggle("is-dirty", dirty);
      if (summaryCount) summaryCount.textContent = countText(next.size);
      if (summaryUnsaved) summaryUnsaved.hidden = !dirty;

      if (focusAfter) {
        const target = focusAfter();
        focusAfter = null;
        target?.focus();
      }
    }

    // After a re-render, focus the same row in a list, or the row now at its
    // old position, or the given fallback when the list is empty.
    function focusRowLater(listName, id, index, fallbackTarget = searchInput) {
      focusAfter = () => {
        const rows = [...listNodes[listName].children];
        const row = rows.find((item) => item.dataset.id === id) || rows[Math.min(index, rows.length - 1)];
        if (row) { lists[listName].focusId = row.dataset.id; rovingTabindex(listName); }
        return rowFocusTarget(row) || fallbackTarget;
      };
    }

    function stage(ids, operation) {
      next = applyBulk(next, ids, operation);
      for (const id of ids) { lists.roster.selected.delete(id); lists.candidates.selected.delete(id); }
    }

    function act(action, id, origin) {
      const listName = origin === "candidates" ? "candidates" : "roster";
      const index = lists[listName].shown.indexOf(id);
      if (action === "add") { stage([id], "add"); announce(text(original.has(id) ? "team.announceKept" : "team.announceAdded", { name: nameOf(id) })); }
      if (action === "remove") { stage([id], "remove"); announce(text("team.announceRemoved", { name: nameOf(id) })); }
      if (action === "unadd") { stage([id], "remove"); announce(text("team.announceUndone", { name: nameOf(id) })); }
      if (action === "keep") { stage([id], "add"); announce(text("team.announceKept", { name: nameOf(id) })); }
      if (origin === "chip") focusAfter = () => pendingChips.querySelector("button") || searchInput;
      else if (origin !== "search") focusRowLater(listName, id, Math.max(0, index));
      render();
    }

    function bulkAct(listName) {
      const list = lists[listName];
      const chosen = visibleSelection(list.selected, list.selectable || []);
      if (!chosen.length) return;
      const operation = listName === "candidates" ? "add" : "remove";
      stage(chosen, operation);
      list.anchor = null;
      announce(text(operation === "add" ? "team.announceBulkAdded" : "team.announceBulkRemoved", { count: chosen.length }));
      focusAfter = () => operation === "add" ? searchInput : (rowFocusTarget(roster.firstElementChild) || searchInput);
      render();
    }

    function onCheckboxClick(listName, box, event) {
      const list = lists[listName];
      const id = box.dataset.id;
      list.selected = event.shiftKey && list.anchor
        ? rangeToggle(list.selectable || list.shown, list.selected, list.anchor, id, box.checked)
        : applyBulk(list.selected, [id], box.checked ? "add" : "remove");
      list.anchor = id;
      list.focusId = id;
      focusRowLater(listName, id, 0);
      render();
    }

    // Arrow keys move between rows; Space toggles the focused row's checkbox
    // (native); Enter runs the row's action. Typing jumps back to the search.
    function onListKeydown(listName, event) {
      if (isComposing(event)) return;
      const rows = [...listNodes[listName].children];
      const row = event.target.closest("li");
      const index = rows.indexOf(row);
      if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Home" || event.key === "End") {
        event.preventDefault();
        if (listName === "candidates" && event.key === "ArrowUp" && index === 0) { searchInput.focus(); return; }
        const target = event.key === "Home" ? 0 : event.key === "End" ? rows.length - 1 : moveActiveIndex(index, event.key === "ArrowDown" ? 1 : -1, rows.length);
        lists[listName].focusId = rows[target]?.dataset.id ?? null;
        rovingTabindex(listName);
        rowFocusTarget(rows[target])?.focus();
      } else if (event.key === "Enter") {
        event.preventDefault();
        const action = row?.querySelector(".team-row-action");
        if (action) act(action.dataset.action, action.dataset.id, listName);
      } else if (listName === "candidates" && event.key.length === 1 && event.key !== " " && !event.ctrlKey && !event.metaKey && !event.altKey) {
        searchInput.focus();
      }
    }

    for (const [listName, node] of Object.entries(listNodes)) {
      node.addEventListener("click", (event) => {
        const box = event.target.closest("input[type=checkbox]");
        if (box) { onCheckboxClick(listName, box, event); return; }
        const button = event.target.closest("button[data-action]");
        if (button) { act(button.dataset.action, button.dataset.id, listName); return; }
        // A click on the row body toggles its checkbox, like a list in Finder.
        const row = event.target.closest("li");
        const rowBox = row?.querySelector("input[type=checkbox]");
        if (rowBox) { rowBox.checked = !rowBox.checked; onCheckboxClick(listName, rowBox, event); }
      });
      node.addEventListener("keydown", (event) => onListKeydown(listName, event));
      node.addEventListener("focusin", (event) => {
        const row = event.target.closest("li");
        if (row) { lists[listName].focusId = row.dataset.id; rovingTabindex(listName); }
      });
    }
    for (const [listName, bulk] of [["roster", rosterBulk], ["candidates", addBulk]]) {
      bulk.all.addEventListener("change", () => {
        lists[listName].selected = toggleAllShown(lists[listName].selected, lists[listName].selectable || []);
        lists[listName].anchor = null;
        focusAfter = () => bulk.all;
        render();
      });
      bulk.button.addEventListener("click", () => bulkAct(listName));
    }
    pendingChips.addEventListener("click", (event) => {
      const button = event.target.closest("button[data-action]");
      if (button) act(button.dataset.action, button.dataset.id, "chip");
    });
    searchInput.addEventListener("input", () => { state.query = searchInput.value; render(); });
    searchInput.addEventListener("keydown", (event) => {
      if (isComposing(event)) return;
      if (event.key === "ArrowDown") {
        event.preventDefault();
        const first = candidates.firstElementChild;
        if (first) { lists.candidates.focusId = first.dataset.id; rovingTabindex("candidates"); rowFocusTarget(first)?.focus(); }
      } else if (event.key === "Enter") {
        // Enter adds the first match; it never submits the form from the search field.
        event.preventDefault();
        const first = lists.candidates.shown[0];
        if (first && state.query.trim()) { act("add", first, "search"); searchInput.focus(); }
      } else if (event.key === "Escape" && searchInput.value) {
        event.preventDefault();
        searchInput.value = "";
        state.query = "";
        render();
      }
    });
    filterInput.addEventListener("input", () => { state.filter = filterInput.value; render(); });
    filterInput.addEventListener("keydown", (event) => {
      if (isComposing(event)) return;
      if (event.key === "Enter") event.preventDefault();
      if (event.key === "ArrowDown") { event.preventDefault(); rowFocusTarget(roster.firstElementChild)?.focus(); }
      if (event.key === "Escape" && filterInput.value) { event.preventDefault(); filterInput.value = ""; state.filter = ""; render(); }
    });
    discard.addEventListener("click", () => {
      next = new Set(original);
      lists.roster.selected.clear();
      lists.candidates.selected.clear();
      announce(text("team.announceDiscarded"));
      focusAfter = () => searchInput;
      render();
    });
    pending.addEventListener("animationend", () => pending.classList.remove("is-entering"));

    form.addEventListener("submit", (event) => {
      if (state.submitting) { event.preventDefault(); return; }
      // The fallback checkboxes are the submitted fields: mirror the staged set.
      for (const box of fallback.querySelectorAll('input[type="checkbox"][name="userIds"]')) box.checked = next.has(box.value);
      const { added, removed } = pendingMembership(original, next);
      writeJson(sessionStore, FLASH_KEY, { teamId, expected: [...next], added: added.length, removed: removed.length });
      openState[teamId] = true;
      writeJson(localStore, OPEN_STATE_KEY, openState);
      state.submitting = true;
      save.disabled = true;
      save.setAttribute("aria-busy", "true");
    });
    // Coming back through the history cache must allow another save.
    win?.addEventListener?.("pageshow", () => { state.submitting = false; save.disabled = false; save.removeAttribute("aria-busy"); });

    // Confirm the last save once the page reloads with the new membership.
    if (flash?.teamId === teamId && sameMembers(flash.expected || [], original)) {
      card.open = true;
      const parts = [];
      if (flash.added) parts.push(text("team.pendingAdded", { count: flash.added }));
      if (flash.removed) parts.push(text("team.pendingRemoved", { count: flash.removed }));
      form.prepend(element(document, "p", { className: "team-saved", role: "status" },
        text("team.saved", { team: teamName }), parts.length ? ` ${parts.join(" · ")}` : ""));
    }

    render();
    return { isDirty: () => !sameMembers(next, original), get submitting() { return state.submitting; }, card };
  }

  return { editors };
}

if (typeof document !== "undefined") enhanceTeamMembers(document);
