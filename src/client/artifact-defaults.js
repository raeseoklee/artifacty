// Admin → Access, "Defaults for new artifacts": adds Add and Remove buttons to
// the automatic team sharing rows. Without this module the server-rendered
// form still works: it shows the saved rows plus empty rows, and choosing
// "No team" drops a row when the form is saved.

function fill(template, row) {
  return String(template || "").replace("{row}", String(row));
}

function isBlank(row) {
  return !row.querySelector('select[name="autoShareTeamId"]')?.value;
}

export function enhanceAutoShare(root) {
  const container = root.querySelector("[data-auto-share-rows]");
  const template = root.querySelector("template[data-auto-share-template]");
  const add = root.querySelector("[data-auto-share-add]");
  if (!container || !template || !add) return;
  const max = Number(container.dataset.max) || 0;
  let labels = {};
  try { labels = JSON.parse(container.dataset.labels || "{}"); } catch {}

  const rows = () => [...container.querySelectorAll("[data-auto-share-row]")];
  const refresh = () => {
    rows().forEach((row, index) => {
      const number = index + 1;
      const team = row.querySelector('[data-row-label="team"]');
      const permission = row.querySelector('[data-row-label="permission"]');
      const remove = row.querySelector("[data-auto-share-remove]");
      if (team && labels.team) team.textContent = fill(labels.team, number);
      if (permission && labels.permission) permission.textContent = fill(labels.permission, number);
      if (remove) {
        remove.hidden = false;
        if (labels.remove) remove.setAttribute("aria-label", fill(labels.remove, number));
      }
    });
    add.hidden = rows().length >= max;
  };

  // Keep at most one empty row; the Add button creates more on demand.
  let keptBlank = false;
  for (const row of rows()) {
    if (!isBlank(row)) continue;
    if (keptBlank) row.remove();
    keptBlank = true;
  }

  add.addEventListener("click", () => {
    if (rows().length >= max) return;
    const row = template.content.firstElementChild.cloneNode(true);
    container.append(row);
    refresh();
    row.querySelector("select")?.focus();
  });
  container.addEventListener("click", (event) => {
    const button = event.target.closest("[data-auto-share-remove]");
    if (!button) return;
    const row = button.closest("[data-auto-share-row]");
    const next = row.nextElementSibling || row.previousElementSibling;
    row.remove();
    refresh();
    (next?.querySelector("select") || add).focus();
  });
  refresh();
}

if (typeof document !== "undefined") {
  for (const root of document.querySelectorAll("[data-auto-share]")) enhanceAutoShare(root);
}
