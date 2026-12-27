import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { startServer } from "../src/server.js";
import { createArtifact, updateArtifact } from "../src/lib/storage.js";

test("the artifact page carries an inert floating bar with the header actions", async () => {
  const home = await mkdtemp(path.join(tmpdir(), "artifacty-dock-"));
  const app = await startServer({ home, port: 0 });
  try {
    const single = await createArtifact(app.store, { title: "Single <version>", content: "# One", format: "markdown", sourceAgent: "test" });
    const page = await (await fetch(`${app.url}/artifacts/${single.id}`)).text();
    const dock = /<div class="artifact-dock" data-artifact-dock aria-hidden="true" inert>([\s\S]*?)\n      <\/div>/.exec(page)?.[1];
    assert.ok(dock, "the bar starts hidden and inert");
    assert.match(dock, /data-dock-top title="Single &lt;version&gt;">Single &lt;version&gt;<\/button>/);
    assert.match(dock, /class="artifact-dock-actions">[\s\S]*data-menu[\s\S]*class="is-primary" href="\/artifacts\/[^"]+\/edit\?version=1"/);
    assert.doesNotMatch(dock, /artifact-dock-versions/, "one version needs no switcher");

    await updateArtifact(app.store, single.id, { content: "# Two" });
    const twoVersions = await (await fetch(`${app.url}/artifacts/${single.id}`)).text();
    assert.match(twoVersions, /<nav class="version-strip artifact-dock-versions" aria-label="[^"]+"><a class="version active" href="[^"]+version=2" aria-current="page">v2<\/a><a class="version" href="[^"]+version=1">v1<\/a><\/nav>/, "newest version first");
    assert.match(twoVersions, /@property --sidebar-w \{ syntax: "<length>"; inherits: true; initial-value: 228px; \}/);
    assert.match(twoVersions, /:root\[data-sidebar-motion\] \{ transition: --sidebar-w/);
    assert.match(twoVersions, /prefers-reduced-motion: reduce\) \{ \.artifact-dock-bar/);
    assert.match(twoVersions, /@media \(max-width: 720px\) \{ \.artifact-dock \{ display: none; \} \}/, "phones keep the page header");
  } finally {
    await app.close();
    await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test("many versions stay on one scrolling row, newest first", async () => {
  const home = await mkdtemp(path.join(tmpdir(), "artifacty-many-versions-"));
  const app = await startServer({ home, port: 0 });
  try {
    const artifact = await createArtifact(app.store, { title: "Many", content: "v1", format: "text", sourceAgent: "test" });
    for (let index = 2; index <= 30; index += 1) await updateArtifact(app.store, artifact.id, { content: `v${index}` });
    const page = await (await fetch(`${app.url}/artifacts/${artifact.id}?version=12`)).text();
    const strip = /<nav class="version-strip artifact-dock-versions"[^>]*>([\s\S]*?)<\/nav>/.exec(page)?.[1];
    const order = [...strip.matchAll(/>v(\d+)<\/a>/g)].map((match) => Number(match[1]));
    assert.deepEqual(order, Array.from({ length: 30 }, (_, index) => 30 - index));
    assert.match(strip, /class="version active" href="[^"]+version=12" aria-current="page"/);
    assert.match(page, /\.version-strip \{\s*display: inline-flex;\s*flex-wrap: nowrap;[\s\S]*?overflow-x: auto;/);
    assert.match(page, /\.artifact-dock \.artifact-dock-versions \{ flex: 0 1 auto; min-width: 72px; max-width: 360px;/);
  } finally {
    await app.close();
    await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test("the artifact list carries a floating bar with search, category, Import, and New", async () => {
  const home = await mkdtemp(path.join(tmpdir(), "artifacty-list-dock-"));
  const app = await startServer({ home, port: 0 });
  try {
    await createArtifact(app.store, { title: "One", content: "# One", format: "markdown", sourceAgent: "test" });
    const page = await (await fetch(`${app.url}/?q=%3Cx%3E`)).text();
    const dock = /<div class="artifact-dock dashboard-dock" data-artifact-dock data-dock-after="\.filter-form \.dashboard-search-row" aria-hidden="true" inert>([\s\S]*?)\n          <\/div>/.exec(page)?.[1];
    assert.ok(dock, "the list bar starts hidden and inert and docks after the search row");
    assert.match(dock, /<input type="search" data-dock-search value="&lt;x&gt;"/, "the bar shows the current query, escaped");
    assert.doesNotMatch(dock, /name="q"/, "the bar's field is not a second form field");
    assert.match(dock, /data-dock-category/);
    assert.match(dock, /href="\/import[^"]*">[^<]+<\/a><a class="is-primary" href="\/new/);
  } finally {
    await app.close();
    await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
