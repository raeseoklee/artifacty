import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

test("public documentation has matching translations, navigation and discovery metadata", (t) => {
  const out = mkdtempSync(path.join(os.tmpdir(), "artifacty-site-"));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  execFileSync(process.execPath, ["scripts/build-site.mjs", out]);
  const read = (file) => readFileSync(path.join(out, file), "utf8");
  const map = read("sitemap.xml");
  const index = read("llms.txt");
  const base = "https://raeseoklee.github.io/artifacty/";
  assert.equal(map.match(/<loc>/g).length, 8);
  assert.deepEqual(readdirSync(out).sort(), [
    "compare",
    "dashboard.png",
    "diagram.png",
    "examples",
    "index.html",
    "ko",
    "llms.txt",
    "setup",
    "sitemap.xml",
    "style.css",
    "version-diff.png"
  ]);
  for (const prefix of ["", "ko/"]) {
    for (const slug of ["", "examples/", "setup/", "compare/"]) {
      const url = base + prefix + slug;
      const html = read(prefix + slug + "index.html");
      assert.ok(map.includes(`<loc>${url}</loc>`));
      assert.ok(index.includes(`](${url})`));
      assert.ok(html.includes(`rel="canonical" href="${url}"`));
      assert.ok(html.includes(`hreflang="ko" href="${base}ko/${slug}"`));
      assert.ok(html.includes(`hreflang="en" href="${base}${slug}"`));
      const graph = JSON.parse(html.match(/<script type="application\/ld\+json">(.+?)<\/script>/)[1])["@graph"];
      assert.equal(graph[0].url, url);
      assert.equal(graph[0].inLanguage, prefix ? "ko" : "en");
      assert.equal(graph[1]["@type"], "SoftwareApplication");
      if (!slug)
        for (const item of graph[2].mainEntity) {
          assert.ok(html.includes(item.name) && html.includes(item.acceptedAnswer.text));
        }
      for (const [, target] of html.matchAll(/(?:src|href)="\/artifacty\/([^"]*)"/g)) {
        read(!target || target.endsWith("/") ? target + "index.html" : target);
      }
    }
  }
});
