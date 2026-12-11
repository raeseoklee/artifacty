export function categoryPathLabel(category, categories) {
  const byId = new Map(categories.map(item => [item.id, item]));
  const names = [category.name];
  const visited = new Set([category.id]);
  let parent = byId.get(category.parentId);
  while (parent && parent.scope === category.scope && (category.scope !== "team" || parent.teamId === category.teamId) && !visited.has(parent.id)) {
    names.unshift(parent.name); visited.add(parent.id); parent = byId.get(parent.parentId);
  }
  return names.join(" / ");
}

export function categoryParentCandidates(categories, category) {
  const byId = new Map(categories.map(item => [item.id, item]));
  return categories.filter(candidate => {
    if (candidate.scope !== category.scope || (candidate.scope === "team" && candidate.teamId !== category.teamId)) return false;
    const visited = new Set();
    let current = candidate;
    while (current && !visited.has(current.id)) {
      if (current.id === category.id) return false;
      visited.add(current.id); current = byId.get(current.parentId);
    }
    return true;
  });
}

const manager = typeof document === "undefined" ? null : document.querySelector("[data-category-manager]");
if (manager) {
  const messages = JSON.parse(document.getElementById("category-messages").textContent);
  const status = manager.querySelector("[data-category-status]");
  const createForm = manager.querySelector("[data-category-create]");
  const categoryData = JSON.parse(document.getElementById("category-data")?.textContent || "[]");
  function refreshCreateParents() {
    const select = createForm.elements.parentId;
    if (!select) return;
    const previous = select.value;
    select.replaceChildren();
    const top = document.createElement("option"); top.value = ""; top.textContent = messages.root; select.append(top);
    const category = { scope: createForm.elements.scope.value, teamId: createForm.elements.teamId?.value };
    for (const item of categoryParentCandidates(categoryData, category)) {
      const option = document.createElement("option"); option.value = item.id; option.textContent = categoryPathLabel(item, categoryData); select.append(option);
    }
    select.value = [...select.options].some(option => option.value === previous) ? previous : "";
  }
  const showStatus = (key, error) => { status.textContent = messages[key] + (error ? `: ${error.message}` : ""); status.setAttribute("role", error ? "alert" : "status"); };
  async function mutate(url, method, body) {
    showStatus("saving");
    const response = await fetch(url, { method, headers: { "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.code === "CATEGORY_HAS_CHILDREN" ? messages.hasChildren : result.error || response.statusText);
    showStatus("saved");
    return result;
  }
  createForm.elements.scope.addEventListener("change", () => {
    createForm.querySelector("[data-category-team-field]").hidden = createForm.elements.scope.value !== "team";
    refreshCreateParents();
  });
  createForm.elements.teamId?.addEventListener("change", refreshCreateParents);
  refreshCreateParents();
  createForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = createForm.querySelector("button");
    button.disabled = true;
    try {
      const data = new FormData(createForm);
      await mutate("/api/categories", "POST", { name: data.get("name"), scope: data.get("scope"), parentId: data.get("parentId") || null, ...(data.get("scope") === "team" ? { teamId: data.get("teamId") } : {}) });
      location.reload();
    } catch (error) { showStatus("error", error); button.disabled = false; }
  });
  for (const row of manager.querySelectorAll("[data-category-id]")) {
    const endpoint = `/api/categories/${encodeURIComponent(row.dataset.categoryId)}`;
    const name = row.querySelector("[data-category-name]");
    let savedName = name.value;
    name.addEventListener("change", async () => {
      if (name.value === savedName) return;
      if (!name.reportValidity()) { name.value = savedName; return; }
      name.disabled = true;
      try { const result = await mutate(endpoint, "PATCH", { name: name.value }); savedName = result.name; name.value = savedName; }
      catch (error) { name.value = savedName; showStatus("error", error); }
      finally { name.disabled = false; }
    });
    const parent = row.querySelector("[data-category-parent]");
    let savedParent = parent?.value || "";
    parent?.addEventListener("change", async () => {
      if (parent.value === savedParent) return;
      parent.disabled = true;
      try { await mutate(endpoint, "PATCH", { parentId: parent.value || null }); savedParent = parent.value; location.reload(); }
      catch (error) { parent.value = savedParent; showStatus("error", error); }
      finally { parent.disabled = false; }
    });
    const checkbox = row.querySelector("[data-category-membership]");
    checkbox?.addEventListener("change", async () => {
      const desired = checkbox.checked;
      checkbox.disabled = true;
      try {
        await mutate(`${endpoint}/artifacts/${encodeURIComponent(manager.dataset.artifactId)}`, desired ? "PUT" : "DELETE");
        const count = row.querySelector("[data-category-count]");
        const next = Math.max(0, Number(count.dataset.categoryCount) + (manager.dataset.artifactArchived === "true" ? 0 : desired ? 1 : -1));
        count.dataset.categoryCount = String(next);
        count.textContent = (next === 1 ? messages.countOne : messages.count).replace("{count}", String(next));
      }
      catch (error) { checkbox.checked = !desired; showStatus("error", error); }
      finally { checkbox.disabled = false; }
    });
    row.querySelector("[data-category-delete]").addEventListener("click", async (event) => {
      if (!confirm(messages.deleteConfirm)) return;
      event.currentTarget.disabled = true;
      try { await mutate(endpoint, "DELETE"); row.remove(); }
      catch (error) { showStatus("error", error); row.querySelector("[data-category-delete]").disabled = false; }
    });
  }
}

export function categoryArtifactIds(raw) {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter(id => typeof id === "string" && id.length > 0 && id.length <= 200))].slice(0, 100);
}

// The server's changed flag prevents undo from removing older memberships.
// An older server can still add memberships but does not offer unsafe undo.
export async function addCategoryArtifacts(fetcher, categoryId, rawIds) {
  const ids = categoryArtifactIds(rawIds);
  const added = [];
  const failed = [];
  for (const artifactId of ids) {
    try {
      const response = await fetcher(`/api/categories/${encodeURIComponent(categoryId)}/artifacts/${encodeURIComponent(artifactId)}`, { method: "PUT", credentials: "same-origin", headers: { "content-type": "application/json" } });
      if (!response.ok) throw new Error("Category addition failed");
      const result = await response.json();
      if (result.changed === true) added.push(artifactId);
    } catch { failed.push(artifactId); }
  }
  return { added, failed };
}

// Removal mirrors addition: only memberships the server actually deleted are
// offered for undo, so undo never adds an artifact that was not in the category.
export async function removeCategoryArtifacts(fetcher, categoryId, rawIds) {
  const ids = categoryArtifactIds(rawIds);
  const removed = [];
  const failed = [];
  for (const artifactId of ids) {
    try {
      const response = await fetcher(`/api/categories/${encodeURIComponent(categoryId)}/artifacts/${encodeURIComponent(artifactId)}`, { method: "DELETE", credentials: "same-origin" });
      if (!response.ok) throw new Error("Category removal failed");
      const result = await response.json();
      if (result.changed === true) removed.push(artifactId);
    } catch { failed.push(artifactId); }
  }
  return { removed, failed };
}

// The server accepts at most this many membership changes per request.
export const MEMBERSHIP_CHANGE_LIMIT = 200;

export function isMacPlatform(platform) {
  return /mac|iphone|ipad|ipod/i.test(String(platform || ""));
}

export function currentPlatform(navigatorLike = globalThis.navigator) {
  return navigatorLike?.userAgentData?.platform || navigatorLike?.platform || "";
}

export function normalizeDragDefault(value) {
  return value === "copy" ? "copy" : "move";
}

// The key that inverts the default drop operation: Option on Apple platforms,
// Ctrl elsewhere. These match the keys each platform's file manager uses.
export function dragModifierLabel(platform) {
  return isMacPlatform(platform) ? "⌥" : "Ctrl";
}

// Decides whether a drop between two categories moves or copies.
export function dropOperation({ defaultOperation, altKey = false, ctrlKey = false, platform = "" } = {}) {
  const base = normalizeDragDefault(defaultOperation);
  const inverted = isMacPlatform(platform) ? Boolean(altKey) : Boolean(ctrlKey);
  if (!inverted) return base;
  return base === "move" ? "copy" : "move";
}

// Builds the change list for one action. A move removes each artifact from the
// source and adds it to the target, so the server applies both or neither.
export function membershipChanges({ operation, sourceCategoryId, targetCategoryId, artifactIds }) {
  const ids = categoryArtifactIds(artifactIds);
  const add = id => ({ categoryId: targetCategoryId, artifactId: id, present: true });
  const remove = id => ({ categoryId: sourceCategoryId, artifactId: id, present: false });
  if (operation === "add" || operation === "copy") return targetCategoryId ? ids.map(add) : [];
  if (operation === "remove") return sourceCategoryId ? ids.map(remove) : [];
  if (operation === "move") {
    if (!targetCategoryId || !sourceCategoryId || sourceCategoryId === targetCategoryId) return [];
    return ids.flatMap(id => [remove(id), add(id)]);
  }
  throw new TypeError(`Unknown membership operation: ${operation}`);
}

// Splits changes into server-sized requests. The changes for one artifact stay
// in the same request, so a failed request never leaves half of a move applied.
export function membershipBatches(changes, limit = MEMBERSHIP_CHANGE_LIMIT) {
  const groups = new Map();
  for (const change of Array.isArray(changes) ? changes : []) {
    if (!groups.has(change.artifactId)) groups.set(change.artifactId, []);
    groups.get(change.artifactId).push(change);
  }
  const batches = [];
  let current = [];
  for (const group of groups.values()) {
    if (current.length && current.length + group.length > limit) { batches.push(current); current = []; }
    current.push(...group);
  }
  if (current.length) batches.push(current);
  return batches;
}

// Sends the changes and collects results and undo changes. It stops at the
// first failed request; earlier requests stay applied and remain undoable.
// A selection holds at most 100 artifacts, so even a move (a removal and an
// addition for each) fits one request and stays all-or-nothing. Batching only
// matters for callers that pass more changes or a smaller limit.
export async function applyMembershipChanges(fetcher, changes, limit = MEMBERSHIP_CHANGE_LIMIT) {
  const results = [];
  const undo = [];
  let error = null;
  for (const batch of membershipBatches(changes, limit)) {
    try {
      const response = await fetcher("/api/category-memberships", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ changes: batch })
      });
      let body = {};
      try { body = await response.json(); } catch { /* An error page has no JSON body. */ }
      if (!response.ok) throw new Error(body?.error || response.statusText || "Category change failed");
      if (Array.isArray(body.results)) results.push(...body.results);
      if (Array.isArray(body.undo)) undo.push(...body.undo);
    } catch (caught) { error = caught; break; }
  }
  return { results, undo, error };
}

// Counts what actually changed so status messages never claim a no-op.
export function summarizeMembershipResults(results, { sourceCategoryId, targetCategoryId } = {}) {
  const added = new Set();
  const removed = new Set();
  const unchanged = new Set();
  for (const result of Array.isArray(results) ? results : []) {
    if (result.categoryId === targetCategoryId && result.present) (result.changed ? added : unchanged).add(result.artifactId);
    else if (result.categoryId === sourceCategoryId && !result.present) (result.changed ? removed : unchanged).add(result.artifactId);
  }
  const moved = new Set([...added, ...removed]);
  return { added: [...added], removed: [...removed], moved: [...moved], unchanged: [...unchanged].filter(id => !moved.has(id)) };
}

// Groups categories into personal and per-team trees. Malformed parent links
// and cycles still render every category exactly once.
export function categoryForest(categories) {
  const items = Array.isArray(categories) ? categories : [];
  const build = scoped => {
    const ids = new Set(scoped.map(item => item.id));
    const visited = new Set();
    const node = category => {
      visited.add(category.id);
      const children = scoped.filter(item => item.parentId === category.id && !visited.has(item.id));
      return { category, children: children.flatMap(child => visited.has(child.id) ? [] : [node(child)]) };
    };
    const roots = [];
    for (const category of scoped) if ((!category.parentId || !ids.has(category.parentId)) && !visited.has(category.id)) roots.push(node(category));
    for (const category of scoped) if (!visited.has(category.id)) roots.push(node(category));
    return roots;
  };
  const teams = new Map();
  for (const category of items.filter(item => item.scope === "team")) {
    if (!teams.has(category.teamId)) teams.set(category.teamId, { teamId: category.teamId, teamName: category.teamName, items: [] });
    teams.get(category.teamId).items.push(category);
  }
  return {
    personal: build(items.filter(item => item.scope === "personal")),
    teams: [...teams.values()].map(({ teamId, teamName, items: scoped }) => ({ teamId, teamName, nodes: build(scoped) }))
  };
}

export const CATEGORY_TREE_SNAPSHOT_PREFIX = "artifacty.category-tree-html.";

export function enhanceCategoryNavigation(document, fetcher = globalThis.fetch, storage, options = {}) {
  const navigations = [...document.querySelectorAll("[data-category-navigation]")];
  const navigation = navigations[0];
  if (!navigation || !fetcher) return;
  if (storage === undefined) { try { storage = globalThis.localStorage; } catch { /* Storage can be blocked by browser policy. */ } }
  const trees = navigations.map(node => node.querySelector("[data-category-tree]"));
  let tree = trees[0];
  const statuses = navigations.map(node => node.querySelector("[data-category-nav-status]"));
  const undoButtons = navigations.map(node => node.querySelector("[data-category-undo]"));
  const status = { set textContent(value) { for (const node of statuses) node.textContent = value; } };
  const undo = {
    set hidden(value) { for (const button of undoButtons) button.hidden = value; },
    set disabled(value) { for (const button of undoButtons) button.disabled = value; },
    addEventListener(type, handler) { for (const button of undoButtons) button.addEventListener(type, handler); }
  };
  const messages = JSON.parse(navigation.dataset.categoryMessages);
  const selected = navigation.dataset.categorySelected;
  const text = (key, params = {}) => String(messages[key] || "").replace(/\{(\w+)\}/g, (match, name) => params[name] ?? match);
  const storageKey = `artifacty.category-tree.${navigation.dataset.categoryUser}`;
  let savedState = {};
  try { savedState = JSON.parse(storage?.getItem(storageKey) || "{}"); } catch { /* Preferences are optional. */ }
  // The next page in this tab paints this snapshot before /api/categories
  // answers (see category-tree-boot.js), so the sidebar does not collapse and
  // regrow on every category click. sessionStorage ends with the browser
  // session, so personal category names do not stay on a shared computer.
  let session = options.sessionStorage;
  if (session === undefined) { try { session = globalThis.sessionStorage; } catch { /* Blocked by policy. */ } }
  const snapshotKey = `${CATEGORY_TREE_SNAPSHOT_PREFIX}${navigation.dataset.categoryUser}`;
  const saveSnapshot = () => {
    const html = trees[0]?.innerHTML;
    if (typeof html !== "string") return;
    try { session?.setItem(snapshotKey, html); } catch { /* Quota or policy; the tree still renders. */ }
  };
  let built = false;
  const remember = (details, key) => {
    if (typeof savedState[key] === "boolean") details.open = savedState[key];
    details.addEventListener("toggle", () => {
      savedState[key] = details.open;
      try { storage?.setItem(storageKey, JSON.stringify(savedState)); } catch { /* Private mode may disable storage. */ }
      if (built) saveSnapshot();
    });
  };
  for (const node of navigations) remember(node, "root");
  let categories = [];
  let busy = false;
  let undoMemberships = null;
  let dragDefault = "move";
  const platform = options.platform ?? currentPlatform();
  // Set while rows from this page are dragged; external drags only add.
  let listDrag = false;
  const rows = [...document.querySelectorAll("[data-category-artifact-id]")];
  const selectedIds = dragged => {
    const checked = [...document.querySelectorAll("[data-category-selected-artifact]:checked")].map(input => input.dataset.categorySelectedArtifact);
    return categoryArtifactIds(checked.includes(dragged) ? checked : [dragged]);
  };
  const checkboxes = [...document.querySelectorAll("[data-category-selected-artifact]")];
  let selectionAnchor = null;
  for (const [index, checkbox] of checkboxes.entries()) {
    checkbox.addEventListener("click", event => {
      if (event.shiftKey && selectionAnchor !== null) {
        const first = Math.min(index, selectionAnchor);
        const last = Math.max(index, selectionAnchor);
        const range = checkboxes.slice(first, last + 1);
        const outsideCount = checkboxes.filter((input, position) =>
          input.checked && (position < first || position > last)).length;
        if (outsideCount + range.length > 100) {
          event.preventDefault();
          status.textContent = text("selectionLimit");
          return;
        }
        for (const input of range) input.checked = true;
        return;
      }
      selectionAnchor = index;
    });
    checkbox.addEventListener("change", () => {
      if (checkbox.checked && checkboxes.filter(input => input.checked).length > 100) {
        checkbox.checked = false;
        status.textContent = text("selectionLimit");
      }
    });
  }
  async function add(category, ids) {
    if (busy || !ids.length || category.canWrite === false) return;
    busy = true;
    undo.hidden = true;
    undoMemberships = null;
    status.textContent = text("saving");
    for (const node of navigations) node.setAttribute("aria-busy", "true");
    try {
      const result = await addCategoryArtifacts(fetcher, category.id, ids);
      status.textContent = result.failed.length ? text("partialError") : result.added.length ? text("added", { count: result.added.length, name: category.name }) : text("alreadyIncluded", { name: category.name });
      if (result.added.length) { undoMemberships = { categoryId: category.id, ids: result.added, removed: false }; undo.hidden = false; }
    } finally { busy = false; for (const node of navigations) node.removeAttribute("aria-busy"); }
  }
  const rowsFor = ids => rows.filter(row => ids.includes(row.dataset.categoryArtifactId));
  async function remove(category, ids) {
    if (busy || !ids.length || category.canWrite === false) return;
    busy = true;
    undo.hidden = true;
    undoMemberships = null;
    status.textContent = text("saving");
    for (const node of navigations) node.setAttribute("aria-busy", "true");
    try {
      const result = await removeCategoryArtifacts(fetcher, category.id, ids);
      status.textContent = result.failed.length ? text("partialRemoveError") : result.removed.length ? text("removed", { count: result.removed.length, name: category.name }) : text("notIncluded", { name: category.name });
      // The list is filtered by this category, so removed rows leave the view.
      for (const row of rowsFor(result.removed)) row.hidden = true;
      if (result.removed.length) { undoMemberships = { categoryId: category.id, ids: result.removed, removed: true }; undo.hidden = false; }
    } finally { busy = false; for (const node of navigations) node.removeAttribute("aria-busy"); }
  }
  // In a category-filtered list, a drop on another category moves or copies.
  // Moved rows leave the filtered view; undo returns them.
  async function transfer(operation, source, target, ids) {
    const changes = membershipChanges({ operation, sourceCategoryId: source.id, targetCategoryId: target.id, artifactIds: ids });
    if (busy || !changes.length || target.canWrite === false) return;
    busy = true;
    undo.hidden = true;
    undoMemberships = null;
    status.textContent = text("saving");
    for (const node of navigations) node.setAttribute("aria-busy", "true");
    try {
      const outcome = await applyMembershipChanges(fetcher, changes);
      const summary = summarizeMembershipResults(outcome.results, { sourceCategoryId: source.id, targetCategoryId: target.id });
      for (const row of rowsFor(summary.removed)) row.hidden = true;
      const count = operation === "move" ? summary.moved.length : summary.added.length;
      const message = count ? text(operation === "move" ? "moved" : "copied", { count, name: target.name }) : text("alreadyIncluded", { name: target.name });
      status.textContent = outcome.error ? `${text("error")}${outcome.results.length ? ` · ${message}` : ""}` : message;
      if (outcome.undo.length) { undoMemberships = { changes: outcome.undo, sourceId: source.id }; undo.hidden = false; }
    } finally { busy = false; for (const node of navigations) node.removeAttribute("aria-busy"); }
  }
  undo.addEventListener("click", async () => {
    if (busy || !undoMemberships) return;
    busy = true;
    undo.disabled = true;
    if (undoMemberships.changes) {
      const { changes, sourceId } = undoMemberships;
      try {
        const outcome = await applyMembershipChanges(fetcher, changes);
        const restored = outcome.results.filter(result => result.categoryId === sourceId && result.present).map(result => result.artifactId);
        for (const row of rowsFor(restored)) row.hidden = false;
        const done = new Set(outcome.results.map(result => `${result.categoryId}\u0000${result.artifactId}`));
        const remaining = changes.filter(change => !done.has(`${change.categoryId}\u0000${change.artifactId}`));
        undoMemberships = remaining.length ? { changes: remaining, sourceId } : null;
        status.textContent = outcome.error ? text("error") : text("changeUndone");
        undo.hidden = !undoMemberships;
      } finally { undo.disabled = false; busy = false; }
      return;
    }
    const remaining = [];
    const { removed } = undoMemberships;
    for (const id of undoMemberships.ids) {
      try {
        const response = await fetcher(`/api/categories/${encodeURIComponent(undoMemberships.categoryId)}/artifacts/${encodeURIComponent(id)}`, removed
          ? { method: "PUT", credentials: "same-origin", headers: { "content-type": "application/json" } }
          : { method: "DELETE", credentials: "same-origin" });
        if (!response.ok) remaining.push(id);
      } catch { remaining.push(id); }
    }
    if (removed) for (const row of rowsFor(undoMemberships.ids.filter(id => !remaining.includes(id)))) row.hidden = false;
    undoMemberships.ids = remaining;
    status.textContent = remaining.length ? text("error") : text(removed ? "removalUndone" : "undone");
    undo.hidden = remaining.length === 0;
    undo.disabled = false;
    busy = false;
  });
  for (const row of rows) {
    row.draggable = true;
    row.addEventListener("dragstart", event => {
      if (!event.dataTransfer || event.target.closest?.("input,textarea,select,button")) { event.preventDefault(); return; }
      event.dataTransfer.setData("application/x-artifacty-artifacts", JSON.stringify(selectedIds(row.dataset.categoryArtifactId)));
      const source = filterCategory();
      event.dataTransfer.effectAllowed = source ? "copyMove" : "copy";
      listDrag = true;
      row.classList.add("is-category-dragging");
    });
    row.addEventListener("dragend", () => { listDrag = false; row.classList.remove("is-category-dragging"); });
  }
  // The category the list is filtered by, when the user may change it.
  const filterCategory = () => categories.find(category => category.id === selected) || null;
  // A move needs write access to the source; otherwise the drop copies.
  function listDropOperation(event, target) {
    const source = filterCategory();
    if (!listDrag || !source || source.id === target.id) return null;
    if (source.canWrite === false) return "copy";
    return dropOperation({ defaultOperation: dragDefault, altKey: event.altKey, ctrlKey: event.ctrlKey, platform });
  }
  function branch(label, key, parent = tree) {
    const details = document.createElement("details");
    details.className = "category-tree-group";
    details.open = true;
    const summary = document.createElement("summary");
    summary.textContent = label;
    details.append(summary);
    parent.append(details);
    remember(details, key);
    return details;
  }
  function categoryLink(category, parent) {
    const link = document.createElement("a");
    const url = new URL(navigation.dataset.categoryHome, document.location.href);
    url.searchParams.set("categoryId", category.id);
    link.href = `${url.pathname}${url.search}`;
    link.textContent = category.name;
    link.className = "category-tree-link";
    link.title = categoryPathTitle(category);
    link.dataset.categoryDropId = category.id;
    if (selected === category.id) { link.setAttribute("aria-current", "page"); let ancestor = parent; while (ancestor && ancestor !== tree) { if (ancestor.tagName === "DETAILS") ancestor.open = true; ancestor = ancestor.parentElement; } }
    if (category.canWrite === false) link.setAttribute("data-category-readonly", "true");
    else {
      link.title = `${link.title}\n${text("dropHint")}`;
      let hinted = false;
      link.addEventListener("dragover", event => {
        if (busy || !event.dataTransfer?.types.includes("application/x-artifacty-artifacts")) return;
        // Dropping rows back on the category that filters the list changes nothing.
        if (listDrag && filterCategory()?.id === category.id) return;
        event.preventDefault();
        const operation = listDropOperation(event, category);
        event.dataTransfer.dropEffect = operation === "move" ? "move" : "copy";
        link.classList.add("is-drop-target");
        if (operation) {
          const inverse = filterCategory()?.canWrite !== false;
          status.textContent = text(operation === "move" ? "moveHint" : inverse ? "copyHint" : "copyOnlyHint", { name: category.name, key: dragModifierLabel(platform) });
          hinted = true;
        }
      });
      const clearHint = () => { link.classList.remove("is-drop-target"); if (hinted) { hinted = false; status.textContent = ""; } };
      link.addEventListener("dragleave", clearHint);
      link.addEventListener("drop", event => {
        const operation = listDropOperation(event, category);
        clearHint();
        if (!event.dataTransfer?.types.includes("application/x-artifacty-artifacts")) return;
        event.preventDefault();
        let ids;
        try { ids = categoryArtifactIds(JSON.parse(event.dataTransfer.getData("application/x-artifacty-artifacts"))); } catch { return; }
        if (operation) transfer(operation, filterCategory(), category, ids);
        else add(category, ids);
      });
    }
    parent.append(link);
    return link;
  }
  // The full path, so a narrow sidebar still shows the whole name on hover.
  function categoryPathTitle(category) {
    const names = [category.name];
    const seen = new Set([category.id]);
    for (let parent = categories.find(item => item.id === category.parentId); parent && !seen.has(parent.id); parent = categories.find(item => item.id === parent.parentId)) {
      seen.add(parent.id);
      names.unshift(parent.name);
    }
    return names.join(" / ");
  }
  // categoryForest keeps malformed API responses from hiding nodes.
  function nestedCategories(nodes, parent) {
    for (const { category, children } of nodes) {
      if (!children.length) { categoryLink(category, parent); continue; }
      const details = document.createElement("details");
      details.className = "category-tree-node";
      const summary = document.createElement("summary");
      details.append(summary); parent.append(details);
      remember(details, `category:${category.id}`);
      categoryLink(category, summary);
      nestedCategories(children, details);
    }
  }
  async function load() {
    try {
      const response = await fetcher("/api/categories", { credentials: "same-origin", headers: { Accept: "application/json" } });
      if (!response.ok) throw new Error("Categories unavailable");
      const result = await response.json();
      categories = Array.isArray(result.categories) ? result.categories : [];
      dragDefault = normalizeDragDefault(result.preferences?.categoryDragDefault);
      if (categories.some(category => category.id === selected)) for (const node of navigations) node.open = true;
      for (const currentTree of trees) {
        // Build off-screen, then swap in one step: a snapshot painted by
        // category-tree-boot.js is replaced without an empty intermediate frame.
        const staging = document.createElement("div");
        tree = staging;
        const personal = branch(text("personal"), "personal");
        const teams = branch(text("teams"), "teams");
        const forest = categoryForest(categories);
        nestedCategories(forest.personal, personal);
        for (const team of forest.teams) nestedCategories(team.nodes, branch(team.teamName, `team:${team.teamId}`, teams));
        if (!categories.length) { const empty = document.createElement("p"); empty.textContent = text("empty"); tree.append(empty); }
        const nodes = [...(staging.childNodes || staging.children)];
        if (typeof currentTree.replaceChildren === "function") currentTree.replaceChildren(...nodes);
        else currentTree.append(...nodes);
        tree = currentTree;
      }
      built = true;
      saveSnapshot();
      const current = categories.find(category => category.id === selected && category.canWrite !== false);
      for (const row of rows) {
        const choices = categories.filter(category => category.canWrite !== false);
        if (!choices.length) continue;
        const label = document.createElement("label");
        label.className = "category-quick-add";
        const caption = document.createElement("span"); caption.textContent = text("choose");
        const select = document.createElement("select"); select.className = "form-select"; select.setAttribute("aria-label", text("choose"));
        const initial = document.createElement("option"); initial.value = ""; initial.textContent = text("choose"); select.append(initial);
        for (const category of choices) { const option = document.createElement("option"); option.value = category.id; option.textContent = category.scope === "team" ? `${category.teamName} / ${categoryPathLabel(category, categories)}` : categoryPathLabel(category, categories); select.append(option); }
        label.append(caption, select); row.append(label);
        select.addEventListener("change", async () => {
          const category = choices.find(item => item.id === select.value);
          if (!category) return;
          select.disabled = true;
          try { await add(category, selectedIds(row.dataset.categoryArtifactId)); } finally { select.value = ""; select.disabled = false; }
        });
        // A list filtered by a writable category can take artifacts back out of it.
        if (current) {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "btn btn-outline-secondary category-quick-remove";
          button.textContent = text("remove");
          button.title = text("removeFrom", { name: current.name });
          button.setAttribute("aria-label", button.title);
          row.classList.add("has-category-remove");
          row.append(button);
          button.addEventListener("click", async () => {
            button.disabled = true;
            try { await remove(current, selectedIds(row.dataset.categoryArtifactId)); } finally { button.disabled = false; }
          });
        }
      }
    } catch { status.textContent = text("loadError"); }
  }
  return load();
}
if (typeof document !== "undefined") enhanceCategoryNavigation(document);
