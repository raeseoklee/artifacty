import {
  applyMembershipChanges, categoryArtifactIds, categoryForest, categoryPathLabel, currentPlatform,
  dragModifierLabel, dropOperation, membershipChanges, normalizeDragDefault, summarizeMembershipResults
} from "./categories.js";

// Organizer drags use their own type so the sidebar's "add" drop targets
// ignore them and this page's state stays the single source of truth.
export const ORGANIZER_DRAG_TYPE = "application/x-artifacty-organizer";
export const ORGANIZER_PAGE_SIZE = 50;
const SELECTION_LIMIT = 100;
const LIST = "list";
const CHIP_LIMIT = 3;

// Decides what a drop does. Returns null when the target cannot accept it.
// "add" comes from the artifact list, "remove" from a drop back on the list.
export function organizerDropOperation({ source, target, sourceWritable = true, targetWritable = true, defaultOperation, altKey, ctrlKey, platform }) {
  if (!source || !target) return null;
  if (target === LIST) return source !== LIST && sourceWritable ? "remove" : null;
  if (!targetWritable) return null;
  if (source === LIST) return "add";
  if (source === target) return null;
  if (!sourceWritable) return "copy";
  return dropOperation({ defaultOperation, altKey, ctrlKey, platform });
}

// Extends a selection to the rows between the anchor and the clicked row.
// Returns null when the result would pass the per-action limit.
export function rangeSelection(order, selected, anchorId, targetId, limit = SELECTION_LIMIT) {
  const from = order.indexOf(anchorId);
  const to = order.indexOf(targetId);
  if (from < 0 || to < 0) return null;
  const next = new Set(selected);
  for (const id of order.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(id);
  return next.size > limit ? null : next;
}

export function organizerQuery({ query = "", uncategorized = false, categoryId = "", offset = 0, limit = ORGANIZER_PAGE_SIZE } = {}) {
  const params = new URLSearchParams();
  if (categoryId) params.set("categoryId", categoryId);
  else {
    if (query.trim()) params.set("query", query.trim());
    if (uncategorized) params.set("uncategorized", "true");
  }
  params.set("offset", String(Math.max(0, offset)));
  params.set("limit", String(limit));
  return `/api/category-artifacts?${params}`;
}

function element(document, tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "className") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key === "dataset") Object.assign(node.dataset, value);
    else if (key in node && typeof value !== "string") node[key] = value;
    else node.setAttribute(key, value === true ? "" : value);
  }
  node.append(...children.filter(child => child !== null && child !== undefined && child !== false));
  return node;
}

export function enhanceCategoryOrganizer(document, { fetcher = globalThis.fetch, platform = currentPlatform() } = {}) {
  const root = document.querySelector("[data-category-organizer]");
  if (!root || !fetcher) return null;
  const messages = JSON.parse(document.getElementById("category-organizer-messages")?.textContent || "{}");
  const text = (key, params = {}) => String(messages[key] ?? key).replace(/\{(\w+)\}/g, (match, name) => params[name] ?? match);
  const countText = count => text(count === 1 ? "category.countOne" : "category.count", { count });
  const $ = selector => root.querySelector(selector);
  const ui = {
    selection: $("[data-organizer-selection]"), destination: $("[data-organizer-destination]"),
    add: $("[data-organizer-add]"), move: $("[data-organizer-move]"), remove: $("[data-organizer-remove]"), clear: $("[data-organizer-clear]"),
    status: $("[data-organizer-status]"), undo: $("[data-organizer-undo]"), dragHelp: $("[data-organizer-drag-help]"),
    source: $("[data-organizer-source]"), search: $("[data-organizer-search]"), selectAll: $("[data-organizer-select-all]"),
    total: $("[data-organizer-total]"), tree: $("[data-organizer-tree]"), removeZone: $("[data-organizer-remove-zone]"),
    hint: $("[data-organizer-drag-hint]"), ghost: $("[data-organizer-drag-ghost]")
  };
  const modifierKey = dragModifierLabel(platform);
  const artifactHref = id => root.dataset.artifactHref.replace("__ARTIFACT_ID__", encodeURIComponent(id));

  const artifacts = new Map();
  let categories = [];
  let byId = new Map();
  let dragDefault = "move";
  let busy = false;
  let undoChanges = null;
  let drag = null;
  let requestSeq = 0;
  const selection = { source: null, ids: new Set(), anchor: null };
  const nodes = new Map(); // categoryId -> { head, toggle, count, panel }
  // Each list keeps artifact IDs in display order. "list" is the left pane;
  // other keys are category IDs whose panels were opened.
  const lists = new Map();
  const leftList = {
    key: LIST, ids: [], offset: 0, total: 0, hasMore: false, loaded: false, request: 0,
    el: ui.source.querySelector("[data-organizer-list]"), empty: ui.source.querySelector("[data-organizer-empty]"), more: ui.source.querySelector("[data-organizer-more]")
  };
  lists.set(LIST, leftList);
  const filters = () => ({ query: ui.search.elements.query.value, uncategorized: ui.search.elements.uncategorized.checked });

  const setStatus = (message, alert = false) => { ui.status.textContent = message; ui.status.setAttribute("role", alert ? "alert" : "status"); };
  const writable = id => byId.get(id)?.canWrite !== false;
  const categoryLabel = category => category ? categoryPathLabel(category, categories) : "";
  const nameOf = id => categoryLabel(byId.get(id));

  // ---- Rendering -------------------------------------------------------
  function chips(artifact) {
    const known = (artifact.categoryIds || []).map(id => byId.get(id)).filter(Boolean);
    const wrap = element(document, "span", { className: "organizer-chips" });
    for (const category of known.slice(0, CHIP_LIMIT)) {
      wrap.append(element(document, "span", { className: `organizer-chip${category.scope === "team" ? " is-team" : ""}`, title: category.scope === "team" ? `${category.teamName} / ${categoryLabel(category)}` : categoryLabel(category), text: categoryLabel(category) }));
    }
    if (known.length > CHIP_LIMIT) {
      const rest = known.slice(CHIP_LIMIT).map(categoryLabel).join(", ");
      wrap.append(element(document, "span", { className: "organizer-chip is-more", title: rest, text: text("organizer.moreCategories", { count: known.length - CHIP_LIMIT }) }));
    }
    return wrap;
  }

  function rowFor(list, id) {
    const artifact = artifacts.get(id);
    const checked = selection.source === list.key && selection.ids.has(id);
    const checkbox = element(document, "input", { type: "checkbox", className: "form-check-input organizer-check", "aria-label": text("organizer.selectArtifact", { title: artifact.title }) });
    checkbox.checked = checked;
    const meta = [artifact.artifactType, artifact.format].filter(Boolean).join(" · ");
    const row = element(document, "li", { className: `organizer-row${checked ? " is-selected" : ""}`, draggable: "true", dataset: { artifactId: id, source: list.key } },
      checkbox,
      element(document, "span", { className: "organizer-row-main" },
        element(document, "span", { className: "organizer-row-title", text: artifact.title || id }),
        meta ? element(document, "span", { className: "organizer-row-meta", text: meta }) : null,
        chips(artifact)),
      element(document, "a", { className: "organizer-row-open", href: artifactHref(id), draggable: "false", target: "_blank", rel: "noopener", "aria-label": text("organizer.open", { title: artifact.title }), title: text("organizer.open", { title: artifact.title }), text: "↗" }));
    return row;
  }

  function renderList(list) {
    list.el.replaceChildren(...list.ids.filter(id => artifacts.has(id)).map(id => rowFor(list, id)));
    list.empty.hidden = list.ids.length > 0 || !list.loaded;
    if (!list.ids.length && list.loaded) {
      const { query, uncategorized } = filters();
      list.empty.textContent = list.key !== LIST ? text("organizer.emptyCategory") : query.trim() ? text("organizer.emptySearch") : uncategorized ? text("organizer.emptyUncategorized") : text("organizer.emptyAll");
    }
    list.more.hidden = !list.hasMore;
    if (list.key === LIST) {
      ui.total.textContent = list.loaded ? (list.ids.length < list.total ? text("organizer.showing", { shown: list.ids.length, total: list.total }) : list.total === 1 ? text("organizer.totalOne") : text("organizer.total", { count: list.total })) : "";
    }
  }

  function renderCounts() {
    for (const [id, node] of nodes) {
      const category = byId.get(id);
      node.count.textContent = String(category.artifactCount ?? 0);
      node.toggle.setAttribute("aria-label", text("organizer.nodeLabel", { name: category.name, count: countText(category.artifactCount ?? 0) }));
    }
  }

  function renderTree() {
    nodes.clear();
    const forest = categoryForest(categories);
    ui.tree.replaceChildren();
    ui.tree.removeAttribute("aria-busy");
    if (!categories.length) {
      ui.tree.append(element(document, "p", { className: "organizer-empty", text: text("organizer.noCategories") }));
      return;
    }
    const branch = (nodesList) => element(document, "ul", { className: "organizer-tree" }, ...nodesList.map(renderNode));
    if (forest.personal.length) ui.tree.append(element(document, "section", { className: "organizer-group" }, element(document, "h3", { text: text("category.personal") }), branch(forest.personal)));
    if (forest.teams.length) {
      ui.tree.append(element(document, "section", { className: "organizer-group" }, element(document, "h3", { text: text("category.teams") }),
        ...forest.teams.map(team => element(document, "section", { className: "organizer-team" }, element(document, "h4", { text: team.teamName || "" }), branch(team.nodes)))));
    }
    renderCounts();
  }

  function renderNode({ category, children }) {
    const panelId = `organizer-panel-${nodes.size + 1}`;
    const count = element(document, "span", { className: "organizer-count", "aria-hidden": "true" });
    const toggle = element(document, "button", { type: "button", className: "organizer-node-toggle", "aria-expanded": "false", "aria-controls": panelId },
      element(document, "span", { className: "organizer-chevron", "aria-hidden": "true" }),
      element(document, "span", { className: "organizer-node-name", text: category.name }),
      category.canWrite === false ? element(document, "span", { className: "organizer-readonly", text: text("organizer.readOnly") }) : null,
      count);
    const head = element(document, "div", { className: "organizer-node-head", dataset: { dropCategory: category.id, ...(category.canWrite === false ? { readonly: "true" } : {}) } }, toggle);
    const list = { key: category.id, ids: [], offset: 0, total: 0, hasMore: false, loaded: false, request: 0 };
    list.el = element(document, "ul", { className: "organizer-list organizer-list-nested", "aria-label": category.name });
    list.empty = element(document, "p", { className: "organizer-empty", hidden: true });
    list.more = element(document, "button", { type: "button", className: "btn btn-outline-secondary organizer-more", hidden: true, text: text("organizer.loadMore") });
    list.more.addEventListener("click", () => load(list));
    const selectAll = element(document, "button", { type: "button", className: "btn btn-ghost organizer-select-all", text: text("organizer.selectAllShown") });
    selectAll.addEventListener("click", () => selectAllShown(list));
    const panel = element(document, "div", { className: "organizer-node-panel", id: panelId, hidden: true }, element(document, "div", { className: "organizer-panel-tools" }, selectAll), list.el, list.empty, list.more);
    lists.set(category.id, list);
    toggle.addEventListener("click", () => {
      const open = toggle.getAttribute("aria-expanded") !== "true";
      toggle.setAttribute("aria-expanded", String(open));
      panel.hidden = !open;
      if (open && !list.loaded) load(list, { reset: true });
    });
    nodes.set(category.id, { head, toggle, count, panel });
    return element(document, "li", { className: "organizer-node" }, head, panel, children.length ? element(document, "ul", { className: "organizer-tree" }, ...children.map(renderNode)) : null);
  }

  function renderDestinations() {
    const select = ui.destination;
    const previous = select.value;
    const placeholder = element(document, "option", { value: "", text: text("organizer.chooseDestination") });
    const option = category => element(document, "option", { value: category.id, text: categoryLabel(category) });
    const forest = categoryForest(categories.filter(category => category.canWrite !== false));
    const flatten = list => list.flatMap(({ category, children }) => [category, ...flatten(children)]);
    const groups = [];
    if (forest.personal.length) groups.push(element(document, "optgroup", { label: text("category.personal") }, ...flatten(forest.personal).map(option)));
    for (const team of forest.teams) groups.push(element(document, "optgroup", { label: team.teamName || text("category.teams") }, ...flatten(team.nodes).map(option)));
    select.replaceChildren(placeholder, ...groups);
    select.value = [...select.options].some(item => item.value === previous) ? previous : "";
  }

  function renderSelection() {
    const count = selection.ids.size;
    const fromCategory = count && selection.source !== LIST ? byId.get(selection.source) : null;
    ui.selection.textContent = !count ? text("organizer.selectionNone") : fromCategory ? text("organizer.selectionCategory", { count, name: categoryLabel(fromCategory) }) : text("organizer.selectionList", { count });
    ui.selection.classList.toggle("has-selection", count > 0);
    const hasDestinations = ui.destination.options.length > 1;
    ui.destination.disabled = busy || !hasDestinations;
    ui.add.disabled = busy || !count || !ui.destination.value;
    const canChangeSource = Boolean(fromCategory) && fromCategory.canWrite !== false;
    ui.move.hidden = !canChangeSource;
    ui.move.disabled = busy || !count || !ui.destination.value || ui.destination.value === selection.source;
    ui.remove.hidden = !canChangeSource;
    ui.remove.disabled = busy || !count;
    if (canChangeSource) ui.remove.textContent = text("organizer.removeFrom", { name: categoryLabel(fromCategory) });
    ui.clear.disabled = !count;
    for (const list of lists.values()) {
      for (const row of list.el.children) {
        const on = selection.source === list.key && selection.ids.has(row.dataset.artifactId);
        row.classList.toggle("is-selected", on);
        const box = row.querySelector("input");
        if (box) box.checked = on;
      }
    }
  }

  function renderDragHelp() {
    ui.dragHelp.textContent = text(dragDefault === "copy" ? "organizer.dragHelpCopy" : "organizer.dragHelpMove", { key: modifierKey });
  }

  // ---- Selection -------------------------------------------------------
  function select(list, id, { checked, shiftKey = false }) {
    if (selection.source !== list.key) { selection.source = list.key; selection.ids = new Set(); selection.anchor = null; }
    if (shiftKey && selection.anchor && list.ids.includes(selection.anchor)) {
      const next = rangeSelection(list.ids, selection.ids, selection.anchor, id);
      if (!next) { setStatus(text("category.selectionLimit"), true); renderSelection(); return; }
      selection.ids = next;
    } else if (checked) {
      if (selection.ids.size >= SELECTION_LIMIT) { setStatus(text("category.selectionLimit"), true); renderSelection(); return; }
      selection.ids.add(id);
      selection.anchor = id;
    } else {
      selection.ids.delete(id);
      selection.anchor = id;
    }
    if (!selection.ids.size) selection.source = null;
    renderSelection();
  }

  function selectAllShown(list) {
    if (!list.ids.length) return;
    if (selection.source !== list.key) { selection.source = list.key; selection.ids = new Set(); }
    for (const id of list.ids) { if (selection.ids.size >= SELECTION_LIMIT) break; selection.ids.add(id); }
    if (list.ids.some(id => !selection.ids.has(id))) setStatus(text("category.selectionLimit"), true);
    renderSelection();
  }

  function clearSelection() { selection.source = null; selection.ids = new Set(); selection.anchor = null; renderSelection(); }

  // Keep the selection to artifacts still shown in their source list.
  function pruneSelection() {
    if (!selection.source) return;
    const list = lists.get(selection.source);
    for (const id of [...selection.ids]) if (!list?.ids.includes(id)) selection.ids.delete(id);
    if (!selection.ids.size) selection.source = null;
  }

  // ---- Loading ---------------------------------------------------------
  async function load(list, { reset = false } = {}) {
    if (list.loading && !reset) return;
    const request = ++requestSeq;
    list.request = request;
    list.loading = true;
    list.more.disabled = true;
    list.el.setAttribute("aria-busy", "true");
    const offset = reset ? 0 : list.offset;
    try {
      const url = list.key === LIST ? organizerQuery({ ...filters(), offset }) : organizerQuery({ categoryId: list.key, offset });
      const response = await fetcher(url, { credentials: "same-origin", headers: { Accept: "application/json" } });
      if (!response.ok) throw new Error(response.statusText);
      const body = await response.json();
      if (list.request !== request) return;
      const page = Array.isArray(body.artifacts) ? body.artifacts : [];
      for (const artifact of page) artifacts.set(artifact.id, { ...artifact, categoryIds: Array.isArray(artifact.categoryIds) ? [...artifact.categoryIds] : [] });
      if (reset) { list.ids = []; if (selection.source === list.key) clearSelection(); }
      for (const artifact of page) if (!list.ids.includes(artifact.id)) list.ids.push(artifact.id);
      list.offset = offset + page.length;
      list.total = Number.isFinite(body.total) ? body.total : list.ids.length;
      list.hasMore = Boolean(body.hasMore);
      list.loaded = true;
      list.more.textContent = text("organizer.loadMore");
      renderList(list);
      renderSelection();
    } catch {
      if (list.request !== request) return;
      list.loaded = true;
      list.empty.hidden = false;
      list.empty.textContent = text("organizer.loadError");
      list.more.hidden = false;
      list.more.textContent = text("organizer.retry");
    } finally {
      if (list.request === request) { list.loading = false; list.more.disabled = false; list.el.removeAttribute("aria-busy"); }
    }
  }

  // ---- Applying changes ------------------------------------------------
  // Updates counts, chips and lists in place from the server's results.
  function applyResults(results) {
    const touched = new Set();
    const { query, uncategorized } = filters();
    for (const result of results) {
      if (!result.changed) continue;
      const { categoryId, artifactId, present } = result;
      touched.add(artifactId);
      const artifact = artifacts.get(artifactId);
      if (artifact) {
        const ids = new Set(artifact.categoryIds);
        if (present) ids.add(categoryId); else ids.delete(categoryId);
        artifact.categoryIds = [...ids];
      }
      const category = byId.get(categoryId);
      if (category && !artifact?.archived) category.artifactCount = Math.max(0, (category.artifactCount ?? 0) + (present ? 1 : -1));
      const panel = lists.get(categoryId);
      if (panel?.loaded) {
        const index = panel.ids.indexOf(artifactId);
        if (present && index < 0 && artifact) { panel.ids.unshift(artifactId); panel.total += 1; panel.offset += 1; }
        if (!present && index >= 0) { panel.ids.splice(index, 1); panel.total = Math.max(0, panel.total - 1); panel.offset = Math.max(0, panel.offset - 1); }
      }
    }
    // With "Uncategorized only" on, the list shows the remaining backlog.
    if (uncategorized && leftList.loaded) {
      for (const id of touched) {
        const artifact = artifacts.get(id);
        if (!artifact) continue;
        const index = leftList.ids.indexOf(id);
        if (artifact.categoryIds.length && index >= 0) { leftList.ids.splice(index, 1); leftList.total = Math.max(0, leftList.total - 1); leftList.offset = Math.max(0, leftList.offset - 1); }
        else if (!artifact.categoryIds.length && index < 0 && !query.trim()) { leftList.ids.unshift(id); leftList.total += 1; leftList.offset += 1; }
      }
    }
    for (const list of lists.values()) if (list.loaded && (list.ids.some(id => touched.has(id)) || list.el.children.length !== list.ids.length)) renderList(list);
    renderCounts();
    pruneSelection();
    renderSelection();
  }

  function setBusy(value) {
    busy = value;
    if (value) root.setAttribute("aria-busy", "true"); else root.removeAttribute("aria-busy");
    renderSelection();
  }

  function resultMessage(operation, summary, sourceId, targetId) {
    const name = nameOf(targetId);
    if (operation === "remove") {
      return summary.removed.length ? text("category.removed", { count: summary.removed.length, name: nameOf(sourceId) }) : text("category.notIncluded", { name: nameOf(sourceId) });
    }
    const count = operation === "move" ? summary.moved.length : summary.added.length;
    if (!count) return text("category.alreadyIncluded", { name });
    const key = operation === "move" ? "organizer.moved" : operation === "copy" ? "organizer.copied" : "category.added";
    const already = summary.unchanged.length ? ` ${text("organizer.alreadyCount", { count: summary.unchanged.length, name })}` : "";
    return `${text(key, { count, name })}${already}`;
  }

  async function perform(operation, sourceId, targetId, rawIds) {
    if (busy) return;
    const ids = categoryArtifactIds(rawIds);
    if (sourceId === LIST) sourceId = null;
    const changes = membershipChanges({ operation, sourceCategoryId: sourceId, targetCategoryId: targetId, artifactIds: ids });
    if (!changes.length) { if (operation === "move") setStatus(text("organizer.sameCategory"), true); return; }
    setBusy(true);
    ui.undo.hidden = true;
    undoChanges = null;
    setStatus(text("category.saving"));
    try {
      const outcome = await applyMembershipChanges(fetcher, changes);
      applyResults(outcome.results);
      const summary = summarizeMembershipResults(outcome.results, { sourceCategoryId: sourceId, targetCategoryId: targetId });
      const message = resultMessage(operation, summary, sourceId, targetId);
      if (outcome.error) setStatus(outcome.results.length ? `${message} ${text("organizer.partialError", { error: outcome.error.message })}` : text("organizer.error", { error: outcome.error.message }), true);
      else setStatus(message);
      if (outcome.undo.length) { undoChanges = outcome.undo; ui.undo.hidden = false; }
    } finally { setBusy(false); }
  }

  async function undo() {
    if (busy || !undoChanges) return;
    setBusy(true);
    ui.undo.disabled = true;
    try {
      const outcome = await applyMembershipChanges(fetcher, undoChanges);
      applyResults(outcome.results);
      const done = new Set(outcome.results.map(result => `${result.categoryId}\u0000${result.artifactId}`));
      const remaining = undoChanges.filter(change => !done.has(`${change.categoryId}\u0000${change.artifactId}`));
      undoChanges = remaining.length ? remaining : null;
      setStatus(outcome.error ? text("organizer.undoError") : text("organizer.undone"), Boolean(outcome.error));
      ui.undo.hidden = !undoChanges;
    } finally { ui.undo.disabled = false; setBusy(false); }
  }

  // ---- Drag and drop ---------------------------------------------------
  const isOrganizerDrag = event => Boolean(drag) && [...(event.dataTransfer?.types || [])].includes(ORGANIZER_DRAG_TYPE);
  function dropTarget(event) {
    const node = event.target.closest?.("[data-drop-category]");
    if (node) return { key: node.dataset.dropCategory, el: node };
    if (event.target.closest?.("[data-organizer-remove-zone]")) return { key: LIST, el: ui.removeZone };
    if (event.target.closest?.("[data-organizer-source]")) return { key: LIST, el: ui.source };
    return null;
  }
  const operationFor = (event, target) => organizerDropOperation({
    source: drag.source, target: target.key,
    sourceWritable: drag.source === LIST || writable(drag.source), targetWritable: target.key === LIST || writable(target.key),
    defaultOperation: dragDefault, altKey: event.altKey, ctrlKey: event.ctrlKey, platform
  });
  let highlighted = null;
  function highlight(el) {
    if (highlighted === el) return;
    highlighted?.classList.remove("is-drop-target");
    highlighted = el;
    el?.classList.add("is-drop-target");
  }
  function hintText(operation, target) {
    const name = nameOf(target.key);
    if (operation === "add") return text("organizer.hintAdd", { name });
    if (operation === "remove") return text("organizer.removeFrom", { name: nameOf(drag.source) });
    if (operation === "move") return text("organizer.hintMove", { name, key: modifierKey });
    return writable(drag.source) ? text("organizer.hintCopy", { name, key: modifierKey }) : text("organizer.hintCopyOnly", { name });
  }
  function showHint(event, message) {
    ui.hint.textContent = message;
    ui.hint.hidden = false;
    ui.hint.style.transform = `translate(${Math.round(event.clientX + 16)}px, ${Math.round(event.clientY + 18)}px)`;
  }
  function endDrag() {
    drag = null;
    highlight(null);
    ui.hint.hidden = true;
    ui.removeZone.hidden = true;
    root.classList.remove("is-dragging", "is-dragging-category");
    for (const row of root.querySelectorAll(".is-dragging-row")) row.classList.remove("is-dragging-row");
  }

  root.addEventListener("dragstart", event => {
    const row = event.target.closest?.(".organizer-row");
    if (!row || !event.dataTransfer || busy) { if (row) event.preventDefault(); return; }
    const list = lists.get(row.dataset.source);
    const id = row.dataset.artifactId;
    const ids = selection.source === list.key && selection.ids.has(id) ? list.ids.filter(item => selection.ids.has(item)) : [id];
    drag = { source: list.key, ids: categoryArtifactIds(ids) };
    event.dataTransfer.setData(ORGANIZER_DRAG_TYPE, JSON.stringify(drag));
    event.dataTransfer.effectAllowed = list.key === LIST ? "copy" : "copyMove";
    ui.ghost.textContent = drag.ids.length === 1 ? (artifacts.get(id)?.title || text("organizer.dragCountOne")) : text("organizer.dragCount", { count: drag.ids.length });
    try { event.dataTransfer.setDragImage(ui.ghost, 14, 14); } catch { /* Older engines keep the default image. */ }
    root.classList.add("is-dragging");
    for (const item of list.el.children) if (drag.ids.includes(item.dataset.artifactId)) item.classList.add("is-dragging-row");
    if (list.key !== LIST && writable(list.key)) {
      root.classList.add("is-dragging-category");
      ui.removeZone.textContent = text("organizer.removeZone", { name: nameOf(list.key) });
      ui.removeZone.hidden = false;
    }
  });
  root.addEventListener("dragend", endDrag);
  // A drop outside the page still ends the drag here.
  root.addEventListener("dragover", event => {
    if (!isOrganizerDrag(event)) return;
    const target = dropTarget(event);
    const operation = target ? operationFor(event, target) : null;
    if (!operation) { highlight(null); ui.hint.hidden = true; event.dataTransfer.dropEffect = "none"; return; }
    event.preventDefault();
    event.dataTransfer.dropEffect = operation === "move" || operation === "remove" ? "move" : "copy";
    highlight(target.el);
    showHint(event, hintText(operation, target));
  });
  root.addEventListener("dragleave", event => {
    if (!drag) return;
    if (!event.relatedTarget || !root.contains(event.relatedTarget)) { highlight(null); ui.hint.hidden = true; }
  });
  root.addEventListener("drop", event => {
    if (!isOrganizerDrag(event)) return;
    const target = dropTarget(event);
    const operation = target ? operationFor(event, target) : null;
    const current = drag;
    endDrag();
    if (!operation) return;
    event.preventDefault();
    if (operation === "remove") perform("remove", current.source, null, current.ids);
    else perform(operation, current.source, target.key, current.ids);
  });

  // ---- Controls --------------------------------------------------------
  root.addEventListener("click", event => {
    const row = event.target.closest?.(".organizer-row");
    if (!row || event.target.closest("a")) return;
    const list = lists.get(row.dataset.source);
    const box = row.querySelector("input");
    // The checkbox toggles itself; a click elsewhere on the row toggles it too.
    const checked = event.target === box ? box.checked : !box.checked;
    if (event.target !== box && event.shiftKey) event.preventDefault();
    select(list, row.dataset.artifactId, { checked, shiftKey: event.shiftKey });
  });
  leftList.more.addEventListener("click", () => load(leftList));
  ui.selectAll.addEventListener("click", () => selectAllShown(leftList));
  ui.clear.addEventListener("click", clearSelection);
  ui.destination.addEventListener("change", renderSelection);
  ui.add.addEventListener("click", () => perform("add", selection.source, ui.destination.value, [...selection.ids]));
  ui.move.addEventListener("click", () => perform("move", selection.source, ui.destination.value, [...selection.ids]));
  ui.remove.addEventListener("click", () => perform("remove", selection.source, null, [...selection.ids]));
  ui.undo.addEventListener("click", undo);
  let searchTimer = null;
  const refresh = () => { clearTimeout(searchTimer); load(leftList, { reset: true }); };
  ui.search.addEventListener("submit", event => { event.preventDefault(); refresh(); });
  ui.search.elements.query.addEventListener("input", () => { clearTimeout(searchTimer); searchTimer = setTimeout(refresh, 250); });
  ui.search.elements.uncategorized.addEventListener("change", refresh);

  async function loadCategories() {
    try {
      const response = await fetcher("/api/categories", { credentials: "same-origin", headers: { Accept: "application/json" } });
      if (!response.ok) throw new Error(response.statusText);
      const body = await response.json();
      categories = Array.isArray(body.categories) ? body.categories.map(category => ({ ...category })) : [];
      byId = new Map(categories.map(category => [category.id, category]));
      dragDefault = normalizeDragDefault(body.preferences?.categoryDragDefault);
      renderTree();
      renderDestinations();
    } catch {
      ui.tree.removeAttribute("aria-busy");
      ui.tree.replaceChildren(element(document, "p", { className: "organizer-empty", role: "alert", text: text("organizer.categoriesError") }));
    }
    renderDragHelp();
    // Chips need category names, so rows render after categories arrive.
    for (const list of lists.values()) if (list.loaded) renderList(list);
    renderSelection();
  }

  renderDragHelp();
  // The tree pane sticks below the action bar, whose height wraps with width.
  const bar = root.querySelector("[data-organizer-actionbar]");
  if (bar && typeof ResizeObserver === "function") {
    new ResizeObserver(() => root.style.setProperty("--organizer-bar", `${bar.offsetHeight}px`)).observe(bar);
  }
  const ready = Promise.all([loadCategories(), load(leftList, { reset: true })]);
  return { ready, state: { artifacts, lists, selection, get categories() { return categories; }, get dragDefault() { return dragDefault; } } };
}

if (typeof document !== "undefined") enhanceCategoryOrganizer(document);
