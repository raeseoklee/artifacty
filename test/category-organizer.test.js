import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  applyMembershipChanges, categoryForest, dragModifierLabel, dropOperation, isMacPlatform, membershipBatches,
  membershipChanges, normalizeDragDefault, summarizeMembershipResults
} from "../src/client/categories.js";
import { organizerDropOperation, organizerQuery, rangeSelection } from "../src/client/category-organizer.js";
import { CATEGORY_ORGANIZER_MESSAGE_KEYS } from "../src/lib/category-organizer-ui.js";
import { renderCategoryNavigation } from "../src/lib/category-ui.js";
import { renderAccountPage, renderCategoryOrganizerPage } from "../src/lib/render.js";
import { createI18n, TRANSLATIONS } from "../src/lib/i18n.js";

const MAC = "MacIntel";
const WINDOWS = "Win32";
const LINUX = "Linux x86_64";

test("platform detection recognises Apple platforms only", () => {
  for (const platform of ["MacIntel", "macOS", "iPhone", "iPad"]) assert.equal(isMacPlatform(platform), true, platform);
  for (const platform of ["Win32", "Windows", "Linux x86_64", "Chrome OS", "", undefined]) assert.equal(isMacPlatform(platform), false, String(platform));
  assert.equal(dragModifierLabel(MAC), "⌥");
  assert.equal(dragModifierLabel(WINDOWS), "Ctrl");
  assert.equal(normalizeDragDefault("copy"), "copy");
  assert.equal(normalizeDragDefault("anything"), "move");
  assert.equal(normalizeDragDefault(undefined), "move");
});

test("drop operation follows the default and inverts it with Option on macOS and Ctrl elsewhere", () => {
  assert.equal(dropOperation({ defaultOperation: "move", platform: MAC }), "move");
  assert.equal(dropOperation({ defaultOperation: "move", altKey: true, platform: MAC }), "copy");
  assert.equal(dropOperation({ defaultOperation: "move", ctrlKey: true, platform: MAC }), "move", "Ctrl on macOS is not the copy modifier");
  assert.equal(dropOperation({ defaultOperation: "copy", altKey: true, platform: MAC }), "move");
  assert.equal(dropOperation({ defaultOperation: "move", platform: WINDOWS }), "move");
  assert.equal(dropOperation({ defaultOperation: "move", ctrlKey: true, platform: WINDOWS }), "copy");
  assert.equal(dropOperation({ defaultOperation: "move", altKey: true, platform: WINDOWS }), "move", "Alt on Windows is not the copy modifier");
  assert.equal(dropOperation({ defaultOperation: "copy", ctrlKey: true, platform: WINDOWS }), "move");
  assert.equal(dropOperation({ defaultOperation: "copy", platform: LINUX }), "copy");
  assert.equal(dropOperation({ defaultOperation: "copy", ctrlKey: true, platform: LINUX }), "move");
  assert.equal(dropOperation({ platform: WINDOWS }), "move", "a missing preference means move");
});

test("membership changes describe add, copy, move and remove", () => {
  const base = { sourceCategoryId: "src", targetCategoryId: "dst", artifactIds: ["a", "b", "a", ""] };
  const added = [{ categoryId: "dst", artifactId: "a", present: true }, { categoryId: "dst", artifactId: "b", present: true }];
  assert.deepEqual(membershipChanges({ ...base, operation: "add" }), added);
  assert.deepEqual(membershipChanges({ ...base, operation: "copy" }), added);
  assert.deepEqual(membershipChanges({ ...base, operation: "move" }), [
    { categoryId: "src", artifactId: "a", present: false }, { categoryId: "dst", artifactId: "a", present: true },
    { categoryId: "src", artifactId: "b", present: false }, { categoryId: "dst", artifactId: "b", present: true }
  ]);
  assert.deepEqual(membershipChanges({ ...base, operation: "remove" }), [{ categoryId: "src", artifactId: "a", present: false }, { categoryId: "src", artifactId: "b", present: false }]);
  assert.deepEqual(membershipChanges({ ...base, operation: "move", targetCategoryId: "src" }), [], "moving into the source changes nothing");
  assert.deepEqual(membershipChanges({ ...base, operation: "move", sourceCategoryId: null }), []);
  assert.deepEqual(membershipChanges({ ...base, operation: "add", targetCategoryId: "" }), []);
  assert.equal(membershipChanges({ ...base, operation: "add", artifactIds: Array.from({ length: 150 }, (_, i) => `id${i}`) }).length, 100);
  assert.throws(() => membershipChanges({ ...base, operation: "delete" }), TypeError);
});

test("membership batches respect the request limit and keep each artifact's changes together", () => {
  const ids = Array.from({ length: 100 }, (_, i) => `id${i}`);
  const changes = membershipChanges({ operation: "move", sourceCategoryId: "s", targetCategoryId: "t", artifactIds: ids });
  assert.equal(changes.length, 200);
  const batches = membershipBatches(changes);
  assert.deepEqual(batches.map(batch => batch.length), [200], "a 100-artifact move is one all-or-nothing request");
  for (const batch of membershipBatches(changes, 100)) {
    const counts = new Map();
    for (const change of batch) counts.set(change.artifactId, (counts.get(change.artifactId) || 0) + 1);
    assert.ok([...counts.values()].every(count => count === 2), "a move is never split across requests");
  }
  assert.deepEqual(membershipBatches(changes.slice(0, 3), 2).map(batch => batch.length), [2, 1]);
  assert.deepEqual(membershipBatches([]), []);
});

test("applying membership changes posts JSON batches, collects undo and stops at the first failure", async () => {
  const calls = [];
  const ids = Array.from({ length: 60 }, (_, i) => `id${i}`);
  const changes = membershipChanges({ operation: "move", sourceCategoryId: "s", targetCategoryId: "t", artifactIds: ids });
  const ok = async (url, options) => {
    calls.push({ url, options });
    const body = JSON.parse(options.body);
    return { ok: true, json: async () => ({ results: body.changes.map(change => ({ ...change, changed: true })), undo: body.changes.map(change => ({ ...change, present: !change.present })) }) };
  };
  assert.equal((await applyMembershipChanges(ok, changes)).results.length, 120);
  assert.equal(calls.length, 1, "120 changes fit one request");
  calls.length = 0;
  const outcome = await applyMembershipChanges(ok, changes, 100);
  assert.equal(calls.length, 2);
  for (const { url, options } of calls) {
    assert.equal(url, "/api/category-memberships");
    assert.equal(options.method, "POST");
    assert.equal(options.credentials, "same-origin");
    assert.equal(options.headers["content-type"], "application/json");
    assert.ok(JSON.parse(options.body).changes.length <= 100);
  }
  assert.equal(outcome.results.length, 120);
  assert.equal(outcome.undo.length, 120);
  assert.equal(outcome.error, null);

  let count = 0;
  const failing = async (url, options) => {
    count += 1;
    if (count === 2) return { ok: false, statusText: "Bad Request", json: async () => ({ error: "Category not found" }) };
    return ok(url, options);
  };
  const partial = await applyMembershipChanges(failing, changes, 100);
  assert.equal(partial.error.message, "Category not found");
  assert.equal(partial.results.length, 100, "the successful first request stays reported");
  assert.equal(partial.undo.length, 100);
  const network = await applyMembershipChanges(async () => { throw new Error("offline"); }, changes.slice(0, 2));
  assert.equal(network.error.message, "offline");
  assert.deepEqual(network.results, []);
});

test("membership summaries count only real changes", () => {
  const results = [
    { categoryId: "s", artifactId: "a", present: false, changed: true }, { categoryId: "t", artifactId: "a", present: true, changed: true },
    { categoryId: "s", artifactId: "b", present: false, changed: true }, { categoryId: "t", artifactId: "b", present: true, changed: false },
    { categoryId: "s", artifactId: "c", present: false, changed: false }, { categoryId: "t", artifactId: "c", present: true, changed: false }
  ];
  assert.deepEqual(summarizeMembershipResults(results, { sourceCategoryId: "s", targetCategoryId: "t" }), { added: ["a"], removed: ["a", "b"], moved: ["a", "b"], unchanged: ["c"] });
  assert.deepEqual(summarizeMembershipResults([], {}), { added: [], removed: [], moved: [], unchanged: [] });
});

test("category forest groups personal and team trees and survives cycles", () => {
  const forest = categoryForest([
    { id: "r", name: "Research", scope: "personal", parentId: null },
    { id: "s", name: "Sources", scope: "personal", parentId: "r" },
    { id: "x", name: "Loop A", scope: "personal", parentId: "y" },
    { id: "y", name: "Loop B", scope: "personal", parentId: "x" },
    { id: "t1", name: "Docs", scope: "team", teamId: "team", teamName: "Docs team", parentId: null },
    { id: "t2", name: "Specs", scope: "team", teamId: "team", teamName: "Docs team", parentId: "t1" }
  ]);
  assert.deepEqual(forest.personal.map(node => node.category.id), ["r", "x"]);
  assert.deepEqual(forest.personal[0].children.map(node => node.category.id), ["s"]);
  assert.deepEqual(forest.personal[1].children.map(node => node.category.id), ["y"]);
  assert.deepEqual(forest.teams.map(team => [team.teamId, team.teamName, team.nodes[0].children[0].category.id]), [["team", "Docs team", "t2"]]);
  assert.deepEqual(categoryForest(null), { personal: [], teams: [] });
});

test("organizer drops add from the list, move or copy between categories and remove onto the list", () => {
  const base = { defaultOperation: "move", platform: WINDOWS };
  assert.equal(organizerDropOperation({ ...base, source: "list", target: "c" }), "add");
  assert.equal(organizerDropOperation({ ...base, source: "list", target: "c", ctrlKey: true }), "add", "the list never moves");
  assert.equal(organizerDropOperation({ ...base, source: "a", target: "b" }), "move");
  assert.equal(organizerDropOperation({ ...base, source: "a", target: "b", ctrlKey: true }), "copy");
  assert.equal(organizerDropOperation({ ...base, platform: MAC, source: "a", target: "b", altKey: true }), "copy");
  assert.equal(organizerDropOperation({ ...base, source: "a", target: "b", sourceWritable: false }), "copy", "a read-only source can only be copied from");
  assert.equal(organizerDropOperation({ ...base, source: "a", target: "b", targetWritable: false }), null);
  assert.equal(organizerDropOperation({ ...base, source: "a", target: "a" }), null);
  assert.equal(organizerDropOperation({ ...base, source: "a", target: "list" }), "remove");
  assert.equal(organizerDropOperation({ ...base, source: "a", target: "list", sourceWritable: false }), null);
  assert.equal(organizerDropOperation({ ...base, source: "list", target: "list" }), null);
});

test("range selection extends from the anchor and enforces the action limit", () => {
  const order = ["a", "b", "c", "d", "e"];
  assert.deepEqual([...rangeSelection(order, new Set(["a"]), "b", "d")], ["a", "b", "c", "d"]);
  assert.deepEqual([...rangeSelection(order, new Set(), "d", "b")].sort(), ["b", "c", "d"]);
  assert.equal(rangeSelection(order, new Set(), "a", "e", 3), null);
  assert.equal(rangeSelection(order, new Set(), "missing", "e"), null);
});

test("organizer queries page the list and a category separately", () => {
  assert.equal(organizerQuery({ query: "  plan ", uncategorized: true, offset: 50 }), "/api/category-artifacts?query=plan&uncategorized=true&offset=50&limit=50");
  assert.equal(organizerQuery({ query: "", uncategorized: false }), "/api/category-artifacts?offset=0&limit=50");
  assert.equal(organizerQuery({ categoryId: "a/b", query: "ignored", uncategorized: true, offset: -5 }), "/api/category-artifacts?categoryId=a%2Fb&offset=0&limit=50");
});

const NEW_KEYS = Object.keys(TRANSLATIONS.en).filter(key => key.startsWith("organizer.") || key.startsWith("preferences.") ||
  ["category.organize", "category.moved", "category.copied", "category.moveHint", "category.copyHint", "category.copyOnlyHint", "category.changeUndone"].includes(key));

test("organizer, preference and drag strings exist in English and Korean", () => {
  assert.ok(NEW_KEYS.length > 60);
  for (const key of [...NEW_KEYS, ...CATEGORY_ORGANIZER_MESSAGE_KEYS]) {
    for (const locale of ["en", "ko"]) {
      assert.equal(typeof TRANSLATIONS[locale][key], "string", `${key} is missing in ${locale}`);
      assert.ok(TRANSLATIONS[locale][key].length > 0);
    }
  }
  const identical = NEW_KEYS.filter(key => TRANSLATIONS.en[key] === TRANSLATIONS.ko[key] && key !== "organizer.nodeLabel");
  assert.deepEqual(identical, []);
  for (const key of NEW_KEYS) {
    const placeholders = locale => [...TRANSLATIONS[locale][key].matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();
    assert.deepEqual(placeholders("ko"), placeholders("en"), `${key} keeps the same placeholders`);
  }
});

test("organizer page renders both panes, entry links and client messages in each locale", () => {
  const user = { id: "u1", name: "Owner<script>", email: "o@example.test", role: "user" };
  for (const locale of ["en", "ko"]) {
    const html = renderCategoryOrganizerPage({ user, locale, currentPath: `/categories/organize${locale === "ko" ? "?lang=ko" : ""}` });
    const t = createI18n(locale);
    assert.match(html, /data-category-organizer/);
    assert.match(html, /<script type="module" src="\/assets\/category-organizer\.js\?v=[\d.]+"><\/script>/);
    assert.match(html, /<script type="module" src="\/assets\/categories\.js\?v=[\d.]+"><\/script>/);
    assert.ok(html.includes(t.t("organizer.title")));
    assert.ok(html.includes(t.t("organizer.uncategorizedOnly")));
    assert.match(html, /name="uncategorized" class="form-check-input" checked/);
    assert.match(html, /data-organizer-list="list"/);
    assert.match(html, /data-organizer-tree/);
    assert.match(html, /data-organizer-undo hidden/);
    assert.match(html, /role="status" aria-live="polite"/);
    assert.ok(!html.includes("Owner<script>"), "user names are escaped");
    const suffix = locale === "ko" ? "?lang=ko" : "";
    assert.ok(html.includes(`href="/categories${suffix}"`), "links to category management");
    assert.ok(html.includes(`href="/categories/organize${suffix}"`), "the sidebar links to the organizer");
    assert.ok(html.includes(`data-artifact-href="/artifacts/__ARTIFACT_ID__${suffix}"`));
    const messages = JSON.parse(html.match(/id="category-organizer-messages">([^<]*)<\/script>/)[1]);
    for (const key of CATEGORY_ORGANIZER_MESSAGE_KEYS) {
      assert.equal(typeof messages[key], "string");
      assert.notEqual(messages[key], key, `${key} is translated in ${locale}`);
    }
    assert.match(messages["organizer.hintMove"], /\{name\}.*\{key\}|\{key\}.*\{name\}/, "placeholders stay for the client");
  }
});

test("category navigation links to the organizer and carries the move and copy messages", () => {
  const t = createI18n("en");
  const view = { currentPath: "/?categoryId=c", raw: (key, params) => t.t(key, params), text: key => t.t(key), href: value => value };
  const html = renderCategoryNavigation({ user: { id: "u" }, view });
  assert.match(html, /href="\/categories\/organize">Organize artifacts</);
  const messages = JSON.parse(html.match(/data-category-messages="([^"]*)"/)[1].replaceAll("&quot;", '"').replaceAll("&amp;", "&").replaceAll("&#39;", "'"));
  assert.equal(messages.moveHint, "Move to {name} · hold {key} to copy");
  assert.equal(messages.moved, "Moved {count} to {name}.");
  assert.equal(messages.changeUndone, "Category change undone.");
});

test("account page offers the drag default as a localized preference form", () => {
  const user = { id: "u", name: "Owner", email: "owner@example.test", role: "user" };
  const html = renderAccountPage({ baseUrl: "http://127.0.0.1", user, locale: "en" });
  const form = html.match(/<form class="editor-form account-preferences-form"[\s\S]*?<\/form>/)[0];
  assert.match(form, /method="post" action="\/account\/preferences"/);
  assert.match(form, /<input type="hidden" name="lang" value="en">/);
  assert.match(form, /name="categoryDragDefault" value="move" checked/, "move is the default");
  assert.doesNotMatch(form, /value="copy" checked/);
  assert.match(form, /Option \(⌥\) on macOS, or Ctrl on Windows and Linux/);
  assert.match(html, /id="preferences"/);
  const copy = renderAccountPage({ baseUrl: "http://127.0.0.1", user, preferences: { categoryDragDefault: "copy" }, locale: "ko" });
  assert.match(copy, /name="categoryDragDefault" value="copy" checked/);
  assert.match(copy, /<input type="hidden" name="lang" value="ko">/);
  assert.ok(copy.includes(createI18n("ko").t("preferences.title")));
  const invalid = renderAccountPage({ baseUrl: "http://127.0.0.1", user, preferences: { categoryDragDefault: "<x>" } });
  assert.match(invalid, /value="move" checked/);
});

test("the organizer page requires sign-in and its module is served", async (t) => {
  const { startServer } = await import("../src/server.js");
  const { createSession, createUser, awaitEmbeddingIndexing } = await import("../src/lib/storage.js");
  const home = await mkdtemp(path.join(tmpdir(), "artifacty-category-organizer-page-"));
  const app = await startServer({ home, port: 0 });
  t.after(async () => { await awaitEmbeddingIndexing(); await app.close(); await rm(home, { recursive: true, force: true }); });
  const user = await createUser(app.store, { name: "Owner", email: "owner@example.test", password: "test-password-123", role: "user" });
  const cookie = `artifacty_session=${(await createSession(app.store, user.id)).token}`;
  const anonymous = await fetch(`${app.url}/categories/organize`, { redirect: "manual" });
  assert.equal(anonymous.status, 303);
  assert.match(anonymous.headers.get("location"), /^\/login/);
  const page = await fetch(`${app.url}/categories/organize?lang=ko`, { headers: { cookie }, redirect: "manual" });
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.ok(html.includes(createI18n("ko").t("organizer.title")));
  const script = await fetch(`${app.url}/assets/category-organizer.js`);
  assert.equal(script.status, 200);
  assert.match(script.headers.get("content-type"), /javascript/);
  assert.match(await script.text(), /export function enhanceCategoryOrganizer/);
});
