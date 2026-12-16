import { mkdir, readFile, writeFile } from "node:fs/promises";
import { readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { isIP } from "node:net";
import { hostname } from "node:os";
import path from "node:path";

const STORE_ID_FILE = ".store-id";
const STORE_ID = /^[a-f0-9-]{36}$/;

// /health identifies its store with this random ID instead of the store's
// absolute path, which any allowed client could read. The updater reads the
// same file to confirm that a URL serves the store it is updating.
export function readStoreIdentity(home) {
  try {
    const value = readFileSync(path.join(path.resolve(home), STORE_ID_FILE), "utf8").trim();
    return STORE_ID.test(value) ? value : null;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

export function storeIdentity(home) {
  const existing = readStoreIdentity(home);
  if (existing) return existing;
  const value = randomUUID();
  try {
    writeFileSync(path.join(path.resolve(home), STORE_ID_FILE), `${value}\n`, { flag: "wx", mode: 0o600 });
    return value;
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    const raced = readStoreIdentity(home);
    if (!raced) throw new Error("Invalid store identity file");
    return raced;
  }
}

export const DEFAULT_PUBLIC_URL = "http://127.0.0.1:8787";
const SERVER_STATE_FILE = "server.json";

export async function writeServerState(store, state) {
  const next = {
    schemaVersion: 1,
    url: normalizePublicBaseUrl(state.url),
    host: state.host,
    port: state.port,
    requestedPort: state.requestedPort,
    portFallback: Boolean(state.portFallback),
    pid: process.pid,
    updatedAt: new Date().toISOString()
  };
  await mkdir(store.home, { recursive: true });
  await writeFile(serverStatePath(store), `${JSON.stringify(next, null, 2)}\n`, "utf8");
  return next;
}

export async function readServerState(store) {
  try {
    const parsed = JSON.parse(await readFile(serverStatePath(store), "utf8"));
    if (typeof parsed.url !== "string" || !/^https?:\/\//.test(parsed.url)) {
      return null;
    }
    return {
      ...parsed,
      url: normalizePublicBaseUrl(parsed.url)
    };
  } catch {
    return null;
  }
}

export async function resolvePublicBaseUrl(store, options = {}) {
  const configured = options.url || process.env.ARTIFACTY_URL;
  if (configured) {
    return normalizePublicBaseUrl(configured);
  }
  const state = await readServerState(store);
  return state?.url || DEFAULT_PUBLIC_URL;
}

export function serverStatePath(store) {
  return path.join(store.home, SERVER_STATE_FILE);
}

export function normalizePublicBaseUrl(value) {
  let parsed;
  try { parsed = new URL(String(value || DEFAULT_PUBLIC_URL).trim()); } catch { throw new Error("Invalid public base URL"); }
  if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error("Invalid public base URL");
  return parsed.href.replace(/\/+$/, "");
}

const FORWARDING_HEADERS = ["forwarded", "x-forwarded-for", "x-forwarded-host", "x-real-ip", "via"];
const plainAddress = (value) => String(value || "").replace(/^::ffff:/i, "").toLowerCase();

// True when the HTTP connection comes from this machine without passing
// through a proxy: a loopback peer, or a peer that is this server's own
// address (a local client that dialed the LAN IP). Updaters before 0.21.0
// call /health on the same host and accept the new release only when it
// reports its store path, so /health returns that path to these requests and
// keeps it from remote and proxied ones.
export function isSameHostRequest(request) {
  if (FORWARDING_HEADERS.some((name) => request?.headers?.[name] !== undefined)) return false;
  const remote = plainAddress(request?.socket?.remoteAddress);
  if (!remote) return false;
  if (remote === "::1" || /^127\./.test(remote)) return true;
  return remote === plainAddress(request?.socket?.localAddress);
}

// DNS rebinding protection. A page on an attacker's domain can make that
// domain resolve to 127.0.0.1 or a LAN address, so the browser sends the
// attacker's host name in the Host header. Only host names that the operator
// expects are accepted. IP literals cannot be rebound and are always allowed.
// ARTIFACTY_ALLOWED_HOSTS adds comma- or space-separated names; an entry that
// starts with "." also allows every subdomain, and "*" turns the check off.
export function allowedHostPolicy({ bindHost, publicBaseUrl, env = process.env, systemHostname = safeHostname() } = {}) {
  const names = new Set();
  const suffixes = [];
  let any = false;
  const addName = (value) => {
    const name = normalizeHostName(value);
    if (name) names.add(name);
  };
  for (const entry of String(env.ARTIFACTY_ALLOWED_HOSTS || "").split(/[\s,]+/).map((value) => value.trim().toLowerCase()).filter(Boolean)) {
    if (entry === "*") any = true;
    else if (entry.startsWith(".")) { const suffix = normalizeHostName(entry.slice(1)); if (suffix) suffixes.push(suffix); }
    else addName(parseHostHeader(entry)?.hostname || entry);
  }
  const bind = normalizeHostName(String(bindHost || "").replace(/^\[|\]$/g, ""));
  if (bind) addName(bind);
  for (const value of [publicBaseUrl, env.ARTIFACTY_URL]) {
    if (!value) continue;
    try { addName(new URL(value).hostname.replace(/^\[|\]$/g, "")); } catch { /* Invalid URLs are rejected elsewhere. */ }
  }
  // A server listening on a LAN or wildcard address is reached by the
  // machine's own name (for example name.local through mDNS).
  if (bind && !isLoopbackName(bind) && !/^127\./.test(bind) && bind !== "::1" && systemHostname) {
    const base = normalizeHostName(systemHostname);
    if (base) {
      const short = base.replace(/\.local$/, "");
      addName(short);
      addName(`${short}.local`);
    }
  }
  return { names, suffixes, any };
}

export function isAllowedHostHeader(value, policy) {
  if (value === undefined) return true;
  if (policy?.any) return true;
  const parsed = parseHostHeader(value);
  if (!parsed) return false;
  const { hostname } = parsed;
  if (isIP(hostname)) return true;
  if (isLoopbackName(hostname)) return true;
  if (policy?.names?.has(hostname)) return true;
  return Boolean(policy?.suffixes?.some((suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`)));
}

// Parses an HTTP Host header ("name", "name:8787", "[::1]:8787"). Returns
// null for anything malformed so the caller can reject it.
export function parseHostHeader(value) {
  const text = String(value ?? "").trim().toLowerCase();
  if (!text || text.length > 300) return null;
  let hostname;
  let port = "";
  if (text.startsWith("[")) {
    const end = text.indexOf("]");
    if (end < 0) return null;
    hostname = text.slice(1, end);
    const rest = text.slice(end + 1);
    if (rest && !/^:\d{1,5}$/.test(rest)) return null;
    port = rest.slice(1);
    if (isIP(hostname) !== 6) return null;
    return { hostname, port };
  }
  const colons = (text.match(/:/g) || []).length;
  if (colons > 1) {
    return isIP(text) === 6 ? { hostname: text, port } : null;
  }
  if (colons === 1) {
    const index = text.lastIndexOf(":");
    port = text.slice(index + 1);
    hostname = text.slice(0, index);
    if (!/^\d{1,5}$/.test(port)) return null;
  } else {
    hostname = text;
  }
  hostname = normalizeHostName(hostname);
  return hostname ? { hostname, port } : null;
}

function normalizeHostName(value) {
  const name = String(value || "").trim().toLowerCase().replace(/\.$/, "");
  if (!name) return "";
  if (isIP(name)) return name;
  return /^[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?(\.[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?)*$/.test(name) ? name : "";
}

function isLoopbackName(hostname) {
  return hostname === "localhost" || hostname.endsWith(".localhost");
}

function safeHostname() {
  try { return hostname(); } catch { return ""; }
}
