import assert from "node:assert/strict";
import http from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { rawContentType, sendError, startServer } from "../src/server.js";
import { createStore, createUser, listUsers } from "../src/lib/storage.js";
import { allowedHostPolicy, isAllowedHostHeader, parseHostHeader } from "../src/lib/server-state.js";

process.env.ARTIFACTY_EMBEDDINGS_PROVIDER = "disabled";

const ENV_KEYS = ["ARTIFACTY_URL", "ARTIFACTY_ALLOWED_HOSTS", "ARTIFACTY_API_TOKEN", "ARTIFACTY_ENABLE_REACT_RENDERER", "ARTIFACTY_TRUSTED_PROXIES"];

async function withServer({ env = {}, options = {}, users = [] } = {}, run) {
  const home = await mkdtemp(path.join(tmpdir(), "artifacty-security-http-"));
  const previous = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  for (const key of ENV_KEYS) delete process.env[key];
  Object.assign(process.env, env);
  for (const user of users) await createUser(createStore({ home }), user);
  const app = await startServer({ port: 0, home, ...options });
  try {
    await run(app, home);
  } finally {
    await app.close();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

// fetch() cannot set Host, so these requests use node:http directly.
function rawRequest(app, { method = "GET", path: requestPath = "/health", headers = {}, body } = {}) {
  const target = new URL(app.url);
  return new Promise((resolve, reject) => {
    const request = http.request({ hostname: target.hostname, port: target.port, path: requestPath, method, headers }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString("utf8") }));
    });
    request.on("error", reject);
    request.end(body);
  });
}

async function createArtifact(app, input, headers = {}) {
  const response = await fetch(`${app.url}/api/artifacts`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ sourceAgent: "test", ...input })
  });
  assert.equal(response.status, 201, await response.clone().text());
  return response.json();
}

test("raw artifact bytes always carry a sandboxing CSP and an inert content type", async () => {
  await withServer({}, async (app) => {
    const html = await createArtifact(app, { title: "Page", format: "html", content: "<script>parent.document.title='owned'</script>" });
    const raw = await fetch(`${app.url}/artifacts/${html.id}/raw`);
    assert.equal(raw.status, 200);
    const csp = raw.headers.get("content-security-policy");
    assert.match(csp, /(^|; )sandbox(;|$)/);
    assert.match(csp, /default-src 'none'/);
    assert.equal(raw.headers.get("x-content-type-options"), "nosniff");

    const image = await createArtifact(app, {
      title: "Pixel", format: "image", contentType: "image/png",
      content: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
    });
    const imageRaw = await fetch(`${app.url}/artifacts/${image.id}/raw`);
    assert.equal(imageRaw.status, 200);
    assert.equal(imageRaw.headers.get("content-type"), "image/png", "images keep working in <img src>");
    assert.match(imageRaw.headers.get("content-security-policy"), /sandbox/);
  });

  // A publisher-chosen active type is replaced with the format's own type.
  assert.equal(rawContentType({ format: "markdown", contentType: "text/html" }), "text/markdown; charset=utf-8");
  assert.equal(rawContentType({ format: "text", contentType: "application/xhtml+xml" }), "text/plain; charset=utf-8");
  assert.equal(rawContentType({ format: "json", contentType: "text/javascript" }), "application/json; charset=utf-8");
  assert.equal(rawContentType({ format: "code", contentType: "text/x-python" }), "text/x-python", "inert text types stay");
  assert.equal(rawContentType({ format: "markdown", contentType: "text/markdown; charset=utf-8" }), "text/markdown; charset=utf-8");
  assert.equal(rawContentType({ format: "markdown" }), "text/markdown; charset=utf-8");
});

test("the React frame runs in a sandbox even when its URL is opened directly", async () => {
  await withServer({ env: { ARTIFACTY_ENABLE_REACT_RENDERER: "true" } }, async (app) => {
    const react = await createArtifact(app, { title: "Widget", format: "react", content: "export default function App() { return <p>Hi</p>; }" });
    const frame = await fetch(`${app.url}/artifacts/${react.id}/react-frame`);
    assert.equal(frame.status, 200);
    const csp = frame.headers.get("content-security-policy");
    assert.match(csp, /(^|; )sandbox allow-scripts(;|$)/);
    assert.doesNotMatch(csp, /allow-same-origin/);
    assert.match(csp, /script-src 'self'/, "the bundled renderer scripts still load");
  });
});

test("first-admin setup requires the configured API token", async () => {
  await withServer({ options: { apiToken: "setup-token" } }, async (app, home) => {
    const page = await (await fetch(`${app.url}/login`)).text();
    assert.match(page, /name="_token"/, "the setup form asks for the token");
    assert.doesNotMatch(page, /value="setup-token"/);
    const prefilled = await (await fetch(`${app.url}/login?token=setup-token`)).text();
    assert.match(prefilled, /name="_token"[^>]*value="setup-token"/);
    const wrongQuery = await (await fetch(`${app.url}/login?token=%22%3E%3Cscript%3E`)).text();
    assert.doesNotMatch(wrongQuery, /<script>/, "a token that does not match is never echoed");

    const setup = (fields) => fetch(`${app.url}/login`, {
      method: "POST", redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: app.url },
      body: new URLSearchParams({ email: "admin@example.test", name: "Admin", password: "password-123", ...fields })
    });
    const missing = await setup({});
    assert.equal(missing.status, 401);
    assert.equal(missing.headers.get("set-cookie"), null);
    assert.equal((await setup({ _token: "wrong" })).status, 401);
    assert.equal((await listUsers(createStore({ home }))).length, 0, "no account without the token");

    const created = await setup({ _token: "setup-token" });
    assert.equal(created.status, 303);
    assert.match(created.headers.get("set-cookie"), /artifacty_session=/);
    const users = await listUsers(createStore({ home }));
    assert.equal(users.length, 1);
    assert.equal(users[0].role, "admin");
  });
});

test("first-admin setup stays open on the default loopback server without a token", async () => {
  await withServer({}, async (app, home) => {
    const page = await (await fetch(`${app.url}/login`)).text();
    assert.doesNotMatch(page, /name="_token"/);
    // Concurrent setup requests create a single administrator.
    const attempts = await Promise.all(Array.from({ length: 6 }, (_, index) => fetch(`${app.url}/login`, {
      method: "POST", redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ email: `admin${index}@example.test`, password: "password-123" })
    })));
    assert.equal(attempts.filter((response) => response.status === 303).length, 1);
    assert.ok(attempts.every((response) => [303, 401].includes(response.status)));
    assert.equal((await listUsers(createStore({ home }))).length, 1);
  });
});

test("Host header validation blocks DNS rebinding but keeps local, IP and configured names", async () => {
  await withServer({ env: { ARTIFACTY_URL: "https://artifacts.example.test", ARTIFACTY_ALLOWED_HOSTS: "extra.example.test, .corp.example.test" } }, async (app) => {
    const port = new URL(app.url).port;
    for (const host of ["rebind.attacker.test", `rebind.attacker.test:${port}`, "artifacts.example.test.attacker.test", "corp.example.test.evil", "bad host", "a:b:c"]) {
      const response = await rawRequest(app, { path: "/api/artifacts", headers: { host } });
      assert.equal(response.status, 403, host);
      assert.equal(JSON.parse(response.body).code, "HOST_NOT_ALLOWED");
    }
    for (const host of [`127.0.0.1:${port}`, `localhost:${port}`, `LOCALHOST:${port}`, `app.localhost:${port}`, `[::1]:${port}`, `10.0.0.50:${port}`, "artifacts.example.test", "extra.example.test", "a.corp.example.test", "corp.example.test"]) {
      const response = await rawRequest(app, { path: "/health", headers: { host } });
      assert.equal(response.status, 200, host);
    }
  });
  await withServer({ env: { ARTIFACTY_ALLOWED_HOSTS: "*" } }, async (app) => {
    assert.equal((await rawRequest(app, { headers: { host: "anything.example.test" } })).status, 200);
  });
});

test("host policy parsing and the LAN hostname default", () => {
  assert.deepEqual(parseHostHeader("[::1]:8787"), { hostname: "::1", port: "8787" });
  assert.deepEqual(parseHostHeader("Example.TEST:80"), { hostname: "example.test", port: "80" });
  assert.equal(parseHostHeader("example.test:http"), null);
  assert.equal(parseHostHeader("exa mple.test"), null);
  assert.equal(parseHostHeader(""), null);

  const local = allowedHostPolicy({ bindHost: "127.0.0.1", env: {}, systemHostname: "studio.local" });
  assert.equal(isAllowedHostHeader("studio.local:8787", local), false, "a loopback server does not trust the machine name");
  assert.equal(isAllowedHostHeader(undefined, local), true, "HTTP/1.0 clients without Host keep working");

  const lan = allowedHostPolicy({ bindHost: "0.0.0.0", env: {}, systemHostname: "Studio.local" });
  assert.equal(isAllowedHostHeader("studio.local:8787", lan), true);
  assert.equal(isAllowedHostHeader("studio:8787", lan), true);
  assert.equal(isAllowedHostHeader("192.168.1.20:8787", lan), true);
  assert.equal(isAllowedHostHeader("attacker.test:8787", lan), false);

  const named = allowedHostPolicy({ bindHost: "artifacty.lan", env: {}, systemHostname: "" });
  assert.equal(isAllowedHostHeader("artifacty.lan:8787", named), true);
});

test("state-changing routes require the exact origin, and Origin-less agents keep working", async () => {
  await withServer({}, async (app) => {
    const port = new URL(app.url).port;
    const post = (headers) => fetch(`${app.url}/api/artifacts`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({ title: "CSRF", content: "x", format: "text", sourceAgent: "test" })
    });
    assert.equal((await post({})).status, 201, "agents send no Origin");
    assert.equal((await post({ origin: app.url })).status, 201);
    for (const origin of ["http://127.0.0.1:1", `http://localhost:${port}`, "http://localhost:3000", `https://127.0.0.1:${port}`, "null", ""]) {
      const response = await post({ origin });
      assert.equal(response.status, 403, origin);
      assert.equal((await response.json()).code, "NON_LOCAL_ORIGIN");
    }
    assert.equal((await post({ "sec-fetch-site": "same-site" })).status, 403, "another port without Origin");
    assert.equal((await post({ "sec-fetch-site": "cross-site" })).status, 403);
    assert.equal((await post({ "sec-fetch-site": "same-origin" })).status, 201);
    assert.equal((await post({ "sec-fetch-site": "none" })).status, 201);

    // The browser edit form follows the same rule.
    const created = await (await post({})).json();
    const edit = (origin) => fetch(`${app.url}/artifacts/${created.id}/edit`, {
      method: "POST", redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", origin },
      body: new URLSearchParams({ title: "CSRF", content: "changed", format: "text" })
    });
    assert.equal((await edit("http://127.0.0.1:1")).status, 403);
    assert.equal((await edit(app.url)).status, 303);
  });
});

test("a trusted proxy's forwarded origin is accepted only from the trusted peer", async () => {
  const env = { ARTIFACTY_ALLOWED_HOSTS: "proxy.example.test" };
  const headers = (port) => ({
    host: `127.0.0.1:${port}`,
    origin: "https://proxy.example.test",
    "x-forwarded-proto": "https",
    "x-forwarded-host": "proxy.example.test",
    "content-type": "application/json"
  });
  const body = JSON.stringify({ title: "Proxied", content: "x", format: "text", sourceAgent: "test" });
  await withServer({ env, options: { trustedProxies: "127.0.0.1" } }, async (app) => {
    const port = new URL(app.url).port;
    assert.equal((await rawRequest(app, { method: "POST", path: "/api/artifacts", headers: headers(port), body })).status, 201);
    const rebound = await rawRequest(app, { method: "POST", path: "/api/artifacts", headers: { ...headers(port), "x-forwarded-host": "rebind.attacker.test", origin: "https://rebind.attacker.test" }, body });
    assert.equal(rebound.status, 403, "a forwarded host name is validated too");
  });
  await withServer({ env }, async (app) => {
    const port = new URL(app.url).port;
    const response = await rawRequest(app, { method: "POST", path: "/api/artifacts", headers: headers(port), body });
    assert.equal(response.status, 403, "forwarded headers from an untrusted peer add no origin");
  });
});

test("with a token and no accounts, browser reads need the token or a session", async () => {
  await withServer({ options: { apiToken: "read-token" } }, async (app) => {
    const auth = { "x-artifacty-token": "read-token" };
    const artifact = await createArtifact(app, { title: "Secret plan", format: "markdown", content: "# Plan" }, auth);
    for (const route of ["/", `/artifacts/${artifact.id}`, `/artifacts/${artifact.id}/diff`, `/artifacts/${artifact.id}/edit`, "/new", "/import", "/collections/new"]) {
      const response = await fetch(`${app.url}${route}`, { redirect: "manual" });
      assert.equal(response.status, 303, route);
      assert.match(response.headers.get("location"), /^\/login(\?|$)/, route);
      assert.doesNotMatch(await response.text(), /Secret plan/);
    }
    const leaked = await fetch(`${app.url}/?token=wrong`, { redirect: "manual" });
    assert.doesNotMatch(leaked.headers.get("location"), /token/, "the next path drops the token parameter");
    const raw = await fetch(`${app.url}/artifacts/${artifact.id}/raw`);
    assert.equal(raw.status, 401);
    assert.doesNotMatch(await raw.text(), /# Plan/);

    assert.equal((await fetch(`${app.url}/artifacts/${artifact.id}/raw`, { headers: auth })).status, 200);
    const page = await fetch(`${app.url}/artifacts/${artifact.id}?token=read-token`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Secret plan/);
    for (const route of ["/login", "/health", "/openapi.json", "/docs/api", "/assets/ui-controls.css"]) {
      assert.equal((await fetch(`${app.url}${route}`, { redirect: "manual" })).status, 200, route);
    }

    // The first administrator signs in with the token, then uses a session.
    const setup = await fetch(`${app.url}/login`, {
      method: "POST", redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: app.url },
      body: new URLSearchParams({ _token: "read-token", email: "admin@example.test", password: "password-123" })
    });
    assert.equal(setup.status, 303);
    const cookie = setup.headers.get("set-cookie").split(";")[0];
    assert.equal((await fetch(`${app.url}/artifacts/${artifact.id}`, { headers: { cookie } })).status, 200);
    assert.equal((await fetch(`${app.url}/artifacts/${artifact.id}/raw`, { headers: { cookie } })).status, 200);
  });
});

test("the default loopback server without a token keeps open browser reads", async () => {
  await withServer({}, async (app) => {
    const artifact = await createArtifact(app, { title: "Open", format: "text", content: "hello" });
    assert.equal((await fetch(`${app.url}/`)).status, 200);
    assert.equal((await fetch(`${app.url}/artifacts/${artifact.id}`)).status, 200);
    assert.equal(await (await fetch(`${app.url}/artifacts/${artifact.id}/raw`)).text(), "hello");
  });
});

test("sign-in and small forms read only a small body, and bad encodings return 400", async () => {
  await withServer({ users: [{ email: "admin@example.test", name: "Admin", role: "admin", password: "password-123" }] }, async (app) => {
    const large = await fetch(`${app.url}/login`, {
      method: "POST", redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: `email=a&password=${"x".repeat(64 * 1024)}`
    });
    assert.equal(large.status, 413);

    const views = await fetch(`${app.url}/views`, {
      method: "POST", redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: `name=${"x".repeat(128 * 1024)}`
    });
    assert.equal(views.status, 413, "small forms are bounded before authentication");

    const bad = await rawRequest(app, { path: "/artifacts/%E0%A4%A", headers: { host: new URL(app.url).host } });
    assert.equal(bad.status, 400);
    assert.equal(JSON.parse(bad.body).code, "INVALID_URL");
  });
});

test("unexpected server errors return a generic message", () => {
  const sent = {};
  const response = {
    headersSent: false,
    writeHead(status, headers) { sent.status = status; sent.headers = headers; },
    end(body) { sent.body = body; }
  };
  const originalWrite = process.stderr.write;
  let logged = "";
  process.stderr.write = (chunk) => { logged += chunk; return true; };
  try {
    sendError(response, new Error("SQLITE_ERROR: no such table at /private/store/artifacty.sqlite"));
  } finally {
    process.stderr.write = originalWrite;
  }
  assert.equal(sent.status, 500);
  assert.deepEqual(JSON.parse(sent.body), { error: "Internal server error", code: "SERVER_ERROR" });
  assert.match(logged, /no such table/, "details go to the operator log");

  const expected = {};
  sendError({ headersSent: false, writeHead(status) { expected.status = status; }, end(body) { expected.body = body; } },
    Object.assign(new Error("Title is required"), { statusCode: 400, code: "INVALID_INPUT" }));
  assert.equal(expected.status, 400);
  assert.equal(JSON.parse(expected.body).error, "Title is required");
});

test("a shared-token browser keeps reading through a derived cookie when there are no accounts", async () => {
  const home = await mkdtemp(path.join(tmpdir(), "artifacty-sec-read-cookie-"));
  const app = await startServer({ home, port: 0, apiToken: "read-cookie-token" });
  try {
    const first = await fetch(`${app.url}/?token=read-cookie-token`, { redirect: "manual" });
    assert.equal(first.status, 200);
    const cookie = first.headers.get("set-cookie");
    assert.match(cookie, /^artifacty_read=[0-9a-f]{64}; .*HttpOnly/);
    assert.equal(cookie.includes("read-cookie-token"), false);

    const header = { cookie: cookie.split(";")[0] };
    assert.equal((await fetch(`${app.url}/`, { headers: header, redirect: "manual" })).status, 200);
    assert.equal((await fetch(`${app.url}/`, { headers: { cookie: "artifacty_read=0" }, redirect: "manual" })).status, 303);
    // The read cookie grants no API access.
    assert.equal((await fetch(`${app.url}/api/artifacts`, { headers: header })).status, 401);
  } finally {
    await app.close();
    await rm(home, { recursive: true, force: true });
  }
});
