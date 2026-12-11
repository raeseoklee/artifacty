// Classic (non-module) script placed right after each category navigation.
// It runs while the page is still parsing, before first paint, and fills the
// empty tree with the snapshot that categories.js saved on the previous page
// of this tab. Without it the tree stays empty until /api/categories answers,
// and every menu below it jumps down on each category click.
// categories.js replaces this markup with live data (and its event handlers)
// as soon as the API responds. The snapshot is HTML that categories.js built
// from text nodes in this origin, so it carries no markup from category names.
(() => {
  const PREFIX = "artifacty.category-tree-html.";
  const navigation = document.currentScript && document.currentScript.previousElementSibling;
  if (!navigation || !navigation.matches("[data-category-navigation]")) return;
  const tree = navigation.querySelector("[data-category-tree]");
  if (!tree || tree.childElementCount) return;
  let html = null;
  try { html = sessionStorage.getItem(PREFIX + navigation.dataset.categoryUser); } catch { return; }
  if (!html) return;
  tree.innerHTML = html;
  // The snapshot marks the previous page's category; mark this page's instead.
  for (const link of tree.querySelectorAll("[aria-current]")) link.removeAttribute("aria-current");
  const selected = navigation.dataset.categorySelected;
  if (!selected) return;
  const link = [...tree.querySelectorAll("a[data-category-drop-id]")].find((item) => item.dataset.categoryDropId === selected);
  if (!link) return;
  link.setAttribute("aria-current", "page");
  navigation.open = true;
  for (let node = link.parentElement; node && node !== tree; node = node.parentElement) if (node.tagName === "DETAILS") node.open = true;
})();
