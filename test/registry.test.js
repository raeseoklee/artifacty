import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

test("Registry package starts the stdio server via the npm default executable", t => {
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  const server = JSON.parse(readFileSync("server.json", "utf8"));
  const [entry] = server.packages;
  assert.equal(server.name, "io.github.raeseoklee/artifacty");
  assert.equal(pkg.mcpName, server.name);
  assert.equal(server.version, pkg.version);
  assert.equal(entry.identifier, pkg.name);
  assert.equal(entry.version, pkg.version);
  assert.equal(entry.registryType, "npm");
  assert.equal(entry.transport.type, "stdio");
  const home = mkdtempSync(path.join(os.tmpdir(), "artifacty-registry-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const result = spawnSync(process.execPath, [pkg.bin[entry.identifier], ...entry.packageArguments.map(arg => arg.value)], {
    input: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }) + "\n",
    encoding: "utf8", timeout: 15000,
    env: { ...process.env, ARTIFACTY_HOME: home, ARTIFACTY_MCP_MODE: "local", ARTIFACTY_EMBEDDINGS_PROVIDER: "disabled" }
  });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(JSON.parse(result.stdout).result.tools.some(tool => tool.name === "artifacty_list"));
});
