import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { startServer } from "../src/server.js";
import { APP_VERSION } from "../src/lib/editor-assets.js";

test("only current static URLs are immutable and gzip preserves the original bytes", async t => {
  const home = await mkdtemp(path.join(tmpdir(), "artifacty-assets-"));
  const app = await startServer({ home, port: 0 });
  t.after(async () => {
    await app.close();
    await rm(home, { recursive: true });
  });
  const page = await fetch(app.url + "/new");
  const html = await page.text();
  assert.equal(page.headers.get("cache-control"), "no-store");
  for (const route of ["/assets/ui-controls.css", "/assets/editor.js", "/vendor/npm/codemirror"]) {
    const url = route + "?v=" + APP_VERSION;
    assert.ok(html.includes(url), url);
    const plain = await fetch(app.url + url, { headers: { "accept-encoding": "gzip;q=0" } });
    assert.equal(plain.headers.get("content-encoding"), null);
    const compressed = await fetch(app.url + url, { headers: { "accept-encoding": "gzip" } });
    assert.equal(compressed.headers.get("content-encoding"), "gzip");
    assert.match(compressed.headers.get("cache-control"), /private, max-age=31536000, immutable/);
    assert.match(compressed.headers.get("vary"), /Accept-Encoding/);
    assert.equal(await compressed.text(), await plain.text());
    const stale = await fetch(app.url + route + "?v=old", { method: "HEAD" });
    assert.equal(stale.headers.get("cache-control"), "private, no-cache");
  }
});
