import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";

const text = file => readFileSync(file, "utf8").replaceAll("\r\n", "\n");
const notices = text("THIRD_PARTY_NOTICES.md");

test("Mermaid browser ELK source and locked ELK source are both identified", () => {
  const dir = "node_modules/mermaid/dist/chunks/mermaid.esm.min";
  const chunk = readdirSync(dir).find(name => /^elk-.*\.mjs\.map$/.test(name));
  assert.ok(chunk, "Review the ELK bundle when Mermaid changes");
  const { sources } = JSON.parse(text(dir + "/" + chunk));
  const bundled = sources.join("\n").match(/elkjs@(\d+\.\d+\.\d+)\//)?.[1];
  assert.ok(bundled, "Identify the bundled ELK version before release");
  const locked = JSON.parse(text("package-lock.json")).packages["node_modules/elkjs"].version;
  for (const version of [bundled, locked]) {
    assert.ok(notices.includes("https://github.com/kieler/elkjs/tree/" + version), version);
  }
});

test("preserved license files match the installed distributions", () => {
  for (const [name, source] of Object.entries({
    mermaid: "mermaid/LICENSE",
    elkjs: "elkjs/LICENSE.md",
    "tokenizers-js": "@huggingface/tokenizers/LICENSE",
    pg: "pg/LICENSE"
  })) {
    assert.equal(text("licenses/" + name + "-LICENSE.txt"), text("node_modules/" + source), name);
  }
  assert.match(text("node_modules/khroma/license"), /The MIT License/);
});
