import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isMainModule } from "../src/lib/entrypoint.js";

const MCP_SERVER = fileURLToPath(new URL("../src/mcp-server.js", import.meta.url));

test("a script started through a symbolic link, as npm installs commands, is the main module", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "artifacty entry ünï-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const real = path.join(dir, "real dir", "server.js");
  await mkdir(path.dirname(real));
  await writeFile(real, "");
  const link = path.join(dir, "artifacty-mcp");
  await symlink(real, link);
  const url = pathToFileURL(real).href;
  assert.equal(isMainModule(url, real), true, "direct path with a space and non-ASCII characters");
  assert.equal(isMainModule(url, link), true, "symbolic link");
  assert.equal(isMainModule(url, path.relative(process.cwd(), link)), true, "relative path");
  assert.equal(isMainModule(url, path.join(dir, "other.js")), false, "missing file");
  assert.equal(isMainModule(url, undefined), false, "no script, as in a REPL");
  assert.equal(isMainModule(pathToFileURL(path.join(dir, "elsewhere.js")).href, link), false, "another module");
});

test("artifacty-mcp answers initialize when started through a symbolic link", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "artifacty-mcp-link-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const link = path.join(dir, "artifacty-mcp");
  await symlink(MCP_SERVER, link);
  const child = spawn(process.execPath, [link], { env: { ...process.env, ARTIFACTY_HOME: path.join(dir, "home"), ARTIFACTY_EMBEDDINGS_PROVIDER: "disabled" }, stdio: ["pipe", "pipe", "pipe"] });
  t.after(() => child.kill());
  const reply = await new Promise((resolve, reject) => {
    let buffer = "";
    const timer = setTimeout(() => reject(new Error("no reply from the MCP server")), 15000);
    child.stdout.on("data", (chunk) => {
      buffer += chunk;
      const line = buffer.split("\n").find((item) => item.trim());
      if (line && buffer.includes("\n")) { clearTimeout(timer); resolve(JSON.parse(line)); }
    });
    child.on("exit", (code) => { clearTimeout(timer); reject(new Error(`MCP server exited with ${code} before replying`)); });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "entrypoint-test", version: "1" } } }) + "\n");
  });
  assert.equal(reply.id, 1);
  assert.equal(reply.result.serverInfo.title, "Artifacty");
});
