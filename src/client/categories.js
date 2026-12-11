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

export function enhanceCategoryNavigation(document, fetcher = globalThis.fetch, storage) {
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
  const remember = (details, key) => {
    if (typeof savedState[key] === "boolean") details.open = savedState[key];
    details.addEventListener("toggle", () => {
      savedState[key] = details.open;
      try { storage?.setItem(storageKey, JSON.stringify(savedState)); } catch { /* Private mode may disable storage. */ }
    });
  };
  for (const node of navigations) remember(node, "root");
  let categories = [];
  let busy = false;
  let undoMemberships = null;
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
  undo.addEventListener("click", async () => {
    if (busy || !undoMemberships) return;
    busy = true;
    undo.disabled = true;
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
      event.dataTransfer.effectAllowed = "copy";
      row.classList.add("is-category-dragging");
    });
    row.addEventListener("dragend", () => row.classList.remove("is-category-dragging"));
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
    link.dataset.categoryDropId = category.id;
    if (selected === category.id) { link.setAttribute("aria-current", "page"); let ancestor = parent; while (ancestor && ancestor !== tree) { if (ancestor.tagName === "DETAILS") ancestor.open = true; ancestor = ancestor.parentElement; } }
    if (category.canWrite === false) link.setAttribute("data-category-readonly", "true");
    else {
      link.title = text("dropHint");
      link.addEventListener("dragover", event => {
        if (busy || !event.dataTransfer?.types.includes("application/x-artifacty-artifacts")) return;
        event.preventDefault(); event.dataTransfer.dropEffect = "copy"; link.classList.add("is-drop-target");
      });
      link.addEventListener("dragleave", () => link.classList.remove("is-drop-target"));
      link.addEventListener("drop", event => {
        link.classList.remove("is-drop-target");
        if (!event.dataTransfer?.types.includes("application/x-artifacty-artifacts")) return;
        event.preventDefault();
        let ids;
        try { ids = categoryArtifactIds(JSON.parse(event.dataTransfer.getData("application/x-artifacty-artifacts"))); } catch { return; }
        add(category, ids);
      });
    }
    parent.append(link);
    return link;
  }
  function nestedCategories(items, parent) {
    const byId = new Map(items.map(item => [item.id, item]));
    const visited = new Set();
    function append(category, target) {
      if (visited.has(category.id)) return;
      visited.add(category.id);
      const children = items.filter(item => item.parentId === category.id);
      if (!children.length) { categoryLink(category, target); return; }
      const details = document.createElement("details");
      details.className = "category-tree-node";
      const summary = document.createElement("summary");
      details.append(summary); target.append(details);
      remember(details, `category:${category.id}`);
      categoryLink(category, summary);
      for (const child of children) append(child, details);
    }
    for (const category of items) if (!category.parentId || !byId.has(category.parentId)) append(category, parent);
    // Defensive rendering: a malformed API response must not hide all nodes.
    for (const category of items) if (!visited.has(category.id)) append(category, parent);
  }
  async function load() {
    try {
      const response = await fetcher("/api/categories", { credentials: "same-origin", headers: { Accept: "application/json" } });
      if (!response.ok) throw new Error("Categories unavailable");
      const result = await response.json();
      categories = Array.isArray(result.categories) ? result.categories : [];
      if (categories.some(category => category.id === selected)) for (const node of navigations) node.open = true;
      for (const currentTree of trees) {
        tree = currentTree;
        const personal = branch(text("personal"), "personal");
        const teams = branch(text("teams"), "teams");
        const grouped = new Map();
        nestedCategories(categories.filter(category => category.scope === "personal"), personal);
        for (const category of categories.filter(category => category.scope === "team")) {
          if (!grouped.has(category.teamId)) grouped.set(category.teamId, branch(category.teamName, `team:${category.teamId}`, teams));
        }
        for (const [teamId, group] of grouped) nestedCategories(categories.filter(category => category.scope === "team" && category.teamId === teamId), group);
        if (!categories.length) { const empty = document.createElement("p"); empty.textContent = text("empty"); tree.append(empty); }
      }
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
