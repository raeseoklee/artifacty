import { chmod, lstat, mkdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import path from "node:path";

const INSTALL_TARGETS = ["claude", "codex", "gemini", "copilot", "cursor"];
const SUPPORTED_AGENTS = new Set(["all", ...INSTALL_TARGETS, "github-copilot", "vscode"]);
const DEFAULT_MCP_TIMEOUT_MS = 30000;

export async function installAgent(agent, options = {}) {
  const normalized = normalizeAgent(agent);
  if (!SUPPORTED_AGENTS.has(normalized)) {
    throw new Error(`Unsupported agent: ${agent}`);
  }

  if (normalized === "all") {
    if (options.configPath) {
      throw new Error("install all does not support --config because each MCP client uses a different config file. Run install per agent when overriding config paths.");
    }
    const results = [];
    for (const target of INSTALL_TARGETS) {
      results.push(await installAgent(target, options));
    }
    return {
      agent: "all",
      results,
      ...(inheritedTokenWithheld(options) ? { warnings: [WITHHELD_TOKEN_WARNING] } : {})
    };
  }

  const install = { claude: installClaude, codex: installCodex, gemini: installGemini, copilot: installCopilot }[normalized] || installCursor;
  const result = await install(options);
  return inheritedTokenWithheld(options) ? { ...result, warnings: [WITHHELD_TOKEN_WARNING] } : result;
}

function inheritedTokenWithheld(options = {}) {
  return Boolean(!options.apiToken && process.env.ARTIFACTY_API_TOKEN && options.mcpUrl);
}

const WITHHELD_TOKEN_WARNING = "ARTIFACTY_API_TOKEN from this shell was not written for the --mcp-url endpoint. Pass --api-token with a token issued by that server.";

export function createMcpServerConfig(options = {}) {
  const serverRoot = path.resolve(options.packageDir || options.projectDir || process.cwd());
  const serverPath = path.resolve(options.serverPath || path.join(serverRoot, "src", "mcp-server.js"));
  const env = {};

  if (options.url || process.env.ARTIFACTY_URL) {
    env.ARTIFACTY_URL = options.url || process.env.ARTIFACTY_URL;
  }

  if (options.mcpUrl || process.env.ARTIFACTY_MCP_URL) {
    env.ARTIFACTY_MCP_MODE = normalizeMcpMode(options.transport || "bridge");
    env.ARTIFACTY_MCP_URL = normalizeMcpEndpoint(options.mcpUrl || process.env.ARTIFACTY_MCP_URL);
  } else if (options.transport || process.env.ARTIFACTY_MCP_MODE) {
    env.ARTIFACTY_MCP_MODE = normalizeMcpMode(options.transport || process.env.ARTIFACTY_MCP_MODE);
  }

  // A token inherited from the shell belongs to whatever server that shell
  // targets. Do not write it into a config for an endpoint given on the
  // command line, which may be a different server; require --api-token there.
  if (options.apiToken) {
    env.ARTIFACTY_API_TOKEN = options.apiToken;
  } else if (process.env.ARTIFACTY_API_TOKEN && !inheritedTokenWithheld(options)) {
    env.ARTIFACTY_API_TOKEN = process.env.ARTIFACTY_API_TOKEN;
  }

  if (options.home || process.env.ARTIFACTY_HOME) {
    env.ARTIFACTY_HOME = path.resolve(options.home || process.env.ARTIFACTY_HOME);
  }

  const remote = options.remote || process.env.ARTIFACTY_REMOTE;
  if (remote) {
    if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(remote)) throw new Error("Invalid remote profile name");
    env.ARTIFACTY_MCP_MODE = "bridge";
    env.ARTIFACTY_REMOTE = remote;
    if (process.env.ARTIFACTY_CONFIG_HOME) env.ARTIFACTY_CONFIG_HOME = path.resolve(process.env.ARTIFACTY_CONFIG_HOME);
    delete env.ARTIFACTY_MCP_URL;
    delete env.ARTIFACTY_URL;
    delete env.ARTIFACTY_API_TOKEN;
  }

  return {
    command: "node",
    args: [serverPath],
    env
  };
}

export async function installClaude(options = {}) {
  const projectDir = path.resolve(options.projectDir || process.cwd());
  const targetPath = path.resolve(options.configPath || path.join(projectDir, ".mcp.json"));
  const existing = await readJsonConfigFile(targetPath);
  const mcpServers = jsonObjectSection(existing, "mcpServers", targetPath);
  const next = {
    ...existing,
    mcpServers: {
      ...mcpServers,
      artifacty: createMcpServerConfig(options)
    }
  };

  return writeInstallFile({
    agent: "claude",
    path: targetPath,
    dryRun: options.dryRun,
    sensitive: configHasSecret(next.mcpServers.artifacty),
    content: `${JSON.stringify(next, null, 2)}\n`
  });
}

export async function installGemini(options = {}) {
  const projectDir = path.resolve(options.projectDir || process.cwd());
  const targetPath = path.resolve(options.configPath || path.join(projectDir, ".gemini", "settings.json"));
  const existing = await readJsonConfigFile(targetPath);
  const mcpServers = jsonObjectSection(existing, "mcpServers", targetPath);
  const next = {
    ...existing,
    mcpServers: {
      ...mcpServers,
      artifacty: {
        ...createMcpServerConfig(options),
        timeout: normalizeTimeoutMs(options.timeout),
        trust: Boolean(options.trust)
      }
    }
  };

  return writeInstallFile({
    agent: "gemini",
    path: targetPath,
    dryRun: options.dryRun,
    sensitive: configHasSecret(next.mcpServers.artifacty),
    content: `${JSON.stringify(next, null, 2)}\n`
  });
}

export async function installCopilot(options = {}) {
  const projectDir = path.resolve(options.projectDir || process.cwd());
  const targetPath = path.resolve(options.configPath || path.join(projectDir, ".vscode", "mcp.json"));
  const existing = await readJsonConfigFile(targetPath);
  const servers = jsonObjectSection(existing, "servers", targetPath);
  const next = {
    ...existing,
    servers: {
      ...servers,
      artifacty: {
        type: "stdio",
        ...createMcpServerConfig(options)
      }
    }
  };

  return writeInstallFile({
    agent: "copilot",
    path: targetPath,
    dryRun: options.dryRun,
    sensitive: configHasSecret(next.servers.artifacty),
    content: `${JSON.stringify(next, null, 2)}\n`
  });
}

export async function installCursor(options = {}) {
  const projectDir = path.resolve(options.projectDir || process.cwd());
  const targetPath = path.resolve(options.configPath || path.join(projectDir, ".cursor", "mcp.json"));
  const existing = await readJsonConfigFile(targetPath);
  const mcpServers = jsonObjectSection(existing, "mcpServers", targetPath);
  const next = {
    ...existing,
    mcpServers: {
      ...mcpServers,
      artifacty: createMcpServerConfig(options)
    }
  };

  return writeInstallFile({
    agent: "cursor",
    path: targetPath,
    dryRun: options.dryRun,
    sensitive: configHasSecret(next.mcpServers.artifacty),
    content: `${JSON.stringify(next, null, 2)}\n`
  });
}

export async function installCodex(options = {}) {
  const targetPath = path.resolve(options.configPath || path.join(options.userHome || homedir(), ".codex", "config.toml"));
  const existing = await readTextFile(targetPath, "");
  const config = createMcpServerConfig(options);
  const block = codexTomlBlock(config, {
    timeoutMs: normalizeTimeoutMs(options.timeout)
  });
  const next = replaceTomlBlock(existing, "mcp_servers.artifacty", block);

  return writeInstallFile({
    agent: "codex",
    path: targetPath,
    dryRun: options.dryRun,
    sensitive: configHasSecret(config),
    content: next
  });
}

export function codexTomlBlock(config, options = {}) {
  const envPairs = Object.entries(config.env || {})
    .map(([key, value]) => `${key} = ${quoteTomlString(value)}`)
    .join(", ");
  const startupTimeoutSec = normalizeTimeoutMs(options.timeoutMs) / 1000;

  return [
    "[mcp_servers.artifacty]",
    `command = ${quoteTomlString(config.command)}`,
    `args = [${config.args.map(quoteTomlString).join(", ")}]`,
    `startup_timeout_sec = ${startupTimeoutSec.toFixed(1)}`,
    `env = { ${envPairs} }`,
    ""
  ].join("\n");
}

export function replaceTomlBlock(existing, dottedName, block) {
  const trimmedBlock = block.trimEnd();
  const lines = existing.replace(/\r\n/g, "\n").split("\n");
  const target = normalizeTomlDottedName(dottedName);
  const start = lines.findIndex((line) => normalizeTomlDottedName(parseTomlTableHeader(line)) === target);

  if (start !== -1) {
    let end = lines.length;
    for (let index = start + 1; index < lines.length; index += 1) {
      const tableName = normalizeTomlDottedName(parseTomlTableHeader(lines[index]));
      if (!tableName) {
        continue;
      }
      if (tableName === target || tableName.startsWith(`${target}.`)) {
        continue;
      }
      end = index;
      break;
    }

    const prefix = lines.slice(0, start).join("\n").trimEnd();
    const suffix = lines.slice(end).join("\n").trimStart();
    return [
      prefix,
      trimmedBlock,
      suffix
    ].filter(Boolean).join("\n").trimEnd() + "\n";
  }

  const trimmed = existing.trimEnd();
  return `${trimmed}${trimmed ? "\n\n" : ""}${block}`;
}

function configHasSecret(config) {
  return Boolean(config?.env?.ARTIFACTY_API_TOKEN);
}

async function writeInstallFile({ agent, path: targetPath, dryRun, content, sensitive = false }) {
  const current = await readTextFile(targetPath, "");
  const changed = current !== content;

  if (!dryRun && changed) {
    await writeConfigFileAtomic(targetPath, content, { private: sensitive });
  } else if (!dryRun && sensitive) {
    // The file already has this content (and the token), but an earlier
    // version of the installer may have left it readable by other users.
    await restrictExistingFile(targetPath);
  }

  return {
    agent,
    path: targetPath,
    changed,
    dryRun: Boolean(dryRun),
    content
  };
}

// Writes a configuration or service file without leaving a partial file
// behind: the content goes to a new temporary file in the same directory,
// which is then renamed over the target. With `private: true` the file is
// created with mode 0600 (owner read/write only), because it holds an API
// token; otherwise an existing file keeps its mode. A symbolic link is
// followed only when it points to a regular file owned by the current user
// (for example a config kept in a dotfiles repository), and the link itself
// is kept. Anything else (a dangling link, a directory, another user's
// file) is refused.
export async function writeConfigFileAtomic(targetPath, content, options = {}) {
  const finalPath = await resolveWritableTarget(path.resolve(targetPath));
  let existingMode = null;
  try {
    existingMode = (await stat(finalPath)).mode & 0o777;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const directory = path.dirname(finalPath);
  await mkdir(directory, { recursive: true });
  const mode = options.private ? 0o600 : (existingMode ?? 0o666);
  const tempPath = path.join(directory, `.${path.basename(finalPath)}.${randomUUID()}.tmp`);
  try {
    // "wx" fails instead of following a symlink planted at the temp path.
    await writeFile(tempPath, content, { encoding: "utf8", mode, flag: "wx" });
    if (!options.private && existingMode !== null) {
      // The process umask may have removed bits the existing file had.
      await chmod(tempPath, existingMode);
    }
    await rename(tempPath, finalPath);
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
  return finalPath;
}

async function restrictExistingFile(targetPath) {
  let finalPath;
  try {
    finalPath = await resolveWritableTarget(path.resolve(targetPath));
    const info = await stat(finalPath);
    if ((info.mode & 0o077) !== 0) {
      await chmod(finalPath, 0o600);
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

async function resolveWritableTarget(targetPath) {
  let info;
  try {
    info = await lstat(targetPath);
  } catch (error) {
    if (error.code === "ENOENT") return targetPath;
    throw error;
  }
  if (info.isSymbolicLink()) {
    let realTarget;
    try {
      realTarget = await realpath(targetPath);
    } catch (error) {
      throw Object.assign(new Error(`Refusing to write ${targetPath}: it is a symbolic link to a missing file`), { code: "UNSAFE_CONFIG_PATH", cause: error });
    }
    const realInfo = await stat(realTarget);
    if (!realInfo.isFile() || !ownedByCurrentUser(realInfo)) {
      throw Object.assign(new Error(`Refusing to write ${targetPath}: it is a symbolic link to a file that is not a regular file owned by you`), { code: "UNSAFE_CONFIG_PATH" });
    }
    return realTarget;
  }
  if (!info.isFile()) {
    throw Object.assign(new Error(`Refusing to write ${targetPath}: it is not a regular file`), { code: "UNSAFE_CONFIG_PATH" });
  }
  return targetPath;
}

function ownedByCurrentUser(info) {
  return typeof process.getuid !== "function" || info.uid === process.getuid();
}

async function readJsonConfigFile(filePath) {
  if (!existsSync(filePath)) {
    return {};
  }

  const raw = await readTextFile(filePath, "");
  if (!raw.trim()) {
    return {};
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`Failed to parse ${filePath}: ${error.message}`);
  }
  if (!isPlainObject(parsed)) {
    throw new Error(`Invalid MCP config at ${filePath}: expected a JSON object`);
  }
  return parsed;
}

async function readTextFile(filePath, fallback) {
  if (!existsSync(filePath)) {
    return fallback;
  }
  return readFile(filePath, "utf8");
}

function normalizeAgent(agent) {
  const normalized = String(agent || "").trim().toLowerCase();
  if (normalized === "github-copilot" || normalized === "vscode") {
    return "copilot";
  }
  return normalized;
}

function jsonObjectSection(config, key, filePath) {
  if (config[key] === undefined) {
    return {};
  }
  if (!isPlainObject(config[key])) {
    throw new Error(`Invalid MCP config at ${filePath}: ${key} must be a JSON object`);
  }
  return config[key];
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function normalizeTimeoutMs(value) {
  const timeout = Number(value ?? DEFAULT_MCP_TIMEOUT_MS);
  return Number.isFinite(timeout) && timeout > 0 ? timeout : DEFAULT_MCP_TIMEOUT_MS;
}

function normalizeMcpMode(value) {
  const mode = String(value || "bridge").trim().toLowerCase();
  if (mode === "remote") {
    return "bridge";
  }
  if (!["local", "bridge"].includes(mode)) {
    throw new Error("MCP transport must be local or bridge");
  }
  return mode;
}

function normalizeMcpEndpoint(value) {
  const parsed = new URL(value);
  const pathname = parsed.pathname.replace(/\/+$/, "");
  parsed.pathname = pathname || "/mcp";
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString();
}

function quoteTomlString(value) {
  return JSON.stringify(String(value));
}

function parseTomlTableHeader(line) {
  const match = /^\s*\[([^\][\r\n]+)]\s*(?:#.*)?$/.exec(line);
  return match ? match[1] : "";
}

function normalizeTomlDottedName(value) {
  return splitTomlDottedName(value).join(".");
}

function splitTomlDottedName(value) {
  const parts = [];
  let current = "";
  let quoted = false;
  let quote = "";
  let escaped = false;
  for (const char of String(value || "").trim()) {
    if (quoted) {
      if (escaped) {
        current += char;
        escaped = false;
      } else if (char === "\\" && quote === "\"") {
        escaped = true;
      } else if (char === quote) {
        quoted = false;
      } else {
        current += char;
      }
      continue;
    }
    if (char === "\"" || char === "'") {
      quoted = true;
      quote = char;
    } else if (char === ".") {
      parts.push(current.trim());
      current = "";
    } else if (!/\s/.test(char)) {
      current += char;
    }
  }
  if (current || parts.length > 0) {
    parts.push(current.trim());
  }
  return parts.filter(Boolean);
}
