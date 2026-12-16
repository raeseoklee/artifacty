// Regression tests for audit access, account/session handling, SMTP
// credential reuse, and webhook address checks.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  changeUserPassword,
  countUsers,
  createApiToken,
  createArtifact,
  createFirstAdminUser,
  createSession,
  createStore,
  createUser,
  createWebhook,
  getSessionUser,
  insertWebhookFailureAudit,
  listApiTokens,
  listAuditEvents,
  verifyUserPassword
} from "../src/lib/storage.js";
import { getSmtpDeliveryConfig, saveSmtpSettings } from "../src/lib/smtp-settings.js";
import { assertPublicWebhookUrl, redactWebhookUrl } from "../src/lib/webhooks.js";
import { createMcpRequestHandler } from "../src/mcp-server.js";

process.env.ARTIFACTY_EMBEDDINGS_PROVIDER = "disabled";
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SECRET_HOOK = "https://hooks.example.com/services/T000/B000/SuperSecretValue?token=abc123";

async function withStore(prefix, fn) {
  const home = await mkdtemp(path.join(tmpdir(), prefix));
  const saved = process.env.ARTIFACTY_API_TOKEN;
  delete process.env.ARTIFACTY_API_TOKEN;
  try {
    return await fn(createStore({ home }), home);
  } finally {
    if (saved === undefined) delete process.env.ARTIFACTY_API_TOKEN;
    else process.env.ARTIFACTY_API_TOKEN = saved;
    await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

async function auditFixture(store) {
  const admin = await createUser(store, { email: "admin@example.test", password: "password123", role: "admin" });
  const member = await createUser(store, { email: "member@example.test", password: "password123", role: "user" });
  const artifact = await createArtifact(store, {
    title: "Member doc",
    content: "hello",
    format: "markdown",
    sourceAgent: "test",
    visibility: "private",
    access: { userId: member.id, role: "user", anonymous: false }
  });
  const webhook = await createWebhook(store, { url: SECRET_HOOK, eventTypes: [] });
  await insertWebhookFailureAudit(store, webhook, { type: "artifact.updated", artifactId: artifact.id }, { error: `connect failed for ${SECRET_HOOK}` });
  return { admin, member, artifact, webhook };
}

async function callAudit(options, args = {}) {
  const handler = createMcpRequestHandler(options);
  const result = await handler({ method: "tools/call", params: { name: "artifacty_audit", arguments: args } });
  assert.equal(result.isError, false, JSON.stringify(result));
  return result.structuredContent.events;
}

const storeWide = (events) => events.filter((event) => !event.artifactId);

test("audit log: non-admins get no store-wide rows; webhook URL secrets are redacted", async () => {
  await withStore("artifacty-sec-audit-", async (store) => {
    const { admin, member, artifact } = await auditFixture(store);

    const memberEvents = await listAuditEvents(store, { access: { userId: member.id, role: "user", anonymous: false } });
    assert.deepEqual(storeWide(memberEvents), []);
    assert.ok(memberEvents.some((event) => event.artifactId === artifact.id && event.action === "create"), "own artifact history stays visible");

    const adminEvents = await listAuditEvents(store, { access: { userId: admin.id, role: "admin", anonymous: false } });
    assert.ok(storeWide(adminEvents).some((event) => event.action === "webhook-create"));
    const serialized = JSON.stringify(await listAuditEvents(store));
    assert.equal(serialized.includes("SuperSecretValue"), false);
    assert.equal(serialized.includes("abc123"), false);
    assert.ok(serialized.includes("https://hooks.example.com/[redacted]"));
    assert.equal(redactWebhookUrl("https://user:pw@example.com:8443/x?y=1"), "https://example.com:8443/[redacted]");
    assert.equal(redactWebhookUrl("https://example.com"), "https://example.com/");
  });
});

test("artifacty_audit applies the GET /api/audit rule over HTTP and for personal tokens", async () => {
  await withStore("artifacty-sec-mcp-audit-", async (store) => {
    const { admin, member, artifact } = await auditFixture(store);
    const http = (auth) => ({ store, transport: "streamable-http", auth });

    const memberSession = { type: "session", user: { id: member.id, role: "user" }, role: "user" };
    const memberEvents = await callAudit(http(memberSession));
    assert.deepEqual(storeWide(memberEvents), []);
    assert.ok(memberEvents.some((event) => event.artifactId === artifact.id));
    assert.deepEqual(storeWide(await callAudit(http({ type: "anonymous" }))), []);
    // An administrator's token without the admin scope is not enough.
    assert.deepEqual(storeWide(await callAudit(http({ type: "api-token", user: { id: admin.id, role: "admin" }, role: "admin", scopes: ["read", "write"] }))), []);

    assert.ok(storeWide(await callAudit(http({ type: "session", user: { id: admin.id, role: "admin" }, role: "admin" }))).length > 0);
    assert.ok(storeWide(await callAudit(http({ type: "global-token", role: "admin" }))).length > 0);

    // stdio with a personal non-admin token acts as that user.
    const memberToken = await createApiToken(store, member.id, { name: "agent" });
    process.env.ARTIFACTY_API_TOKEN = memberToken.token;
    assert.deepEqual(storeWide(await callAudit({ store })), []);
    // stdio without a personal token is the local operator (like the CLI).
    delete process.env.ARTIFACTY_API_TOKEN;
    assert.ok(storeWide(await callAudit({ store })).length > 0);
  });
});

test("artifacty_info returns the absolute store path only over stdio", async () => {
  await withStore("artifacty-sec-info-", async (store) => {
    const call = async (options) => {
      const handler = createMcpRequestHandler({ store, publicBaseUrl: "http://127.0.0.1:8787", ...options });
      return (await handler({ method: "tools/call", params: { name: "artifacty_info", arguments: {} } })).structuredContent;
    };
    assert.equal((await call({})).store, store.home);
    const remote = await call({ transport: "streamable-http", auth: { type: "global-token", role: "admin" } });
    assert.equal(remote.store, undefined);
    assert.equal(JSON.stringify(remote).includes(store.home), false);
  });
});

test("changing a password ends the user's other sessions and keeps API tokens", async () => {
  await withStore("artifacty-sec-password-", async (store) => {
    const user = await createUser(store, { email: "user@example.test", password: "password123" });
    const other = await createUser(store, { email: "other@example.test", password: "password123" });
    const current = await createSession(store, user.id);
    const stolen = await createSession(store, user.id);
    const otherUser = await createSession(store, other.id);
    const token = await createApiToken(store, user.id, { name: "agent" });

    await changeUserPassword(store, user.id, { currentPassword: "password123", newPassword: "new-password-1", keepSessionId: current.session.id });
    assert.equal((await getSessionUser(store, current.token))?.id, user.id);
    assert.equal(await getSessionUser(store, stolen.token), null);
    assert.equal((await getSessionUser(store, otherUser.token))?.id, other.id);
    assert.equal((await listApiTokens(store, user.id)).filter((item) => !item.revokedAt).length, 1);
    assert.ok(token.token);

    // Without keepSessionId every session of the user ends.
    await changeUserPassword(store, user.id, { currentPassword: "new-password-1", newPassword: "new-password-2" });
    assert.equal(await getSessionUser(store, current.token), null);
    assert.equal((await verifyUserPassword(store, "user@example.test", "new-password-2"))?.id, user.id);
  });
});

test("login for an unknown email still runs one password hash", async () => {
  await withStore("artifacty-sec-timing-", async (store) => {
    await createUser(store, { email: "known@example.test", password: "password123" });
    await verifyUserPassword(store, "warmup@example.test", "x");
    const time = async (email) => {
      const started = process.hrtime.bigint();
      for (let index = 0; index < 4; index += 1) {
        assert.equal(await verifyUserPassword(store, email, "wrong-password"), null);
      }
      return Number(process.hrtime.bigint() - started);
    };
    const known = await time("known@example.test");
    const unknown = await time("nobody@example.test");
    // scrypt dominates both paths. Before the fix the unknown path skipped
    // it and took a small fraction of the known path.
    assert.ok(unknown > known * 0.4, `unknown ${unknown}ns vs known ${known}ns`);
  });
});

test("createFirstAdminUser creates at most one administrator across processes", async () => {
  await withStore("artifacty-sec-first-admin-", async (store, home) => {
    const script = `
      const { createStore, createFirstAdminUser } = await import(${JSON.stringify(pathToFileURL(path.join(repoRoot, "src/lib/storage.js")).href)});
      const store = createStore({ home: process.argv[1] });
      const results = await Promise.all([0, 1, 2].map((n) => createFirstAdminUser(store, { email: "admin" + process.argv[2] + n + "@example.test", password: "password123" }).catch((error) => error.code || error.message)));
      process.stdout.write(JSON.stringify(results.map((value) => value && typeof value === "object" ? "created" : value)));
    `;
    // Initialize the schema first so both children race on the insert only.
    await countUsers(store);
    const run = (tag) => new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ["--input-type=module", "-e", script, home, tag], {
        env: { ...process.env, ARTIFACTY_EMBEDDINGS_PROVIDER: "disabled" },
        stdio: ["ignore", "pipe", "pipe"]
      });
      let out = "";
      let err = "";
      child.stdout.on("data", (chunk) => { out += chunk; });
      child.stderr.on("data", (chunk) => { err += chunk; });
      child.on("error", reject);
      child.on("close", (code) => (code === 0 ? resolve(JSON.parse(out)) : reject(new Error(err))));
    });
    const results = (await Promise.all([run("a"), run("b")])).flat();
    assert.equal(results.filter((value) => value === "created").length, 1, JSON.stringify(results));
    assert.equal(await countUsers(store), 1);
    assert.equal(await createFirstAdminUser(store, { email: "late@example.test", password: "password123" }), null);
  });
});

test("the saved SMTP password is not reused for a different host, port, TLS mode, or username", async () => {
  await withStore("artifacty-sec-smtp-", async (store) => {
    const admin = await createUser(store, { email: "admin@example.test", password: "password123", role: "admin" });
    const options = { access: { userId: admin.id } };
    const config = { enabled: true, host: "smtp.example.test", port: 587, tlsMode: "starttls", username: "mailer", password: "smtp-secret", from: "sender@example.test" };
    await saveSmtpSettings(store, config, options);

    for (const change of [{ host: "attacker.example.test" }, { port: 465 }, { tlsMode: "tls" }, { username: "someone" }]) {
      await assert.rejects(
        () => saveSmtpSettings(store, { ...config, ...change, password: "" }, options),
        (error) => error.code === "SMTP_PASSWORD_REQUIRED" && error.statusCode === 400
      );
    }
    assert.equal((await getSmtpDeliveryConfig(store)).host, "smtp.example.test");

    // Same endpoint: a blank password keeps the saved one.
    await saveSmtpSettings(store, { ...config, enabled: false, from: "other@example.test", password: "" }, options);
    assert.equal((await getSmtpDeliveryConfig(store)).password, "smtp-secret");
    // A new endpoint with a new password, or without authentication, works.
    await saveSmtpSettings(store, { ...config, host: "smtp2.example.test", password: "other-secret" }, options);
    assert.equal((await getSmtpDeliveryConfig(store)).password, "other-secret");
    await saveSmtpSettings(store, { ...config, host: "smtp3.example.test", username: "", password: "" }, options);
    assert.equal((await getSmtpDeliveryConfig(store)).password, "");
  });
});

test("webhook URLs with IPv6 literals that embed private IPv4 addresses are rejected", () => {
  const saved = process.env.ARTIFACTY_WEBHOOK_ALLOW_PRIVATE;
  delete process.env.ARTIFACTY_WEBHOOK_ALLOW_PRIVATE;
  try {
    for (const host of [
      "[::127.0.0.1]",
      "[::7f00:1]",
      "[::8.8.8.8]",
      "[::ffff:0:127.0.0.1]",
      "[64:ff9b::127.0.0.1]",
      "[64:ff9b::a00:1]",
      "[64:ff9b:1::808:808]",
      "[2002:7f00:1::1]",
      "[2002:c0a8:101::1]",
      "[2001:0:4136:e378:8000:63bf:80ff:fffe]",
      "[fec0::1]",
      "[ff02::1]"
    ]) {
      assert.throws(() => assertPublicWebhookUrl(`https://${host}/hook`), { code: "INVALID_WEBHOOK_URL" }, host);
    }
    for (const host of ["[2002:808:808::1]", "[64:ff9b::808:808]", "[2606:4700:4700::1111]", "hooks.example.com"]) {
      assert.doesNotThrow(() => assertPublicWebhookUrl(`https://${host}/hook`), host);
    }
  } finally {
    if (saved !== undefined) process.env.ARTIFACTY_WEBHOOK_ALLOW_PRIVATE = saved;
  }
});
