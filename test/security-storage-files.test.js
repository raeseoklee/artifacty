// Regression tests for files that hold an API token: agent MCP configs and
// service definitions are written atomically with owner-only permissions.
import test from "node:test";
import assert from "node:assert/strict";
import { chmod, lstat, mkdir, mkdtemp, readFile, readlink, rm, stat, symlink, writeFile } from "node:fs/promises";
import { existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { installAgent, writeConfigFileAtomic } from "../src/lib/installer.js";
import { createWindowsTaskScript, serviceCommand } from "../src/lib/service.js";

const posix = process.platform !== "win32";
const mode = async (file) => (await stat(file)).mode & 0o777;

async function withDir(prefix, fn) {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  const saved = { token: process.env.ARTIFACTY_API_TOKEN, url: process.env.ARTIFACTY_MCP_URL, home: process.env.ARTIFACTY_HOME };
  delete process.env.ARTIFACTY_API_TOKEN;
  delete process.env.ARTIFACTY_MCP_URL;
  process.env.ARTIFACTY_HOME = path.join(dir, "store");
  try {
    return await fn(dir);
  } finally {
    for (const [key, value] of [["ARTIFACTY_API_TOKEN", saved.token], ["ARTIFACTY_MCP_URL", saved.url], ["ARTIFACTY_HOME", saved.home]]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

test("install writes token-bearing MCP configs with mode 0600 and keeps other content", async () => {
  await withDir("artifacty-sec-install-", async (dir) => {
    const configPath = path.join(dir, ".mcp.json");
    await writeFile(configPath, JSON.stringify({ mcpServers: { other: { command: "x" } }, extra: true }, null, 2));
    await chmod(configPath, 0o644);
    await installAgent("claude", { projectDir: dir, configPath, apiToken: "arty_secret_token" });
    const written = JSON.parse(await readFile(configPath, "utf8"));
    assert.equal(written.mcpServers.artifacty.env.ARTIFACTY_API_TOKEN, "arty_secret_token");
    assert.deepEqual(written.mcpServers.other, { command: "x" });
    assert.equal(written.extra, true);
    if (posix) assert.equal(await mode(configPath), 0o600);
    // No temporary files are left behind.
    assert.deepEqual(readdirSync(dir).filter((name) => name.endsWith(".tmp")), []);

    // Codex TOML in the user's home is handled the same way.
    const codexPath = path.join(dir, "home", ".codex", "config.toml");
    await mkdir(path.dirname(codexPath), { recursive: true });
    await writeFile(codexPath, "[profile]\nname = \"keep\"\n");
    await chmod(codexPath, 0o644);
    await installAgent("codex", { userHome: path.join(dir, "home"), apiToken: "arty_secret_token" });
    const toml = await readFile(codexPath, "utf8");
    assert.match(toml, /\[profile\]\nname = "keep"/);
    assert.match(toml, /ARTIFACTY_API_TOKEN = "arty_secret_token"/);
    if (posix) assert.equal(await mode(codexPath), 0o600);
  });
});

test("an unchanged token-bearing config left readable by an older installer is tightened", { skip: !posix }, async () => {
  await withDir("artifacty-sec-install-tighten-", async (dir) => {
    const configPath = path.join(dir, ".cursor", "mcp.json");
    await installAgent("cursor", { projectDir: dir, apiToken: "arty_secret_token" });
    await chmod(configPath, 0o644);
    const result = await installAgent("cursor", { projectDir: dir, apiToken: "arty_secret_token" });
    assert.equal(result.changed, false);
    assert.equal(await mode(configPath), 0o600);
  });
});

test("a config without a token keeps its existing mode", { skip: !posix }, async () => {
  await withDir("artifacty-sec-install-mode-", async (dir) => {
    const configPath = path.join(dir, ".vscode", "mcp.json");
    await mkdir(path.dirname(configPath), { recursive: true });
    await writeFile(configPath, "{}\n");
    await chmod(configPath, 0o640);
    await installAgent("copilot", { projectDir: dir });
    assert.equal(await mode(configPath), 0o640);
    assert.ok(JSON.parse(await readFile(configPath, "utf8")).servers.artifacty);
  });
});

test("symbolic links: a link to the user's own file is followed and kept; others are refused", { skip: !posix }, async () => {
  await withDir("artifacty-sec-install-link-", async (dir) => {
    const real = path.join(dir, "dotfiles", "mcp.json");
    await mkdir(path.dirname(real), { recursive: true });
    await writeFile(real, "{}\n");
    const link = path.join(dir, ".mcp.json");
    await symlink(real, link);
    await installAgent("claude", { projectDir: dir, apiToken: "arty_secret_token" });
    assert.ok((await lstat(link)).isSymbolicLink());
    assert.equal(await readlink(link), real);
    assert.match(await readFile(real, "utf8"), /arty_secret_token/);
    assert.equal(await mode(real), 0o600);

    const dangling = path.join(dir, "dangling.json");
    await symlink(path.join(dir, "missing", "target.json"), dangling);
    await assert.rejects(() => writeConfigFileAtomic(dangling, "{}", { private: true }), { code: "UNSAFE_CONFIG_PATH" });
    assert.equal(existsSync(path.join(dir, "missing")), false);

    const directoryLink = path.join(dir, "dir-link.json");
    await symlink(path.join(dir, "dotfiles"), directoryLink);
    await assert.rejects(() => writeConfigFileAtomic(directoryLink, "{}", { private: true }), { code: "UNSAFE_CONFIG_PATH" });
  });
});

test("service install writes the definition with mode 0600; uninstall removes it", async () => {
  await withDir("artifacty-sec-service-", async (dir) => {
    const plistPath = path.join(dir, "LaunchAgents", "com.artifacty.server.plist");
    await mkdir(path.dirname(plistPath), { recursive: true });
    await writeFile(plistPath, "old");
    await chmod(plistPath, 0o644);
    const result = await serviceCommand("install", { platform: "macos", projectDir: dir, home: path.join(dir, "store"), plistPath, apiToken: "service-secret" });
    assert.equal(result.changed, true);
    assert.match(await readFile(plistPath, "utf8"), /service-secret/);
    if (posix) assert.equal(await mode(plistPath), 0o600);

    const unitPath = path.join(dir, "systemd", "artifacty.service");
    await serviceCommand("install", { platform: "linux", projectDir: dir, home: path.join(dir, "store"), unitPath, apiToken: "service-secret" });
    if (posix) assert.equal(await mode(unitPath), 0o600);
    await serviceCommand("uninstall", { platform: "linux", unitPath });
    assert.equal(existsSync(unitPath), false);
  });
});

test("the Windows task keeps the API token out of process arguments", async () => {
  await withDir("artifacty-sec-service-win-", async (dir) => {
    const scriptPath = path.join(dir, "Artifacty", "install-artifacty-server-task.ps1");
    const script = createWindowsTaskScript({ projectDir: dir, home: path.join(dir, "store"), scriptPath, apiToken: "service-secret" });
    const argumentsLine = /\$arguments = '([^']*)'/.exec(script)[1];
    assert.equal(argumentsLine.includes("service-secret"), false);
    assert.equal(argumentsLine.includes("--api-token"), false);
    assert.ok(argumentsLine.startsWith(`--env-file=${path.join(dir, "Artifacty", "artifacty-server.env")}`) ||
      argumentsLine.startsWith(`"--env-file=${path.join(dir, "Artifacty", "artifacty-server.env")}"`));
    assert.match(script, /SetAccessRuleProtection\(\$true, \$false\)/);
    assert.match(script, /ARTIFACTY_API_TOKEN="service-secret"/);
    // Without a token there is no env file.
    const plain = createWindowsTaskScript({ projectDir: dir, home: path.join(dir, "store"), scriptPath });
    assert.equal(plain.includes("--env-file"), false);
    // Tokens that could break out of the env file line are refused.
    for (const apiToken of ["a'b", "a\nb", "a#b", "a b"]) {
      assert.throws(() => createWindowsTaskScript({ projectDir: dir, scriptPath, apiToken }));
    }

    await serviceCommand("install", { platform: "windows", projectDir: dir, home: path.join(dir, "store"), scriptPath, apiToken: "service-secret" });
    if (posix) assert.equal(await mode(scriptPath), 0o600);
    const envFile = path.join(dir, "Artifacty", "artifacty-server.env");
    await writeFile(envFile, "ARTIFACTY_API_TOKEN='service-secret'\n");
    await serviceCommand("uninstall", { platform: "windows", scriptPath });
    assert.equal(existsSync(scriptPath), false);
    assert.equal(existsSync(envFile), false);
  });
});
