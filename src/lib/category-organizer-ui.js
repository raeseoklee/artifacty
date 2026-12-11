// Server shell for the bulk category organizer. The browser module fills both
// panes from the session-authenticated category APIs.

const escape = (value) => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");

// Messages the browser module reads. Placeholders stay literal so the client
// can fill them; every key must exist in each supported locale.
export const CATEGORY_ORGANIZER_MESSAGE_KEYS = [
  "organizer.artifacts", "organizer.categories", "organizer.loading", "organizer.loadMore", "organizer.retry",
  "organizer.total", "organizer.totalOne", "organizer.showing", "organizer.emptyUncategorized", "organizer.emptySearch",
  "organizer.emptyAll", "organizer.emptyCategory", "organizer.noCategories", "organizer.loadError", "organizer.categoriesError",
  "organizer.selectArtifact", "organizer.open", "organizer.nodeLabel", "organizer.readOnly", "organizer.selectionNone",
  "organizer.selectionList", "organizer.selectionCategory", "organizer.chooseDestination", "organizer.removeFrom",
  "organizer.copied", "organizer.moved", "organizer.alreadyCount", "organizer.undone", "organizer.undoError",
  "organizer.partialError", "organizer.error", "organizer.sameCategory", "organizer.hintAdd", "organizer.hintMove",
  "organizer.hintCopy", "organizer.hintCopyOnly", "organizer.removeZone", "organizer.dragHelpMove", "organizer.dragHelpCopy",
  "organizer.moreCategories", "organizer.dragCount", "organizer.dragCountOne", "organizer.showArtifacts", "organizer.selectAllShown",
  "organizer.noDestination",
  "category.personal", "category.teams", "category.count", "category.countOne", "category.saving", "category.selectionLimit",
  "category.added", "category.alreadyIncluded", "category.removed", "category.notIncluded"
];
const PLACEHOLDERS = { count: "{count}", name: "{name}", title: "{title}", shown: "{shown}", total: "{total}", error: "{error}", key: "{key}" };

export function renderCategoryOrganizerBody({ view }) {
  const messages = Object.fromEntries(CATEGORY_ORGANIZER_MESSAGE_KEYS.map((key) => [key, view.raw(key, PLACEHOLDERS)]));
  const artifactHref = view.href("/artifacts/__ARTIFACT_ID__");
  return `<main id="main-content" class="artifact-view artifact-view-wide category-organizer" data-category-organizer data-artifact-href="${escape(artifactHref)}" data-preferences-href="${escape(view.href("/account#preferences"))}">
    <div class="dashboard-heading organizer-heading">
      <div><h1>${view.text("organizer.title")}</h1><p class="organizer-lede">${view.text("organizer.help")}</p></div>
      <nav><a href="${view.href("/categories")}">${view.text("category.manage")}</a></nav>
    </div>
    <p class="organizer-drag-help"><span data-organizer-drag-help></span> <a href="${view.href("/account#preferences")}">${view.text("organizer.preferencesLink")}</a></p>
    <section class="organizer-actionbar" data-organizer-actionbar aria-label="${view.attr("organizer.selectionActions")}">
      <p class="organizer-selection" data-organizer-selection>${view.text("organizer.selectionNone")}</p>
      <div class="organizer-actions">
        <label class="organizer-destination"><span>${view.text("organizer.destination")}</span><select class="form-select" data-organizer-destination disabled><option value="">${view.text("organizer.chooseDestination")}</option></select></label>
        <button type="button" class="btn btn-primary" data-organizer-add disabled>${view.text("organizer.add")}</button>
        <button type="button" class="btn btn-outline-secondary" data-organizer-move hidden disabled>${view.text("organizer.move")}</button>
        <button type="button" class="btn btn-outline-danger" data-organizer-remove hidden disabled></button>
        <button type="button" class="btn btn-ghost" data-organizer-clear disabled>${view.text("organizer.clear")}</button>
      </div>
      <div class="organizer-feedback"><p class="organizer-status" data-organizer-status role="status" aria-live="polite"></p><button type="button" class="btn btn-outline-secondary organizer-undo" data-organizer-undo hidden>${view.text("category.undo")}</button></div>
    </section>
    <div class="organizer-panes">
      <section class="organizer-pane organizer-source" data-organizer-source aria-labelledby="organizer-artifacts-heading">
        <header class="organizer-pane-head"><h2 id="organizer-artifacts-heading">${view.text("organizer.artifacts")}</h2><span class="organizer-total" data-organizer-total></span></header>
        <form class="organizer-search" data-organizer-search role="search">
          <label class="organizer-search-field"><span class="visually-hidden">${view.text("organizer.search")}</span><input type="search" name="query" class="form-control" placeholder="${view.attr("organizer.search")}" autocomplete="off" maxlength="200"></label>
          <label class="organizer-switch"><input type="checkbox" role="switch" name="uncategorized" class="form-check-input" checked> <span>${view.text("organizer.uncategorizedOnly")}</span></label>
        </form>
        <div class="organizer-list-tools"><button type="button" class="btn btn-outline-secondary" data-organizer-select-all>${view.text("organizer.selectAllShown")}</button></div>
        <ul class="organizer-list" data-organizer-list="list" aria-labelledby="organizer-artifacts-heading"></ul>
        <p class="organizer-empty" data-organizer-empty hidden></p>
        <button type="button" class="btn btn-outline-secondary organizer-more" data-organizer-more hidden>${view.text("organizer.loadMore")}</button>
      </section>
      <section class="organizer-pane organizer-categories" aria-labelledby="organizer-categories-heading">
        <header class="organizer-pane-head"><h2 id="organizer-categories-heading">${view.text("organizer.categories")}</h2><span class="organizer-pane-note">${view.text("organizer.treeHelp")}</span></header>
        <div class="organizer-tree-root" data-organizer-tree aria-busy="true"><p class="organizer-empty">${view.text("organizer.loading")}</p></div>
      </section>
    </div>
    <div class="organizer-remove-zone" data-organizer-remove-zone hidden></div>
    <div class="organizer-drag-hint" data-organizer-drag-hint hidden aria-hidden="true"></div>
    <div class="organizer-drag-ghost" data-organizer-drag-ghost aria-hidden="true"></div>
    <noscript><p>${view.text("organizer.javascript")}</p></noscript>
    <script type="application/json" id="category-organizer-messages">${JSON.stringify(messages).replaceAll("<", "\\u003c")}</script>
  </main>`;
}
