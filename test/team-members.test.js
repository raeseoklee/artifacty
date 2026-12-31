import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  applyBulk, choseong, displayName, matchesPerson, moveActiveIndex, normalizeSearchText, pendingMembership, rangeToggle,
  sameMembers, selectAllState, sortPeople, toggleAllShown, visibleSelection
} from "../src/client/team-members.js";
import { TEAM_MEMBER_MESSAGE_KEYS, renderTeamCards } from "../src/lib/team-members-ui.js";
import { renderAdminAccessPage } from "../src/lib/render.js";
import { TRANSLATIONS } from "../src/lib/i18n.js";

const admin = { id: "admin", role: "admin", name: "관리자", email: "admin@example.com" };
const people = [
  admin,
  { id: "u-kim", name: "김민수", email: "minsu@example.com" },
  { id: "u-lee", name: "이서연", email: "seoyeon@example.com" },
  { id: "u-park", name: "박 지훈", email: "jihoon@example.com" },
  { id: "u-ada", name: "Ada Lovelace", email: "ada@example.com" },
  { id: "u-mail", name: "", email: "solo@example.com" },
  { id: "u-off", name: "Inactive Person", email: "off@example.com", active: false }
];

test("pendingMembership reports added and removed ids in source order", () => {
  assert.deepEqual(pendingMembership(["a", "b", "c"], ["c", "d", "a", "e"]), { added: ["d", "e"], removed: ["b"] });
  assert.deepEqual(pendingMembership(new Set(["a"]), new Set(["a"])), { added: [], removed: [] });
  assert.deepEqual(pendingMembership([], ["김민수"]), { added: ["김민수"], removed: [] });
  assert.deepEqual(pendingMembership(["x", "x"], []), { added: [], removed: ["x"] }, "duplicates collapse");
  assert.equal(sameMembers(["a", "b"], ["b", "a"]), true);
  assert.equal(sameMembers(["a"], ["a", "b"]), false);
});

test("search matches name or email substrings, Korean spacing, initial consonants, and decomposed input", () => {
  const kim = people[1];
  const park = people[3];
  for (const query of ["", "  ", "김", "민수", "김민수", "MINSU", "example.com", "ㄱㅁㅅ", "ㅁㅅ", "김ㅁ", "김 민수"]) {
    assert.equal(matchesPerson(kim, query), true, query);
  }
  for (const query of ["이서", "ㅇㅅ", "ㄱㅅ", "seoyeon", "김민수x"]) assert.equal(matchesPerson(kim, query), false, query);
  assert.equal(matchesPerson(park, "박지훈"), true, "a space in the name is optional");
  assert.equal(matchesPerson(park, "ㅂㅈㅎ"), true);
  assert.equal(matchesPerson(kim, "김민수".normalize("NFD")), true, "macOS decomposed input matches");
  assert.equal(matchesPerson({ name: "김민수".normalize("NFD"), email: "" }, "민수"), true, "decomposed stored names match");
  assert.equal(matchesPerson(people[4], "love"), true);
  assert.equal(matchesPerson(people[5], "solo"), true, "a person with only an email is searchable");
  assert.equal(normalizeSearchText("  Ada \n LOVELACE "), "ada lovelace");
  assert.equal(choseong("김민수 Kim"), "ㄱㅁㅅ Kim");
});

test("people sort by name for the locale, with email as the tie breaker", () => {
  const sorted = sortPeople(people.slice(1, 6), "ko").map(displayName);
  assert.deepEqual(sorted, ["김민수", "박 지훈", "이서연", "Ada Lovelace", "solo@example.com"].sort((a, b) => new Intl.Collator("ko", { sensitivity: "base", numeric: true }).compare(a, b)));
  assert.ok(sorted.indexOf("김민수") < sorted.indexOf("박 지훈") && sorted.indexOf("박 지훈") < sorted.indexOf("이서연"), "Korean names follow 가나다 order");
  const twins = sortPeople([{ id: "2", name: "Sam", email: "z@example.com" }, { id: "1", name: "sam", email: "a@example.com" }], "en");
  assert.deepEqual(twins.map((person) => person.id), ["1", "2"]);
  assert.equal(displayName({ id: "only-id" }), "only-id");
});

test("select all shown respects the filter and toggles only shown rows", () => {
  const all = people.slice(0, 6);
  const shown = all.filter((person) => matchesPerson(person, "ㄱ")).map((person) => person.id);
  assert.deepEqual(shown, ["admin", "u-kim"], "관리자 and 김민수 start with ㄱ");
  let selected = new Set(["u-ada"]);
  assert.equal(selectAllState(selected, shown), "none");
  selected = toggleAllShown(selected, shown);
  assert.deepEqual([...selected].sort(), ["admin", "u-ada", "u-kim"], "hidden selections stay; the signed-in admin is selectable");
  assert.equal(selectAllState(selected, shown), "all");
  assert.deepEqual(visibleSelection(selected, shown), ["admin", "u-kim"], "bulk actions count only shown rows");
  selected = toggleAllShown(selected, shown);
  assert.deepEqual([...selected], ["u-ada"]);
  assert.equal(selectAllState(new Set(["u-kim"]), shown), "some");
  assert.equal(selectAllState(new Set(), []), "none");
});

test("shift-click range selection checks or clears the rows between the anchor and the target", () => {
  const order = ["a", "b", "c", "d", "e"];
  assert.deepEqual([...rangeToggle(order, new Set(["a"]), "a", "d", true)].sort(), ["a", "b", "c", "d"]);
  assert.deepEqual([...rangeToggle(order, new Set(["e"]), "d", "b", true)].sort(), ["b", "c", "d", "e"], "ranges work upwards");
  assert.deepEqual([...rangeToggle(order, new Set(order), "b", "d", false)].sort(), ["a", "e"]);
  assert.deepEqual([...rangeToggle(order, new Set(["a"]), "gone", "c", true)].sort(), ["a", "c"], "a filtered-out anchor selects only the target");
  assert.deepEqual([...rangeToggle(order, new Set(["c"]), null, "c", false)], []);
});

test("bulk add and remove stage changes that the pending summary reports", () => {
  const original = ["admin", "u-kim", "u-lee"];
  let next = applyBulk(original, ["u-ada", "u-park", "u-kim"], "add");
  assert.deepEqual(pendingMembership(original, next), { added: ["u-ada", "u-park"], removed: [] });
  next = applyBulk(next, ["admin", "u-lee", "u-park"], "remove");
  assert.deepEqual(pendingMembership(original, next), { added: ["u-ada"], removed: ["admin", "u-lee"] }, "removing a staged addition undoes it");
  assert.deepEqual(applyBulk(next, [], "add"), next);
});

test("keyboard movement clamps to the result list", () => {
  assert.equal(moveActiveIndex(-1, 1, 3), 0);
  assert.equal(moveActiveIndex(-1, -1, 3), 2);
  assert.equal(moveActiveIndex(2, 1, 3), 2);
  assert.equal(moveActiveIndex(0, -1, 3), 0);
  assert.equal(moveActiveIndex(1, 1, 0), -1);
});

test("team cards show the count, keep the no-JS checkbox form, and escape names and emails", () => {
  const users = [...people, { id: 'u"x', name: "<img src=x onerror=alert(1)>", email: "<b>@example.com" }];
  const teams = [{ id: "team/1", name: "<b>연구소</b>", memberIds: ["u-kim", "u-ada", "admin", 'u"x', "u-off"] }];
  const html = renderAdminAccessPage({ baseUrl: "http://localhost", user: admin, mode: "private", users, teams });
  assert.match(html, /<details class="team-card" data-team-card data-team-id="team\/1"[^>]* open>/, "a single team opens by default");
  assert.match(html, /<span class="team-card-name">&lt;b&gt;연구소&lt;\/b&gt;<\/span>/);
  assert.match(html, /data-team-count>4 members</, "only active members are counted");
  assert.match(html, /This team also includes 1 inactive account/);
  assert.match(html, /action="\/admin\/teams\/team%2F1\/members" autocomplete="off" data-team-form><input type="hidden" name="lang" value="en">/);
  assert.match(html, /name="userIds" value="u-kim" checked/);
  assert.match(html, /name="userIds" value="u&quot;x" checked/);
  assert.match(html, /name="userIds" value="u-lee" class=/, "non-members stay unchecked in the fallback");
  assert.doesNotMatch(html, /value="u-off"/, "inactive accounts are not offered");
  assert.match(html, /data-team-fallback-save>Save members</);
  assert.match(html, /관리자 \(admin@example\.com\) \(you\)/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt; \(&lt;b&gt;@example\.com\)/);
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /<script type="module" src="\/assets\/team-members\.js\?v=[\d.]+"><\/script>/);
  const directory = JSON.parse(/<script type="application\/json" id="team-directory">([^]*?)<\/script>/.exec(html)[1]);
  assert.equal(directory.currentUserId, "admin");
  assert.equal(directory.users.some((person) => person.id === "u-off"), false);
  assert.equal(directory.users.find((person) => person.id === 'u"x').name, "<img src=x onerror=alert(1)>");
  assert.doesNotMatch(/id="team-directory">([^]*?)<\/script>/.exec(html)[1], /</, "the JSON island cannot close its script element");
  // Members come first in the fallback list, then everyone else, each by name.
  const fallback = /data-team-fallback>([^]*?)<\/fieldset>/.exec(html)[1];
  const order = [...fallback.matchAll(/value="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(order.slice(0, 4).sort(), ["admin", "u&quot;x", "u-ada", "u-kim"].sort());
  assert.ok(order.indexOf("u-lee") > 3 && order.indexOf("u-park") > 3);
});

test("team cards collapse when there are three or more teams and render empty states", () => {
  const view = { locale: "en", text: (key, params) => TRANSLATIONS.en[key].replace(/\{(\w+)\}/g, (_, name) => params?.[name] ?? ""), raw: (key) => TRANSLATIONS.en[key] };
  const many = renderTeamCards({ view, users: people, teams: [{ id: "a", name: "A", memberIds: [] }, { id: "b", name: "B", memberIds: ["u-kim"] }, { id: "c", name: "C", memberIds: [] }] });
  assert.doesNotMatch(many, /data-team-card[^>]* open>/);
  assert.match(many, /data-team-count>0 members</);
  assert.match(many, /data-team-count>1 member</);
  assert.match(renderTeamCards({ view, users: people, teams: [] }), /No teams yet\./);
  assert.match(renderTeamCards({ view, users: [], teams: [{ id: "a", name: "A", memberIds: [] }] }), /No users available\./);
});

test("team strings exist in English and Korean, and the Korean page is localized", () => {
  for (const key of [...TEAM_MEMBER_MESSAGE_KEYS, "team.unsaved", "team.inactiveNote", "team.inactiveNoteOne"]) {
    assert.ok(TRANSLATIONS.en[key], `en ${key}`);
    assert.ok(TRANSLATIONS.ko[key], `ko ${key}`);
  }
  const korean = renderAdminAccessPage({ baseUrl: "http://localhost", user: admin, mode: "private", users: people, teams: [{ id: "t", name: "연구소", memberIds: ["u-kim", "u-lee"] }], locale: "ko" });
  assert.match(korean, /data-team-count>구성원 2명</);
  assert.match(korean, /구성원 저장/);
  assert.match(korean, /\(나\)/);
  const directory = JSON.parse(/id="team-directory">([^]*?)<\/script>/.exec(korean)[1]);
  assert.equal(directory.locale, "ko");
  assert.equal(directory.messages["team.save"], "변경 사항 저장");
  assert.equal(directory.messages["team.remove"], "{name} 제거", "placeholders stay for the browser to fill");
});

test("the team editor script is served and the membership form endpoint is unchanged", async () => {
  const home = await mkdtemp(path.join(tmpdir(), "artifacty-team-members-"));
  const { startServer } = await import("../src/server.js");
  const { createUser, createSession, createTeam, listTeams } = await import("../src/lib/storage.js");
  const app = await startServer({ home, port: 0 });
  try {
    const store = app.store;
    const owner = await createUser(store, { email: "admin@example.com", name: "관리자", password: "correct horse battery staple", role: "admin" });
    const member = await createUser(store, { email: "kim@example.com", name: "김민수", password: "correct horse battery staple", role: "user" });
    const session = await createSession(store, owner.id);
    const team = await createTeam(store, { name: "연구소" }, { access: { admin: true, userId: owner.id, role: "admin" } });
    const script = await fetch(`${app.url}/assets/team-members.js`);
    assert.equal(script.status, 200);
    assert.match(script.headers.get("content-type"), /javascript/);
    assert.match(await script.text(), /export function pendingMembership/);
    const cookie = `artifacty_session=${session.token}`;
    const page = await (await fetch(`${app.url}/admin/access`, { headers: { cookie } })).text();
    assert.match(page, /data-team-count>0 members</);
    const saved = await fetch(`${app.url}/admin/teams/${team.id}/members`, {
      method: "POST", redirect: "manual",
      headers: { cookie, origin: app.url, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams([["lang", "en"], ["userIds", owner.id], ["userIds", member.id]])
    });
    assert.equal(saved.status, 303);
    assert.deepEqual((await listTeams(store)).find((item) => item.id === team.id).memberIds.sort(), [owner.id, member.id].sort());
    const reloaded = await (await fetch(`${app.url}/admin/access`, { headers: { cookie } })).text();
    assert.match(reloaded, /data-team-count>2 members</);
  } finally {
    await app.close();
    await rm(home, { recursive: true, force: true });
  }
});
