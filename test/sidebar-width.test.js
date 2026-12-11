import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { renderCategoriesPage } from "../src/lib/render.js";
import {
  SIDEBAR_WIDTH_KEY, SIDEBAR_WIDTH_DEFAULT, clampSidebarWidth, parseStoredSidebarWidth, sidebarWidthForKey, enhanceSidebarResize
} from "../src/client/sidebar-width.js";

test("sidebar width clamps to 200-480 px and to 45% of a narrow viewport", () => {
  assert.equal(clampSidebarWidth(100), 200);
  assert.equal(clampSidebarWidth(900), 480);
  assert.equal(clampSidebarWidth(300.4), 300);
  assert.equal(clampSidebarWidth("abc"), SIDEBAR_WIDTH_DEFAULT);
  assert.equal(clampSidebarWidth(480, 1000), 450);
  assert.equal(clampSidebarWidth(300, 300), 200);
});

test("stored sidebar width accepts only integers inside the limits", () => {
  assert.equal(parseStoredSidebarWidth("320"), 320);
  for (const bad of [null, undefined, "", "abc", "199", "481", "250.5", "-300", "1e3", "300px", 300]) assert.equal(parseStoredSidebarWidth(bad), null, String(bad));
});

test("sidebar keys move in 16 px steps and Home and End jump to the limits", () => {
  assert.equal(sidebarWidthForKey("ArrowRight", 228), 244);
  assert.equal(sidebarWidthForKey("ArrowLeft", 228), 212);
  assert.equal(sidebarWidthForKey("ArrowLeft", 205), 200);
  assert.equal(sidebarWidthForKey("Home", 300), 200);
  assert.equal(sidebarWidthForKey("End", 300), 480);
  assert.equal(sidebarWidthForKey("End", 300, 900), 405);
  assert.equal(sidebarWidthForKey("a", 300), null);
});

test("the rendered sidebar has an accessible vertical separator", () => {
  for (const [locale, label] of [["en", "Resize sidebar"], ["ko", "사이드바 너비 조절"]]) {
    const html = renderCategoriesPage({ categories: [], teams: [], user: { id: "u", name: "U" }, locale });
    const tag = html.match(/<div class="sidebar-resize"[^>]*>/)?.[0] || "";
    assert.match(tag, /role="separator"/);
    assert.match(tag, /aria-orientation="vertical"/);
    assert.match(tag, /tabindex="0"/);
    assert.match(tag, /aria-valuemin="200"/);
    assert.match(tag, /aria-valuemax="480"/);
    assert.match(tag, /aria-valuenow="228"/);
    assert.ok(tag.includes(`aria-label="${label}"`), tag);
    assert.match(html, /\/assets\/sidebar-width\.js/);
  }
});

function fakeHandle() {
  const attrs = {}; const listeners = {};
  return { attrs, listeners, classList: { add() {}, remove() {} },
    getAttribute: name => attrs[name], setAttribute(name, value) { attrs[name] = String(value); },
    addEventListener(type, fn) { listeners[type] = fn; }, setPointerCapture() {} };
}
function fakeDocument(handle) {
  const style = {}; const rootAttrs = new Set();
  return { style, documentElement: { style: { setProperty: (n, v) => { style[n] = v; } }, setAttribute: a => rootAttrs.add(a), removeAttribute: a => rootAttrs.delete(a) },
    querySelector: selector => selector === "[data-sidebar-resize]" ? handle : null };
}

test("dragging, keys and double-click resize, persist and reset the sidebar", () => {
  const handle = fakeHandle(); const document = fakeDocument(handle);
  const store = new Map([[SIDEBAR_WIDTH_KEY, "300"]]);
  const storage = { getItem: key => store.get(key) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };
  enhanceSidebarResize(document, storage, () => 1400);
  assert.equal(document.style["--sidebar-width"], "300px");
  assert.equal(handle.attrs["aria-valuenow"], "300");
  handle.listeners.pointerdown({ button: 0, pointerId: 1, clientX: 300, preventDefault() {} });
  handle.listeners.pointermove({ pointerId: 1, clientX: 900 });
  assert.equal(document.style["--sidebar-width"], "480px");
  handle.listeners.pointermove({ pointerId: 1, clientX: 100 });
  assert.equal(document.style["--sidebar-width"], "200px");
  handle.listeners.pointerup({ pointerId: 1 });
  assert.equal(store.get(SIDEBAR_WIDTH_KEY), "200");
  handle.listeners.keydown({ key: "ArrowRight", preventDefault() {} });
  assert.equal(store.get(SIDEBAR_WIDTH_KEY), "216");
  handle.listeners.dblclick();
  assert.equal(document.style["--sidebar-width"], "228px");
  assert.equal(store.has(SIDEBAR_WIDTH_KEY), false);
});

test("invalid or blocked storage falls back to the default width", () => {
  const handle = fakeHandle(); const document = fakeDocument(handle);
  enhanceSidebarResize(document, { getItem: () => "9999", setItem() { throw new Error("blocked"); }, removeItem() { throw new Error("blocked"); } }, () => 1400);
  assert.equal(handle.attrs["aria-valuenow"], "228");
  handle.listeners.keydown({ key: "End", preventDefault() {} });
  assert.equal(handle.attrs["aria-valuenow"], "480");
});

test("the pre-paint script applies a valid saved width and ignores an invalid one", () => {
  const source = readFileSync(new URL("../src/client/sidebar.js", import.meta.url), "utf8");
  const run = stored => {
    const style = {};
    const documentElement = { style: { setProperty: (n, v) => { style[n] = v; } }, setAttribute() {}, removeAttribute() {} };
    const context = { document: { documentElement, querySelectorAll: () => [], addEventListener() {} }, window: { addEventListener() {} },
      localStorage: { getItem: key => key === "artifacty.sidebar-width" ? stored : null }, setTimeout, clearTimeout };
    vm.runInNewContext(source, context);
    return style["--sidebar-width"];
  };
  assert.equal(run("340"), "340px");
  assert.equal(run("12"), undefined);
  assert.equal(run("wide"), undefined);
});
