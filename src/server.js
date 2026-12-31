#!/usr/bin/env node
import { gzip } from "node:zlib";
import { promisify } from "node:util";
import { createHmac } from "node:crypto";
import { createCategory, updateCategory, deleteCategory, listArtifactCategoryIds, listCategories, listCategoryTeams, setCategoryArtifact, setCategoryMemberships } from "./lib/categories.js";
import { isMainModule } from "./lib/entrypoint.js";
import { getUserPreferences, setUserPreferences } from "./lib/user-preferences.js";
import { parseCollection, resolveCollection, collectionContentForReader } from "./lib/collections.js";
import { importMermaidFlowchart } from "./lib/flowchart-import.js";
import { createExplainerDraft } from "./lib/explainers.js";
import { createSourceExplainer, explainerSourceVersion } from "./lib/explainer-service.js";
import { getArtifactDefaults, getArtifactDefaultsState, getAutoSharePlan, setArtifactDefaults } from "./lib/artifact-defaults.js";
import { runWithRequestContext } from "./lib/request-context.js";
import { trustedProxyNetworks, clientAddress } from "./lib/trusted-proxies.js";
import http from "node:http";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { URL } from "node:url";
import { fileURLToPath } from "node:url";
import {
  addComment,
  addRelation,
  archiveArtifact,
  artifactEtag,
  authenticateApiToken,
  changeUserPassword,
  checkStoreIntegrity,
  contentTypeForFormat,
  countUsers,
  createFirstAdminUser,
  createApiToken,
  createArtifact,
  createSavedView,
  createSession,
  createStore,
  createUser,
  createWebhook,
  deleteArtifactVersion,
  deleteComment,
  deleteSavedView,
  deleteWebhook,
  ensureStore,
  getArtifact as getStoredArtifact,
  getAccessMode,
  canReadArtifactEvent,
  setAccessMode,
  listTeams,
  createTeam,
  setTeamMembers,
  getArtifactSharing,
  getArtifactAccessReport,
  getArtifactPermission,
  previewAccessMode,
  listNotifications,
  requestArtifactAccess,
  markNotificationRead,
  markAllNotificationsRead,
  setArtifactSharing,
  mergeArtifactSharing,
  makeArtifactPrivate,
  getSessionUser,
  getWebhook,
  importUsersFromCsv,
  insertSecurityAudit,
  insertWebhookFailureAudit,
  listApiTokens,
  listArtifacts,
  listArtifactsPage,
  listAuditEvents,
  listComments,
  listEventsSince,
  latestEventSeq,
  listRelations,
  listSavedViews,
  listUsers,
  listWebhooks,
  MAX_ARTIFACT_BYTES,
  readBundleFile,
  recordWebhookDelivery,
  SAVED_VIEW_FILTER_KEYS,
  removeRelation,
  resolveComment,
  resolveSavedView,
  revokeApiToken,
  revokeSession,
  restoreArtifact,
  replaceArtifactVersion,
  setArtifactOwner,
  setArtifactVisibility,
  setReviewStatus,
  setUserActive,
  setUserRole,
  resetUserPassword,
  updateArtifact,
  VersionConflictError,
  verifyUserPassword
} from "./lib/storage.js";
import { assertNetworkAccess, isAddressAllowed, getNetworkPolicy, stageNetworkPolicy, getPendingNetworkPolicy, confirmNetworkPolicy, rollbackNetworkPolicy } from "./lib/network-policy.js";
import { getShareLinkPolicy, setShareLinkPolicy, createShareLink, listShareLinks, revokeShareLink, resolveShareLink } from "./lib/share-links.js";
import { installSamples, removeSamples } from "./lib/samples.js";
import { createWebUpdater } from "./lib/web-update.js";
import { getLanguageSettings, saveLanguageSettings, importLanguagePack } from "./lib/language-settings.js";
import { getDisplaySettings, saveDisplaySettings, runWithDisplaySettings } from "./lib/display-settings.js";
import { getSmtpSettings, getSmtpDeliveryConfig, saveSmtpSettings } from "./lib/smtp-settings.js";
import { sendSmtpMail } from "./lib/smtp-client.js";
import { MAX_BACKUP_BYTES, buildStoreBackup, exportStoreToString, importStoreBundle, importStoreFromString } from "./lib/backup.js";
import { convertAgentArtifact, decodeMediaContent, mediaContentType } from "./lib/converters.js";
import { createLineDiff, createStructuredDiff, diffFormatFor, resolveDiffView } from "./lib/diff.js";
import { APP_VERSION, EDITOR_CLIENT_PATH, REACT_BUNDLE_PATH, VIEWER_CLIENT_PATH, editorClientFilePath, editorVendorPath, reactBundleFilePath, viewerClientFilePath } from "./lib/editor-assets.js";
import { createEmbeddingProvider } from "./lib/embeddings.js";
import { EVENT_TYPES, publish, sanitizeEventForDelivery, subscribe } from "./lib/events.js";
import { createI18n, localeFromBodyOrUrl, localeFromUrl, localizedHref, enabledLocales, defaultLocale, runWithLanguageSettings, TRANSLATIONS } from "./lib/i18n.js";
import { paginationJson } from "./lib/listing.js";
import { buildOpenApiDocument, renderApiDocsHtml } from "./lib/openapi.js";
import { getRetentionPolicy, runRetention, setRetentionPolicy, startRetentionSweep } from "./lib/retention.js";
import { parseArchiveAfterDaysPairs } from "./lib/retention-form.js";
import { buildCsvExport, buildSarifExport, parseCsvFilterParam } from "./lib/sarif-csv-export.js";
import {
  accessContext,
  exposureWarning,
  rateLimitEnabled,
  rateLimitFromEnv,
  requestToken,
  requireScope,
  securityConfig,
  tokensEqual,
  validateServerExposure,
  createRateLimiter
} from "./lib/security.js";
import { allowedHostPolicy, isAllowedHostHeader, isSameHostRequest, normalizePublicBaseUrl, parseHostHeader, storeIdentity, writeServerState } from "./lib/server-state.js";
import { generateToken } from "./lib/token.js";
import { deliverWebhook, registerWebhookDispatcher } from "./lib/webhooks.js";
import { createMcpJsonRpcHandler } from "./mcp-server.js";
import { enableServerSqliteReuse } from "./lib/upgrade-backup.js";
import { closePostgresPool } from "./lib/postgres-database.js";
import {
  renderArtifactFormPage,
  renderArtifactPage,
  renderCollectionFormPage,
  renderExplainerDraftPage,
  renderAccountPage,
  renderCategoriesPage,
  renderCategoryOrganizerPage,
  renderAdminBackupPage,
  renderAdminAccessPage,
  renderAccessModePreviewPage,
  renderAdminUpdatePage,
  renderAdminLanguagesPage,
  renderAdminDisplayPage,
  renderAdminEmailPage,
  renderArtifactSharingPage,
  renderSharedArtifactPage,
  renderInboxPage,
  renderAdminArtifactVersionsPage,
  renderAdminRetentionPage,
  renderAdminUsersPage,
  renderAdminWebhooksPage,
  renderPasswordPage,
  renderReactFramePage,
  renderDashboard,
  renderDiffPage,
  renderImportArtifactPage,
  renderLoginPage,
  FAVICON_SVG,
  renderArtifactUnavailablePage,
  renderAccessRequestSentPage,
  renderNewArtifactPage
} from "./lib/render.js";

const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 8787;
const FALLBACK_PORT_ATTEMPTS = 10;
const PACKAGE_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SSE_HEARTBEAT_MS = 25000;
let activeSseClients = 0;

function sseMaxClients() {
  const parsed = Number.parseInt(process.env.ARTIFACTY_SSE_MAX_CLIENTS, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 64;
}

function eventPollMs() {
  const parsed = Number.parseInt(process.env.ARTIFACTY_EVENT_POLL_MS, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1000;
}

// The event bus in src/lib/events.js is in-process only: a mutation made by
// another process sharing this same store (the local stdio MCP server in
// non-bridge mode, `artifacty publish`/CLI writes, or a second HTTP server
// process) inserts its row straight into the `events` table but never calls
// this process's publish(), so it would otherwise never reach this
// process's SSE clients, webhooks, or MCP subscriptions. Poll the table for
// rows this process hasn't seen and re-publish them locally; events.publish
// dedupes by id, so an event this same process already published
// in-process (the common case) is a no-op here, not a duplicate delivery.
async function startCrossProcessEventPoller(store) {
  let lastSeenSeq = await latestEventSeq(store);
  let polling = false;
  const timer = setInterval(() => {
    if (polling) {
      return;
    }
    polling = true;
    listEventsSince(store, lastSeenSeq, {}, 500)
      .then((rows) => {
        for (const row of rows) {
          publish(row);
          if (row.seq > lastSeenSeq) {
            lastSeenSeq = row.seq;
          }
        }
      })
      .catch((error) => {
        process.stderr.write(`Artifacty event poller error: ${error.stack || error.message}\n`);
      })
      .finally(() => {
        polling = false;
      });
  }, eventPollMs());
  timer.unref?.();
  return () => clearInterval(timer);
}

export async function startServer(options = {}) {
  const host = options.host || process.env.ARTIFACTY_HOST || DEFAULT_HOST;
  const explicitPort = options.port !== undefined || process.env.ARTIFACTY_PORT !== undefined;
  const requestedPort = Number(options.port ?? process.env.ARTIFACTY_PORT ?? DEFAULT_PORT);
  const allowPortFallback =
    options.portFallback === true ||
    (!explicitPort && options.portFallback !== false);
  const store = createStore({ home: options.home, ...(Object.hasOwn(options, "databaseUrl") ? { databaseUrl: options.databaseUrl } : {}), databaseSchema: options.databaseSchema, databaseTimeoutMs: options.databaseTimeoutMs });
  const webUpdater = options.webUpdater || createWebUpdater({ home: store.home, packageRoot: PACKAGE_ROOT, database: store.database });
  const trustedProxies = trustedProxyNetworks(options.trustedProxies);
  const publicBaseUrl = process.env.ARTIFACTY_URL ? normalizePublicBaseUrl(process.env.ARTIFACTY_URL) : undefined;
  const security = securityConfig(options);
  const mcpHttp = Boolean(options.mcpHttp || process.env.ARTIFACTY_MCP_HTTP === "true");
  validateServerExposure({ host, config: security });

  // Finish protected store upgrades before accepting requests or recording a live server.
  await ensureStore(store);

  const { server, actualPort } = await listenWithFallback({
    host,
    requestedPort,
    allowPortFallback,
    createServer(port) {
      const candidateServer = http.createServer((request, response) => {
        handleRequest({ request, response, store, host, port: candidateServer.address()?.port || port, security, mcpHttp, webUpdater, smtpSender: options.smtpSender, trustedProxies, publicBaseUrl }).catch((error) => {
          sendError(response, error);
        });
      });
      return candidateServer;
    }
  });

  const url = `http://${host}:${actualPort}`;
  const usedPortFallback = requestedPort !== 0 && actualPort !== requestedPort;
  await writeServerState(store, {
    url,
    host,
    port: actualPort,
    requestedPort,
    portFallback: usedPortFallback
  });
  const releaseSqlite = enableServerSqliteReuse(store);
  server.once("close", releaseSqlite);
  const unsubscribeWebhooks = registerWebhookDispatcher(store, {
    listWebhooks,
    recordWebhookDelivery,
    insertWebhookFailureAudit
  });
  const stopEventPoller = await startCrossProcessEventPoller(store);
  const stopRetentionSweep = await startRetentionSweep(store);
  return {
    server,
    store,
    url,
    requestedPort,
    port: actualPort,
    portFallback: usedPortFallback,
    securityWarning: exposureWarning({ host, config: security }),
    close: () => new Promise((resolve, reject) => {
      unsubscribeWebhooks();
      stopEventPoller();
      stopRetentionSweep();
      // Drop this store's rate limiter so a server that gets closed and
      // restarted against the same store (as tests do repeatedly) doesn't
      // leak one limiter Map per lifecycle.
      rateLimiterRegistry.delete(store.home);
      // Release idle PostgreSQL connections so a closed server leaves none open.
      closePostgresPool();
      server.close((error) => (error ? reject(error) : resolve()));
      // Long-lived SSE connections (see handleEventStream) are intentionally
      // kept open with `connection: keep-alive` and would otherwise make
      // http.Server#close() hang forever waiting for clients to disconnect.
      // Force them closed once shutdown has been requested.
      server.closeAllConnections?.();
    })
  };
}

async function listenWithFallback({ host, requestedPort, allowPortFallback, createServer }) {
  const candidates = portCandidates(requestedPort, allowPortFallback);
  let lastError;

  for (const port of candidates) {
    const server = createServer(port);
    try {
      await listenOnce(server, port, host);
      return {
        server,
        actualPort: server.address().port
      };
    } catch (error) {
      lastError = error;
      await closeServer(server);
      if (!allowPortFallback || error.code !== "EADDRINUSE") {
        throw error;
      }
    }
  }

  throw lastError;
}

function portCandidates(port, allowPortFallback) {
  if (!allowPortFallback || port === 0) {
    return [port];
  }
  return [
    port,
    ...Array.from({ length: FALLBACK_PORT_ATTEMPTS }, (_, index) => port + index + 1),
    0
  ];
}

function listenOnce(server, port, host) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolve();
    });
  });
}

function closeServer(server) {
  return new Promise((resolve) => {
    if (!server.listening) {
      resolve();
      return;
    }
    server.close(() => resolve());
  });
}

function isPublicStaticPath(pathname) {
  return /^\/(?:favicon\.(?:svg|ico)|assets\/[A-Za-z0-9._-]+|vendor\/npm\/[A-Za-z0-9@._\/-]+)$/.test(pathname) && !pathname.includes("..");
}

const ACCESS_REQUEST_MIN_MS = 150;

function isBrowserPath(pathname) {
  return !/^\/(?:api(?:\/|$)|mcp(?:\/|$)|assets\/|vendor\/|health$|events$|openapi\.json$)/.test(pathname)
    && !/\/(?:raw|react-frame|export)$/.test(pathname);
}

export async function handleRequest(args) {
  const trustedProxies = args.trustedProxies ?? trustedProxyNetworks();
  const address = clientAddress(args.request, trustedProxies);
  args.request.artifactyClientAddress = address;
  args.request.artifactyBehindTrustedProxy = trustedProxies.length > 0;
  args.request.artifactyFromTrustedProxy = trustedProxies.length > 0 && isAddressAllowed(args.request.socket?.remoteAddress, trustedProxies);
  args.request.artifactyPublicOrigin = configuredPublicOrigin(args.publicBaseUrl || process.env.ARTIFACTY_URL);
  // Reject unexpected Host names before any other work (DNS rebinding).
  if (!hostHeadersAllowed(args.request, args)) {
    sendJson(args.response, {
      error: "This host name is not allowed. Set ARTIFACTY_URL or add the name to ARTIFACTY_ALLOWED_HOSTS.",
      code: "HOST_NOT_ALLOWED"
    }, 403, args.request.method === "HEAD");
    return;
  }
  try {
    return await runWithRequestContext({ clientAddress: address }, () => handleRequestWithContext(args));
  } catch (error) {
    if (await sendUnavailableArtifactPage(args, error)) return;
    throw error;
  }
}

const LOGIN_BODY_LIMIT_BYTES = 16 * 1024;
const SMALL_FORM_BODY_LIMIT_BYTES = 64 * 1024;

function escapeHtmlAttribute(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char]);
}

// Adds the API token field to the first-admin setup form.
function withSetupTokenField(html, locale, token = "") {
  const messages = createI18n(locale);
  const marker = '<section class="editor-fields">';
  const index = html.indexOf(marker);
  if (index < 0) return html;
  const field = `
            <label class="field">
              <span>${escapeHtmlAttribute(messages.t("login.setupToken"))}</span>
              <input type="password" name="_token" autocomplete="off" required class="form-control" value="${escapeHtmlAttribute(token)}">
              <small class="muted">${escapeHtmlAttribute(messages.t("login.setupTokenHelp"))}</small>
            </label>`;
  return html.slice(0, index + marker.length) + field + html.slice(index + marker.length);
}

function currentPathWithoutToken(url) {
  const copy = new URL(url.href);
  copy.searchParams.delete("token");
  return `${copy.pathname}${copy.search}`;
}

// Routes that need no credential even when the API token protects a store
// without accounts. API, MCP and export routes check credentials themselves.
const READ_COOKIE = "artifacty_read";

function needsBrowserReadToken(pathname) {
  if (["/login", "/logout", "/health", "/openapi.json", "/docs/api", "/mcp"].includes(pathname)) return false;
  if (pathname.startsWith("/api/") || /^\/artifacts\/[^/]+\/export$/.test(pathname)) return false;
  return true;
}

// Artifact pages return 404 for both missing and unreadable artifacts, so a
// visitor cannot tell which. A browser should not see the raw JSON error:
// a signed-out visitor is asked to sign in and returns to the page
// afterwards, and a signed-in visitor gets a readable page. Both cases look
// the same for missing and private artifacts. API, raw, and export responses
// are unchanged.
async function sendUnavailableArtifactPage({ request, response, store }, error) {
  const status = error?.statusCode;
  if (![401, 403, 404].includes(status) || response.headersSent) return false;
  if (!["GET", "HEAD"].includes(request.method)) return false;
  const url = new URL(request.url, "http://artifacty.local");
  const pathname = url.pathname;
  if (!pathname.startsWith("/artifacts/") || !isBrowserPath(pathname)) return false;
  if (!String(request.headers.accept || "").includes("text/html")) return false;
  const locale = request.artifactyLocale || localeFromUrl(url);
  const signedIn = Boolean(request.artifactyCurrentUser);
  if (!signedIn && request.artifactyUserCount > 0) {
    sendRedirect(response, loginHref(url.pathname + url.search, locale));
    return true;
  }
  const idSegment = pathname.split("/")[2];
  const requestAccessPath = idSegment ? `/artifacts/${idSegment}/request-access` : "";
  sendHtml(response, renderArtifactUnavailablePage({ user: request.artifactyCurrentUser || null, locale, currentPath: pathname, requestAccessPath }), 404, request.method === "HEAD");
  return true;
}

// Only same-site paths may follow sign-in, so the parameter cannot send a
// signed-in user to another site. Pages about signing in are excluded to
// avoid loops.
export function safeNextPath(value) {
  if (typeof value !== "string" || value.length > 2048 || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\") || /[\u0000-\u001f\\]/.test(value)) return null;
  let parsed;
  try { parsed = new URL(value, "http://artifacty.local"); } catch { return null; }
  if (parsed.origin !== "http://artifacty.local") return null;
  if (["/login", "/logout"].includes(parsed.pathname)) return null;
  return parsed.pathname + parsed.search;
}

function loginHref(nextPath, locale) {
  const next = safeNextPath(nextPath);
  const target = localizedHref("/login", locale);
  if (!next) return target;
  return `${target}${target.includes("?") ? "&" : "?"}next=${encodeURIComponent(next)}`;
}

async function handleRequestWithContext(args) {
  const { request, store } = args;
  let networkSharedArtifact;
  try { assertNetworkAccess(store, request.artifactyClientAddress); }
  catch (cause) {
    const requestedPath = new URL(request.url, "http://artifacty.local").pathname;
    const match = /^\/s\/([A-Za-z0-9_-]{43})(?:\/raw)?$/.exec(requestedPath);
    if (cause.code !== "IP_NOT_ALLOWED" || !["GET", "HEAD"].includes(request.method) || !getNetworkPolicy(store).allowSharedLinks) throw cause;
    // A shared page loads the package's public stylesheets, scripts and icon.
    // They carry no store data, so admit them without a capability; otherwise
    // a blocked viewer gets an unstyled page with no viewer script.
    if (!match && !isPublicStaticPath(requestedPath)) throw cause;
    // Authenticate the capability before admitting an otherwise blocked peer.
    if (match) networkSharedArtifact = await resolveShareLink(store, match[1]);
  }
  args = { ...args, networkSharedArtifact };
  const pathname = decodePathname(new URL(request.url, "http://artifacty.local").pathname);
  if (!isBrowserPath(pathname)) return handleScopedRequest(args);
  const [settings, display] = await Promise.all([getLanguageSettings(store), getDisplaySettings(store)]);
  return runWithDisplaySettings(display, () => runWithLanguageSettings(settings, () => handleScopedRequest(args)));
}

async function handleScopedRequest({ request, response, store, host, port, security = securityConfig(), mcpHttp = false, webUpdater, smtpSender = sendSmtpMail, networkSharedArtifact, publicBaseUrl }) {
  const url = new URL(request.url, `http://${request.headers.host || `${host}:${port}`}`);
  const pathname = decodePathname(url.pathname);
  const baseUrl = publicBaseUrl || (process.env.ARTIFACTY_URL ? normalizePublicBaseUrl(process.env.ARTIFACTY_URL) : `http://${host}:${port}`);
  const authToken = url.searchParams.get("token") || "";
  const currentPath = `${url.pathname}${url.search}`;
  const browserPage = isBrowserPath(pathname);
  let locale = localeFromUrl(url);
  if (browserPage) {
    const explicit = url.searchParams.get("lang");
    const cookie = parseCookies(request.headers.cookie).artifacty_locale;
    const enabled = enabledLocales();
    locale = enabled.includes(explicit) ? explicit
      : enabled.includes(cookie) ? cookie : defaultLocale();
    // Only this request-local URL changes. Keep the original path for links,
    // and leave API and artifact bytes independent of browser preferences.
    url.searchParams.set("lang", locale);
    response.setHeader("cache-control", "no-store");
    response.setHeader("vary", "Cookie");
    if (enabled.includes(explicit)) {
      response.setHeader("set-cookie", `artifacty_locale=${explicit}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${usesSecureCookies(request) ? "; Secure" : ""}`);
    }
  }
  request.artifactyLocale = locale;
  const headOnly = request.method === "HEAD";
  const method = headOnly ? "GET" : request.method;

  if (method === "GET" && (pathname === "/favicon.svg" || pathname === "/favicon.ico")) {
    response.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "public, max-age=86400", "x-content-type-options": "nosniff" });
    response.end(headOnly ? undefined : FAVICON_SVG);
    return;
  }
  if (method === "GET" && pathname === "/assets/categories.js") {
    return sendJavaScriptFile(response, path.join(PACKAGE_ROOT, "src", "client", "categories.js"), headOnly, request);
  }
  if (method === "GET" && pathname === "/assets/team-members.js") {
    return sendJavaScriptFile(response, path.join(PACKAGE_ROOT, "src", "client", "team-members.js"), headOnly, request);
  }
  if (method === "GET" && pathname === "/assets/artifact-defaults.js") {
    return sendJavaScriptFile(response, path.join(PACKAGE_ROOT, "src", "client", "artifact-defaults.js"), headOnly, request);
  }
  if (method === "GET" && pathname === "/assets/category-organizer.js") {
    return sendJavaScriptFile(response, path.join(PACKAGE_ROOT, "src", "client", "category-organizer.js"), headOnly, request);
  }
  if (method === "GET" && pathname === "/assets/explainers.js") {
    return sendJavaScriptFile(response, path.join(PACKAGE_ROOT, "src", "client", "explainers.js"), headOnly, request);
  }

  if (method === "GET" && pathname === "/assets/collections.js") {
    return sendJavaScriptFile(response, path.join(PACKAGE_ROOT, "src", "client", "collections.js"), headOnly, request);
  }
  if (method === "GET" && pathname === "/assets/update.js") {
    return sendJavaScriptFile(response, path.join(PACKAGE_ROOT, "src", "client", "update.js"), headOnly, request);
  }
  if (method === "GET" && pathname === "/assets/theme.js") {
    return sendJavaScriptFile(response, path.join(PACKAGE_ROOT, "src", "client", "theme.js"), headOnly, request);
  }
  if (method === "GET" && pathname === "/assets/comment-lines.js") {
    return sendJavaScriptFile(response, path.join(PACKAGE_ROOT, "src", "client", "comment-lines.js"), headOnly, request);
  }
  if (method === "GET" && pathname === "/assets/auto-apply.js") {
    return sendJavaScriptFile(response, path.join(PACKAGE_ROOT, "src", "client", "auto-apply.js"), headOnly, request);
  }
  if (method === "GET" && pathname === "/assets/sidebar-width.js") {
    return sendJavaScriptFile(response, path.join(PACKAGE_ROOT, "src", "client", "sidebar-width.js"), headOnly, request);
  }
  if (method === "GET" && pathname === "/assets/category-tree-boot.js") {
    return sendJavaScriptFile(response, path.join(PACKAGE_ROOT, "src", "client", "category-tree-boot.js"), headOnly, request);
  }
  if (method === "GET" && pathname === "/assets/sidebar.js") {
    return sendJavaScriptFile(response, path.join(PACKAGE_ROOT, "src", "client", "sidebar.js"), headOnly, request);
  }
  if (method === "GET" && pathname === "/assets/pretendard-variable.woff2") {
    const content = headOnly ? null : await readFile(path.join(PACKAGE_ROOT, "src", "client", "pretendard-variable.woff2"));
    response.writeHead(200, { "content-type": "font/woff2", "cache-control": "public, max-age=604800", "x-content-type-options": "nosniff" });
    return response.end(headOnly ? undefined : content);
  }
  if (method === "GET" && pathname === "/assets/ui-controls.css") {
    return sendStaticFile(response, path.join(PACKAGE_ROOT, "src", "client", "ui-controls.css"), headOnly, request, "text/css");
  }
  if (method === "GET" && pathname === "/assets/api-docs.js") {
    return sendJavaScriptFile(response, path.join(PACKAGE_ROOT, "src", "client", "api-docs.js"), headOnly, request);
  }

  const publicShareMatch = /^\/s\/([^/]+)(\/raw)?$/.exec(pathname);
  if (publicShareMatch && method === "GET") {
    const shared = networkSharedArtifact || await resolveShareLink(store, publicShareMatch[1]);
    response.setHeader("referrer-policy", "no-referrer");
    response.setHeader("cache-control", "no-store");
    const shareReader = networkSharedArtifact ? null : await sessionUserFromRequest(store, request);
    const collection = shared.version.format === "collection" ? await resolveCollection(shared.content, {
      readArtifact: (id, version) => networkSharedArtifact ? null : getArtifact(store, id, { version, access: accessContext(request, shareReader) })
    }) : null;
    if (collection) {
      shared.content = collectionContentForReader(collection);
      shared.artifact = { ...shared.artifact, content: shared.content };
    }
    if (publicShareMatch[2]) {
      const fileName = url.searchParams.get("file");
      const bundleFile = fileName ? readBundleFile(shared.artifact, shared.content, fileName) : null;
      if (fileName && !bundleFile) return sendJson(response, { error: "Not found" }, 404, headOnly);
      const raw = bundleFile || rawArtifactResponse(shared.artifact);
      response.writeHead(200, {
        "content-type": raw.contentType,
        "cache-control": "no-store",
        "content-security-policy": RAW_CONTENT_SECURITY_POLICY,
        "x-content-type-options": "nosniff",
        ...(bundleFile ? { "content-disposition": buildContentDisposition(bundleFile.contentType === "application/pdf" ? "inline" : "attachment", bundleFile.fileName) } : {})
      });
      response.end(headOnly ? undefined : raw.body);
      return;
    }
    // Pass only display fields, never the source id, ownership, metadata, or history.
    return sendHtml(response, renderSharedArtifactPage({
      artifact: { title: shared.artifact.title, artifactType: shared.artifact.artifactType },
      version: { version: shared.version.version, format: shared.version.format, contentType: shared.version.contentType },
      content: shared.content, baseUrl, locale, collection,
      sharePath: `/s/${encodeURIComponent(publicShareMatch[1])}`
    }), 200, headOnly);
  }

  if (method === "GET" && pathname === EDITOR_CLIENT_PATH) {
    return sendJavaScriptFile(response, editorClientFilePath(PACKAGE_ROOT), headOnly, request);
  }

  if (method === "GET" && pathname === REACT_BUNDLE_PATH) {
    return sendJavaScriptFile(response, reactBundleFilePath(PACKAGE_ROOT), headOnly, request);
  }

  if (method === "GET" && pathname === VIEWER_CLIENT_PATH) {
    return sendJavaScriptFile(response, viewerClientFilePath(PACKAGE_ROOT), headOnly, request);
  }

  if (method === "GET" && pathname.startsWith("/vendor/npm/")) {
    const packageName = pathname.slice("/vendor/npm/".length);
    const vendorPath = editorVendorPath(packageName, PACKAGE_ROOT);
    if (!vendorPath) {
      return sendJson(response, { error: "Not found" }, 404, headOnly);
    }
    return sendJavaScriptFile(response, vendorPath, headOnly, request);
  }

  if (method === "GET" && pathname === "/openapi.json") {
    response.writeHead(200, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff"
    });
    response.end(headOnly ? undefined : `${JSON.stringify(buildOpenApiDocument({ baseUrl }), null, 2)}\n`);
    return;
  }

  if (method === "GET" && pathname === "/docs/api") {
    return sendHtml(response, renderApiDocsHtml({ baseUrl, locale, currentPath: `${url.pathname}${url.search}${url.hash}` }), 200, headOnly);
  }

  const userCount = await countUsers(store);
  let currentUser = userCount > 0 ? await sessionUserFromRequest(store, request) : null;
  request.artifactyUserCount = userCount;
  request.artifactyCurrentUser = currentUser;
  if (currentUser?.passwordResetRequired && !["/account/password", "/logout"].includes(pathname)) {
    return sendRedirect(response, "/account/password?required=1");
  }

  // First-admin setup is the way into a store that has no accounts. When an
  // API token is configured, setup needs that token too, so nobody who can
  // merely reach the server can claim the administrator account.
  const setupTokenRequired = userCount === 0 && Boolean(security.apiToken);
  const loginPage = (options) => {
    const html = renderLoginPage(options);
    return options.setup && setupTokenRequired ? withSetupTokenField(html, options.locale, options.setupToken) : html;
  };

  if (method === "GET" && pathname === "/login") {
    const queryToken = url.searchParams.get("token") || "";
    return sendHtml(response, loginPage({
      baseUrl,
      setup: userCount === 0,
      next: safeNextPath(url.searchParams.get("next")) || "",
      locale,
      currentPath: currentPathWithoutToken(url),
      setupToken: setupTokenRequired && tokensEqual(queryToken, security.apiToken) ? queryToken : ""
    }), 200, headOnly);
  }

  if (method === "POST" && pathname === "/login") {
    assertBrowserFormOrigin(request);
    await enforceRateLimit({ store, host, request, bucket: "auth" });
    const body = await readFormBody(request, LOGIN_BODY_LIMIT_BYTES);
    const bodyLocale = localeFromBodyOrUrl(body, url);
    const email = body.email;
    const password = body.password;
    const next = safeNextPath(body.next);
    let user;
    if (userCount === 0) {
      if (setupTokenRequired && !tokensEqual(requestToken({ request, url, body }), security.apiToken)) {
        return sendHtml(response, loginPage({
          baseUrl,
          setup: true,
          error: createI18n(bodyLocale).t("login.setupTokenInvalid"),
          next: next || "",
          locale: bodyLocale,
          currentPath: "/login"
        }), 401);
      }
      user = await createFirstAdminUser(store, { email, name: body.name || email, password });
    } else {
      user = await verifyUserPassword(store, email, password);
    }
    if (!user) {
      return sendHtml(response, renderLoginPage({
        baseUrl,
        setup: false,
        error: createI18n(bodyLocale).t("auth.invalidCredentials"),
        next: next || "",
        locale: bodyLocale,
        currentPath
      }), 401);
    }
    const session = await createSession(store, user.id);
    return sendRedirect(response, user.passwordResetRequired ? localizedHref("/account/password?required=1", bodyLocale) : next || localizedHref("/account", bodyLocale), {
      "set-cookie": sessionCookie(session.token, usesSecureCookies(request))
    });
  }

  if (method === "POST" && pathname === "/logout") {
    assertBrowserFormOrigin(request);
    await revokeSession(store, sessionTokenFromRequest(request));
    return sendRedirect(response, "/login", {
      "set-cookie": clearSessionCookie(usesSecureCookies(request))
    });
  }

  // With an API token configured and no accounts yet, the token is the only
  // credential. Browser pages, raw bytes and frames then need it too, or a
  // reader on the network could browse every artifact without it. Signed-in
  // sessions and the default loopback setup without a token are unaffected.
  if (setupTokenRequired && method === "GET" && needsBrowserReadToken(pathname)) {
    const token = requestToken({ request, url, body: {} });
    const sharedToken = tokensEqual(token, security.apiToken);
    // Page links do not carry ?token=, so a browser that opened one page with
    // the shared token keeps a derived, read-only cookie for the next ones.
    const readCookie = createHmac("sha256", security.apiToken).update("artifacty-browser-read").digest("hex");
    if (sharedToken && url.searchParams.has("token")) {
      response.setHeader("set-cookie", `${READ_COOKIE}=${readCookie}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${7 * 24 * 60 * 60}${usesSecureCookies(request) ? "; Secure" : ""}`);
    }
    if (!sharedToken && !tokensEqual(parseCookies(request.headers.cookie || "")[READ_COOKIE] || "", readCookie) && !await authenticateApiToken(store, token)) {
      if (isBrowserPath(pathname) && !pathname.endsWith("/raw")) {
        return sendRedirect(response, loginHref(currentPathWithoutToken(url), locale));
      }
      throw Object.assign(new Error("Artifacty authentication required"), { code: "AUTH_REQUIRED", statusCode: 401 });
    }
  }

  if (method === "GET" && pathname === "/account/password") {
    if (!currentUser) {
      return sendRedirect(response, "/login");
    }
    return sendHtml(response, renderPasswordPage({
      baseUrl,
      user: currentUser,
      required: currentUser.passwordResetRequired || url.searchParams.get("required") === "1",
      locale,
      currentPath
    }), 200, headOnly);
  }

  if (method === "POST" && pathname === "/account/password") {
    assertBrowserFormOrigin(request);
    if (!currentUser) {
      return sendRedirect(response, "/login");
    }
    const body = await readFormBody(request, SMALL_FORM_BODY_LIMIT_BYTES);
    const bodyLocale = localeFromBodyOrUrl(body, url);
    if (body.newPassword !== body.confirmPassword) {
      return sendHtml(response, renderPasswordPage({
        baseUrl,
        user: currentUser,
        required: currentUser.passwordResetRequired,
        error: createI18n(bodyLocale).t("password.mismatch"),
        locale: bodyLocale,
        currentPath
      }), 400);
    }
    try {
      if (typeof body.currentPassword !== "string" || !body.currentPassword) {
        throw Object.assign(new Error("Current password is required"), { statusCode: 400, code: "CURRENT_PASSWORD_REQUIRED" });
      }
      const updatedUser = await changeUserPassword(store, currentUser.id, {
        currentPassword: body.currentPassword,
        newPassword: body.newPassword,
        // Other sessions of this user end; the one that changed the password stays.
        keepSessionId: currentUser.sessionId
      });
      return sendHtml(response, renderPasswordPage({
        baseUrl,
        user: updatedUser,
        success: createI18n(bodyLocale).t("password.changed"),
        locale: bodyLocale,
        currentPath
      }));
    } catch (error) {
      if ((error.statusCode || 500) >= 500) {
        throw error;
      }
      return sendHtml(response, renderPasswordPage({
        baseUrl,
        user: currentUser,
        required: currentUser.passwordResetRequired,
        error: error.message,
        locale,
        currentPath
      }), error.statusCode || 400);
    }
  }

  if (method === "GET" && pathname === "/account") {
    if (!currentUser) {
      return sendRedirect(response, "/login");
    }
    const tokens = await listApiTokens(store, currentUser.id);
    const privateArtifactsPage = await listArtifactsPage(store, {
      visibility: "private",
      ownerUserId: currentUser.id,
      includeArchived: true,
      limit: 100,
      access: { userId: currentUser.id, role: currentUser.role, anonymous: false }
    });
    return sendHtml(response, renderAccountPage({
      baseUrl,
      user: currentUser,
      tokens,
      privateArtifacts: privateArtifactsPage.artifacts,
      preferences: await getUserPreferences(store, currentUser.id),
      locale,
      currentPath
    }), 200, headOnly);
  }

  if (method === "POST" && pathname === "/account/tokens") {
    assertBrowserFormOrigin(request);
    if (!currentUser) {
      return sendRedirect(response, "/login");
    }
    await enforceRateLimit({ store, host, request, bucket: "write" });
    const body = await readFormBody(request, SMALL_FORM_BODY_LIMIT_BYTES);
    const requestedScopes = [];
    if (body.scopeRead !== undefined) {
      requestedScopes.push("read");
    }
    if (body.scopeWrite !== undefined) {
      requestedScopes.push("write");
    }
    if (body.scopeAdmin !== undefined) {
      requestedScopes.push("admin");
    }
    const created = await createApiToken(store, currentUser.id, {
      name: body.name,
      scopes: requestedScopes.length > 0 ? requestedScopes : undefined
    });
    const tokens = await listApiTokens(store, currentUser.id);
    return sendHtml(response, renderAccountPage({
      baseUrl,
      user: currentUser,
      tokens,
      createdToken: created.token,
      locale,
      currentPath: "/account"
    }));
  }

  if (method === "POST" && pathname === "/account/preferences") {
    assertBrowserFormOrigin(request);
    if (!currentUser) {
      return sendRedirect(response, "/login");
    }
    await enforceRateLimit({ store, host, request, bucket: "write" });
    const body = await readFormBody(request, SMALL_FORM_BODY_LIMIT_BYTES);
    request.artifactyAuth = await requireBrowserWriteAuth({ store, request, url, body, config: security, currentUser });
    await setUserPreferences(store, currentUser.id, { categoryDragDefault: body.categoryDragDefault }, { audit: auditContext(request, "web") });
    return sendRedirect(response, localizedHref("/account", localeFromBodyOrUrl(body, url)));
  }

  const tokenRevokeMatch = /^\/account\/tokens\/([^/]+)\/revoke$/.exec(pathname);
  if (tokenRevokeMatch && method === "POST") {
    assertBrowserFormOrigin(request);
    if (!currentUser) {
      return sendRedirect(response, "/login");
    }
    await revokeApiToken(store, tokenRevokeMatch[1], currentUser.id);
    return sendRedirect(response, "/account");
  }

  const browserAccess = accessContext(request, currentUser);
  if (pathname === "/admin/email") {
    if (!currentUser) throw Object.assign(new Error("An administrator browser session is required"), { statusCode: 401 });
    requireAdmin(currentUser);
    const emailPage = async (extra = {}) => renderAdminEmailPage({
      baseUrl, user: currentUser, locale, currentPath: "/admin/email", settings: await getSmtpSettings(store), ...extra
    });
    if (method === "GET") return sendHtml(response, await emailPage(), 200, headOnly);
    if (method === "POST") {
      assertSameOrigin(request);
      await enforceRateLimit({ store, host, request, bucket: "write" });
      const body = await readFormBody(request, 16 * 1024);
      try {
        await saveSmtpSettings(store, {
          enabled: body.enabled === "on" || body.enabled === "true", host: body.host || "", port: Number(body.port),
          tlsMode: body.tlsMode, username: body.username || "", from: body.from || "", password: body.password || ""
        }, { access: browserAccess, audit: { surface: "web", actor: currentUser.email, userId: currentUser.id } });
        return sendRedirect(response, localizedHref("/admin/email", localeFromBodyOrUrl(body, url)));
      } catch (error) {
        if (error.statusCode !== 400) throw error;
        return sendHtml(response, await emailPage({ error: createI18n(locale).t(error.code === "SMTP_PASSWORD_REQUIRED" ? "smtp.passwordRequired" : "smtp.invalidSettings") }), 400);
      }
    }
    return sendJson(response, { error: "Method not allowed" }, 405, headOnly);
  }
  if (pathname === "/admin/display") {
    if (!currentUser) throw Object.assign(new Error("An administrator browser session is required"), { statusCode: 401 });
    requireAdmin(currentUser);
    response.setHeader("cache-control", "no-store");
    const renderDisplay = async (extra = {}) => renderAdminDisplayPage({
      baseUrl, user: currentUser, locale, currentPath: "/admin/display", settings: await getDisplaySettings(store), ...extra
    });
    if (method === "GET") return sendHtml(response, await renderDisplay(), 200, headOnly);
    if (method === "POST") {
      assertSameOrigin(request);
      await enforceRateLimit({ store, host, request, bucket: "write" });
      try {
        const body = await readFormBody(request, 4096);
        const settings = await saveDisplaySettings(store, { timeZone: body.timeZone }, {
          audit: { surface: "web", actor: currentUser.email, userId: currentUser.id }
        });
        if (request.headers.accept === "application/json") return sendJson(response, { ok: true, timeZone: settings.timeZone });
        return sendRedirect(response, localizedHref("/admin/display", localeFromBodyOrUrl(body, url)));
      } catch (error) {
        if (error.statusCode !== 400) throw error;
        if (request.headers.accept === "application/json") return sendJson(response, { error: error.message, code: error.code }, 400);
        return sendHtml(response, await renderDisplay({ error: error.message }), 400, headOnly);
      }
    }
    return sendJson(response, { error: "Method not allowed" }, 405, headOnly);
  }
  if (["/admin/languages", "/admin/languages/import", "/admin/languages/template"].includes(pathname)) {
    if (!currentUser) throw Object.assign(new Error("An administrator browser session is required"), { statusCode: 401 });
    requireAdmin(currentUser);
    if (method === "GET" && pathname === "/admin/languages/template") {
      response.setHeader("content-disposition", 'attachment; filename="artifacty-language-template.json"');
      return sendJson(response, { locale: "en", nativeName: "English", messages: TRANSLATIONS.en }, 200, headOnly);
    }
    const renderLanguages = async (extra = {}) => renderAdminLanguagesPage({
      baseUrl, user: currentUser, locale, currentPath: "/admin/languages",
      settings: await getLanguageSettings(store), ...extra
    });
    if (method === "GET" && pathname === "/admin/languages") return sendHtml(response, await renderLanguages(), 200, headOnly);
    if (method === "POST" && pathname !== "/admin/languages/template") {
      assertSameOrigin(request);
      await enforceRateLimit({ store, host, request, bucket: "write" });
      try {
        // URL encoding can use three bytes for each byte of the JSON text.
        const body = await readFormBody(request, 3 * 512 * 1024 + 1024);
        const options = { access: browserAccess, audit: { surface: "web", actor: currentUser.email, userId: currentUser.id } };
        if (pathname.endsWith("/import")) {
          if (Buffer.byteLength(String(body.pack || ""), "utf8") > 512 * 1024) {
            throw Object.assign(new Error(createI18n(locale).t("languageAdmin.tooLarge")), { statusCode: 413 });
          }
          let pack;
          try { pack = JSON.parse(body.pack); }
          catch { throw Object.assign(new Error(createI18n(locale).t("languageAdmin.invalidJson")), { statusCode: 400 }); }
          await importLanguagePack(store, pack, options);
        } else {
          await saveLanguageSettings(store, { defaultLocale: body.defaultLocale, enabledLocales: body.enabledLocales || [] }, options);
        }
        return sendRedirect(response, "/admin/languages");
      } catch (error) {
        if (![400, 413].includes(error.statusCode)) throw error;
        return sendHtml(response, await renderLanguages({ error: error.message }), error.statusCode);
      }
    }
    return sendJson(response, { error: "Method not allowed" }, 405, headOnly);
  }
  if (["/admin/update", "/admin/update/status", "/admin/update/check", "/admin/update/start"].includes(pathname)) {
    if (!currentUser) throw Object.assign(new Error("An administrator browser session is required"), { statusCode: 401 });
    requireAdmin(currentUser);
    response.setHeader("cache-control", "no-store");
    const updater = webUpdater || createWebUpdater({ home: store.home, packageRoot: PACKAGE_ROOT, database: store.database });
    const session = sessionTokenFromRequest(request);
    if (method === "GET" && pathname === "/admin/update/status") return sendJson(response, await updater.status(session), 200, headOnly);
    if (method === "GET" && pathname === "/admin/update") {
      return sendHtml(response, renderAdminUpdatePage({ baseUrl, user: currentUser, locale, currentPath, status: await updater.status(session) }), 200, headOnly);
    }
    if (method === "POST" && ["/admin/update/check", "/admin/update/start"].includes(pathname)) {
      assertLocalOrigin(request);
      if (!isExpectedOrigin(request)) throw Object.assign(new Error("An exact same-origin request is required"), { statusCode: 403, code: "UPDATE_ORIGIN_REQUIRED" });
      await enforceRateLimit({ store, host, request, bucket: "write" });
      const body = await readFormBody(request);
      if (pathname.endsWith("/check")) {
        const status = await updater.check(session);
        return sendHtml(response, renderAdminUpdatePage({ baseUrl, user: currentUser, locale: localeFromBodyOrUrl(body, url), currentPath: "/admin/update", status }));
      }
      await updater.start({ session, confirmationId: body.confirmationId, targetVersion: body.targetVersion, confirmUpdate: body.confirmUpdate });
      return sendRedirect(response, localizedHref("/admin/update", localeFromBodyOrUrl(body, url)));
    }
    return sendJson(response, { error: "Method not allowed" }, 405, headOnly);
  }
  const browserAudit = { surface: "web", actor: currentUser?.email, userId: currentUser?.id };
  const adminAccessPage = async (extra = {}) => renderAdminAccessPage({
    ...await (async () => {
      const state = await getArtifactDefaultsState(store);
      return { artifactDefaults: state.defaults, artifactDefaultsCorrupt: state.corrupt };
    })(),
    savedSection: url.searchParams.get("saved") || "",
    baseUrl, user: currentUser, mode: await getAccessMode(store),
    teams: await listTeams(store), users: await listUsers(store),
    networkPolicy: await getNetworkPolicy(store), pendingNetworkPolicy: await getPendingNetworkPolicy(store),
    shareLinkPolicy: await getShareLinkPolicy(store), currentIp: request.artifactyClientAddress,
    locale, currentPath, ...extra
  });
  const adminAccessPaths = ["/admin/access", "/admin/access/preview", "/admin/access/network", "/admin/access/network/confirm", "/admin/access/network/rollback", "/admin/access/share-links", "/admin/access/artifact-defaults", "/admin/teams", "/admin/samples/install", "/admin/samples/remove"];
  if (adminAccessPaths.includes(pathname) || /^\/admin\/teams\/[^/]+\/members$/.test(pathname)) {
    if (!currentUser) return sendRedirect(response, "/login");
    requireAdmin(currentUser);
    if (method === "GET" && pathname === "/admin/access") {
      const selectedMode = url.searchParams.get("mode");
      const preview = ["public", "private"].includes(selectedMode)
        ? await previewAccessMode(store, selectedMode, { access: browserAccess }) : null;
      return sendHtml(response, await adminAccessPage({ preview }), 200, headOnly);
    }
    if (method === "POST") {
      assertLocalOrigin(request);
      if (pathname.startsWith("/admin/access")) assertSameOrigin(request);
      request.artifactyAuth = await requireBrowserWriteAuth({ store, request, url, config: security, currentUser });
      await enforceRateLimit({ store, host, request, bucket: "write" });
      const body = await readFormBody(request);
      const options = { access: browserAccess, audit: browserAudit, remoteAddress: request.artifactyClientAddress };
      if (pathname === "/admin/access/preview") {
        return sendHtml(response, renderAccessModePreviewPage({
          baseUrl, user: currentUser, locale: localeFromBodyOrUrl(body, url), currentPath: "/admin/access/preview",
          ...await previewAccessMode(store, body.mode, options)
        }), 200, headOnly);
      } else if (pathname === "/admin/access") {
        await setAccessMode(store, body.mode, options);
      } else if (pathname === "/admin/access/network") {
        await stageNetworkPolicy(store, { allowedCidrs: body.allowedCidrs || "", allowSharedLinks: body.allowSharedLinks === "true" || body.allowSharedLinks === "on" }, options);
      } else if (pathname === "/admin/access/network/confirm") {
        await confirmNetworkPolicy(store, body.id, options);
      } else if (pathname === "/admin/access/network/rollback") {
        await rollbackNetworkPolicy(store, body.id, options);
      } else if (pathname === "/admin/access/share-links") {
        await setShareLinkPolicy(store, { enabledInPrivate: body.enabledInPrivate === "on" || body.enabledInPrivate === "true" }, options);
      } else if (pathname === "/admin/access/artifact-defaults") {
        await setArtifactDefaults(store, artifactDefaultsFromForm(body), options);
        return sendRedirect(response, localizedHref("/admin/access?saved=artifact-defaults#artifact-defaults", localeFromBodyOrUrl(body, url)));
      } else if (pathname === "/admin/samples/install") {
        await installSamples(store, options);
      } else if (pathname === "/admin/samples/remove") {
        await removeSamples(store, options);
      } else if (pathname === "/admin/teams") {
        await createTeam(store, { name: body.name }, options);
      } else {
        await setTeamMembers(store, pathname.split("/")[3], body.userIds || [], options);
      }
      return sendRedirect(response, localizedHref("/admin/access", localeFromBodyOrUrl(body, url)));
    }
  }

  // Every outcome returns the same status, page, and (padded) timing, so the
  // response never shows whether the artifact exists or the owner was told.
  const accessRequestMatch = /^\/artifacts\/([^/]+)\/request-access$/.exec(pathname);
  if (accessRequestMatch && method === "POST") {
    assertSameOrigin(request);
    const artifactId = accessRequestMatch[1];
    if (!currentUser && userCount > 0) return sendRedirect(response, loginHref(`/artifacts/${encodeURIComponent(artifactId)}`, locale));
    request.artifactyAuth = await requireBrowserWriteAuth({ store, request, url, config: security, currentUser });
    await enforceRateLimit({ store, host, request, bucket: "write" });
    const startedAt = Date.now();
    const body = await readFormBody(request, 4 * 1024);
    const responseLocale = localeFromBodyOrUrl(body, url);
    if (currentUser) await requestArtifactAccess(store, artifactId, { access: browserAccess, audit: browserAudit });
    const remaining = ACCESS_REQUEST_MIN_MS - (Date.now() - startedAt);
    if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));
    return sendHtml(response, renderAccessRequestSentPage({ user: currentUser, locale: responseLocale, currentPath: "/" }), 200);
  }

  const inboxReadMatch = /^\/inbox\/([^/]+)\/read$/.exec(pathname);
  if (pathname === "/inbox" || pathname === "/inbox/read-all" || inboxReadMatch) {
    if (!currentUser) return sendRedirect(response, "/login");
    if (method === "GET" && pathname === "/inbox") {
      return sendHtml(response, renderInboxPage({
        baseUrl, user: currentUser, ...await listNotifications(store, { access: browserAccess }), locale, currentPath
      }), 200, headOnly);
    }
    if (method === "POST" && (inboxReadMatch || pathname === "/inbox/read-all")) {
      assertLocalOrigin(request);
      request.artifactyAuth = await requireBrowserWriteAuth({ store, request, url, config: security, currentUser });
      await enforceRateLimit({ store, host, request, bucket: "write" });
      const body = await readFormBody(request, SMALL_FORM_BODY_LIMIT_BYTES);
      if (inboxReadMatch) await markNotificationRead(store, inboxReadMatch[1], { access: browserAccess });
      else await markAllNotificationsRead(store, { access: browserAccess });
      return sendRedirect(response, localizedHref("/inbox", localeFromBodyOrUrl(body, url)));
    }
  }

  const sharingMatch = /^\/artifacts\/([^/]+)\/(sharing|share-links)(?:\/([^/]+)\/revoke)?$/.exec(pathname);
  if (sharingMatch && (method === "GET" || method === "POST")) {
    if (!currentUser) return sendRedirect(response, "/login");
    const access = browserAccess;
    const artifact = await getArtifact(store, sharingMatch[1], { access });
    if (!artifact) return sendJson(response, { error: "Not found" }, 404, headOnly);
    if (currentUser.role !== "admin" && artifact.ownerUserId !== currentUser.id) {
      throw Object.assign(new Error("Only the owner or an administrator can manage sharing"), { statusCode: 403 });
    }
    let createdShareLink = null;
    if (method === "POST") {
      assertLocalOrigin(request);
      request.artifactyAuth = await requireBrowserWriteAuth({ store, request, url, config: security, currentUser });
      await enforceRateLimit({ store, host, request, bucket: "write" });
      const body = await readFormBody(request);
      const options = { access, audit: browserAudit };
      if (sharingMatch[2] === "sharing" && body.makePrivate !== undefined) {
        // The Make private form needs its confirmation checkbox.
        if (body.makePrivate !== "true" || body.confirmMakePrivate !== "true") {
          throw Object.assign(new Error("Confirm that you want to make this artifact private"), { statusCode: 400, code: "INVALID_INPUT" });
        }
        await makeArtifactPrivate(store, sharingMatch[1], options);
      } else if (sharingMatch[2] === "sharing") {
        // The form renders a permission select on every row, so unchecked
        // people and teams submit one too. Keep only the selected rows.
        const userIds = body.userIds || [];
        const teamIds = body.teamIds || [];
        const permissions = (prefix, selectedIds) => Object.fromEntries(Object.entries(body)
          .filter(([key]) => key.startsWith(prefix) && selectedIds.includes(key.slice(prefix.length)))
          .map(([key, value]) => [key.slice(prefix.length), value]));
        await setArtifactSharing(store, sharingMatch[1], {
          userIds, teamIds,
          userPermissions: permissions("userPermission:", userIds), teamPermissions: permissions("teamPermission:", teamIds)
        }, options);
      } else if (sharingMatch[3]) {
        await revokeShareLink(store, sharingMatch[1], sharingMatch[3], options);
      } else {
        const days = body.days === undefined ? 7 : Number(body.days);
        if (!Number.isInteger(days) || days < 1 || days > 365) {
          throw Object.assign(new Error("Expiry must be between 1 and 365 days"), { statusCode: 400 });
        }
        const version = !body.version || body.version === "latest" ? null : Number(body.version);
        createdShareLink = await createShareLink(store, sharingMatch[1], {
          version, expiresAt: body.expiresAt || new Date(Date.now() + days * 86400000).toISOString()
        }, options);
      }
      if (!createdShareLink) return sendRedirect(response, localizedHref(`/artifacts/${encodeURIComponent(sharingMatch[1])}/sharing`, localeFromBodyOrUrl(body, url)));
    }
    const report = await getArtifactAccessReport(store, sharingMatch[1], { access });
    const users = await listUsers(store);
    let collectionPreview = null;
    if (artifact.version.format === "collection") {
      const previewId = url.searchParams.get("previewUser") || "";
      const recipient = previewId ? users.find(user => user.id === previewId && user.active) : null;
      if (previewId && !recipient) throw Object.assign(new Error("Preview recipient not found"), { statusCode: 404 });
      const previewAccess = recipient ? { userId: recipient.id, role: recipient.role } : { anonymous: true };
      // This owner/admin-only page reports counts, never another user's child
      // titles, IDs, bodies or URLs. Actual child grants are checked separately.
      const original = await getStoredArtifact(store, artifact.id, { access });
      const preview = await resolveCollection(original.content, { readArtifact: (id, version) => getStoredArtifact(store, id, { version, access: previewAccess }) });
      const visible = preview.sections.reduce((sum, section) => sum + section.items.length, 0);
      collectionPreview = { userId: previewId, visible, total: visible + preview.unavailableCount, parentReadable: recipient ? report.users.find(user => user.id === previewId)?.permission !== "none" : report.anonymousRead };
    }
    const artifactDefaults = await getArtifactDefaults(store);
    return sendHtml(response, renderArtifactSharingPage({
      baseUrl, user: currentUser, artifact, collectionPreview,
      defaultSharePermission: artifactDefaults.sharePermission, autoShareTeams: artifactDefaults.autoShareTeams,
      sharing: await getArtifactSharing(store, sharingMatch[1], { access, includePermissions: true }),
      accessReport: report,
      networkPolicy: await getNetworkPolicy(store),
      shareLinks: await listShareLinks(store, sharingMatch[1], { access }),
      createdShareLink, shareLinkPolicy: await getShareLinkPolicy(store), mode: await getAccessMode(store),
      users, teams: await listTeams(store), locale, currentPath
    }), 200, headOnly);
  }

  if (method === "GET" && pathname === "/admin/backup") {
    if (!currentUser) {
      return sendRedirect(response, "/login");
    }
    requireAdmin(currentUser);
    return sendHtml(response, renderAdminBackupPage({
      baseUrl,
      user: currentUser,
      integrity: await checkStoreIntegrity(store),
      locale,
      currentPath
    }), 200, headOnly);
  }

  if (method === "GET" && pathname === "/admin/backup/export") {
    if (!currentUser) {
      return sendRedirect(response, "/login");
    }
    requireAdmin(currentUser);
    const exportScope = url.searchParams.get("scope") === "full" ? "full" : "artifacts";
    return sendBackupDownload(response, await exportStoreToString(store, { scope: exportScope }), headOnly, exportScope);
  }

  if (method === "POST" && pathname === "/admin/backup/import") {
    assertLocalOrigin(request);
    if (!currentUser) {
      return sendRedirect(response, "/login");
    }
    requireAdmin(currentUser);
    const body = await readFormBody(request, MAX_BACKUP_BYTES);
    try {
      const importResult = await importStoreFromString(store, body.backup || "", {
        confirm: body.confirm,
        forceUsers: body.forceUsers === "1" || body.forceUsers === "true"
      });
      return sendHtml(response, renderAdminBackupPage({
        baseUrl,
        user: currentUser,
        integrity: await checkStoreIntegrity(store),
        importResult,
        locale,
        currentPath: "/admin/backup"
      }));
    } catch (error) {
      if ((error.statusCode || 500) >= 500) {
        throw error;
      }
      return sendHtml(response, renderAdminBackupPage({
        baseUrl,
        user: currentUser,
        integrity: await checkStoreIntegrity(store),
        importError: error.message,
        locale,
        currentPath: "/admin/backup"
      }), error.statusCode || 400);
    }
  }

  if (method === "GET" && pathname === "/admin/users") {
    if (!currentUser) {
      return sendRedirect(response, "/login");
    }
    requireAdmin(currentUser);
    return sendHtml(response, renderAdminUsersPage({
      baseUrl,
      user: currentUser,
      users: await listUsers(store),
      locale,
      currentPath
    }), 200, headOnly);
  }

  if (method === "POST" && pathname === "/admin/users") {
    assertBrowserFormOrigin(request);
    if (!currentUser) {
      return sendRedirect(response, "/login");
    }
    requireAdmin(currentUser);
    const body = await readFormBody(request);
    await createUser(store, {
      email: body.email,
      name: body.name || body.email,
      role: body.role || "user",
      password: body.password,
      passwordResetRequired: body.passwordResetRequired === "on"
    });
    return sendRedirect(response, "/admin/users");
  }

  if (method === "POST" && pathname === "/admin/users/import") {
    assertBrowserFormOrigin(request);
    if (!currentUser) {
      return sendRedirect(response, "/login");
    }
    requireAdmin(currentUser);
    const body = await readFormBody(request);
    try {
      const importResult = await importUsersFromCsv(store, body.csv || "", {
        passwordResetRequired: true
      });
      return sendHtml(response, renderAdminUsersPage({
        baseUrl,
        user: currentUser,
        users: await listUsers(store),
        importResult,
        locale,
        currentPath: "/admin/users"
      }));
    } catch (error) {
      if ((error.statusCode || 500) >= 500) {
        throw error;
      }
      return sendHtml(response, renderAdminUsersPage({
        baseUrl,
        user: currentUser,
        users: await listUsers(store),
        importError: error.message,
        locale,
        currentPath: "/admin/users"
      }), error.statusCode || 400);
    }
  }

  const userPasswordResetMatch = /^\/admin\/users\/([^/]+)\/reset-password$/.exec(pathname);
  if (userPasswordResetMatch && method === "POST") {
    if (!currentUser) throw Object.assign(new Error("An administrator browser session is required"), { statusCode: 401 });
    requireAdmin(currentUser);
    assertSameOrigin(request);
    await enforceRateLimit({ store, host, request, bucket: "write" });
    const body = await readFormBody(request);
    const resetResult = await resetUserPassword(store, userPasswordResetMatch[1], {
      access: browserAccess, audit: { surface: "web", actor: currentUser.email, userId: currentUser.id }
    });
    resetResult.mailStatus = "not-configured";
    try {
      const smtp = await getSmtpDeliveryConfig(store);
      if (smtp.enabled) {
        const messages = createI18n(localeFromBodyOrUrl(body, url));
        await smtpSender(smtp, {
          to: resetResult.user.email,
          subject: messages.t("smtp.resetSubject"),
          text: messages.t("smtp.resetBody", { email: resetResult.user.email, password: resetResult.temporaryPassword })
        });
        resetResult.mailStatus = "sent";
      }
    } catch {
      // Reset already succeeded. Keep the one-time password available for
      // manual delivery, including when SMTP acceptance is uncertain.
      resetResult.mailStatus = "failed";
    }
    response.setHeader("cache-control", "no-store");
    return sendHtml(response, renderAdminUsersPage({
      baseUrl, user: currentUser, users: await listUsers(store), resetResult,
      locale: localeFromBodyOrUrl(body, url), currentPath: "/admin/users"
    }));
  }

  const userRoleMatch = /^\/admin\/users\/([^/]+)\/role$/.exec(pathname);
  if (userRoleMatch && method === "POST") {
    if (!currentUser) throw Object.assign(new Error("An administrator browser session is required"), { statusCode: 401 });
    requireAdmin(currentUser);
    assertLocalOrigin(request);
    if (!isExpectedOrigin(request)) {
      throw Object.assign(new Error("An exact same-origin request is required"), { statusCode: 403, code: "ROLE_ORIGIN_REQUIRED" });
    }
    await enforceRateLimit({ store, host, request, bucket: "write" });
    const body = await readFormBody(request);
    const bodyLocale = localeFromBodyOrUrl(body, url);
    try {
      await setUserRole(store, userRoleMatch[1], body.role, {
        access: browserAccess, audit: { surface: "web", actor: currentUser.email, userId: currentUser.id }
      });
      const destination = userRoleMatch[1] === currentUser.id && body.role === "user" ? "/account" : "/admin/users";
      return sendRedirect(response, localizedHref(destination, bodyLocale));
    } catch (error) {
      if (![400, 409].includes(error.statusCode)) throw error;
      return sendHtml(response, renderAdminUsersPage({
        baseUrl, user: currentUser, users: await listUsers(store), locale: bodyLocale, currentPath: "/admin/users",
        roleError: error.code === "LAST_ADMIN_REQUIRED" ? createI18n(bodyLocale).t("users.lastAdmin")
          : error.code === "INVALID_USER_ROLE" ? createI18n(bodyLocale).t("users.invalidRole") : error.message
      }), error.statusCode);
    }
  }

  const userActiveMatch = /^\/admin\/users\/([^/]+)\/(enable|disable)$/.exec(pathname);
  if (userActiveMatch && method === "POST") {
    assertBrowserFormOrigin(request);
    if (!currentUser) {
      return sendRedirect(response, "/login");
    }
    requireAdmin(currentUser);
    if (userActiveMatch[1] === currentUser.id && userActiveMatch[2] === "disable") {
      throw Object.assign(new Error("Admins cannot disable their own account"), {
        statusCode: 400,
        code: "SELF_DISABLE_BLOCKED"
      });
    }
    await setUserActive(store, userActiveMatch[1], userActiveMatch[2] === "enable");
    return sendRedirect(response, "/admin/users");
  }

  const adminVersionsMatch = /^\/admin\/artifacts\/([^/]+)\/versions$/.exec(pathname);
  if (adminVersionsMatch && method === "GET") {
    if (!currentUser) {
      return sendRedirect(response, "/login");
    }
    requireAdmin(currentUser);
    const artifact = await getArtifact(store, adminVersionsMatch[1], {
      version: url.searchParams.get("version") || undefined
    });
    return sendHtml(response, renderAdminArtifactVersionsPage({
      artifact,
      selectedVersion: artifact.version,
      content: artifact.content,
      baseUrl,
      user: currentUser,
      locale,
      currentPath
    }), 200, headOnly);
  }

  const adminVersionActionMatch = /^\/admin\/artifacts\/([^/]+)\/versions\/(\d+)\/(repair|delete)$/.exec(pathname);
  if (adminVersionActionMatch && method === "POST") {
    assertLocalOrigin(request);
    if (!currentUser) {
      return sendRedirect(response, "/login");
    }
    requireAdmin(currentUser);
    request.artifactyAuth = {
      type: "session",
      actor: currentUser.email,
      user: currentUser,
      role: currentUser.role
    };
    const body = await readFormBody(request);
    const bodyLocale = localeFromBodyOrUrl(body, url);
    const artifactId = adminVersionActionMatch[1];
    const versionNumber = Number(adminVersionActionMatch[2]);
    const action = adminVersionActionMatch[3];
    if (action === "repair") {
      await assertCollectionEditableReferences(store, artifactId, accessContext(request, currentUser), versionNumber, body.dropUnavailableReferences === "true");
      if (body.format === "collection" && body.dropUnavailableReferences === "true") body.content = await dropUnavailableCollectionReferences(store, body.content, accessContext(request, currentUser));
      await replaceArtifactVersion(store, artifactId, versionNumber, {
        content: body.content,
        format: body.format,
        reason: body.reason,
        metadata: {
          repairedVia: "artifacty-admin"
        },
        audit: auditContext(request, "web-admin")
      });
    } else {
      await deleteArtifactVersion(store, artifactId, versionNumber, {
        reason: body.reason,
        audit: auditContext(request, "web-admin")
      });
    }
    return sendRedirect(response, localizedHref(`/admin/artifacts/${encodeURIComponent(artifactId)}/versions`, bodyLocale));
  }

  if (method === "GET" && pathname === "/admin/webhooks") {
    if (!currentUser) {
      return sendRedirect(response, "/login");
    }
    requireAdmin(currentUser);
    const pendingSecret = consumePendingWebhookSecret(url.searchParams.get("secretNonce"));
    return sendHtml(response, renderAdminWebhooksPage({
      baseUrl,
      user: currentUser,
      webhooks: (await listWebhooks(store)).map(omitSecretHash),
      createdSecret: pendingSecret?.secret || null,
      createdWebhookId: pendingSecret?.webhookId || null,
      locale,
      currentPath
    }), 200, headOnly);
  }

  if (method === "POST" && pathname === "/admin/webhooks") {
    assertLocalOrigin(request);
    if (!currentUser) {
      return sendRedirect(response, "/login");
    }
    requireAdmin(currentUser);
    const body = await readFormBody(request);
    const created = await createWebhook(store, {
      url: body.url,
      eventTypes: splitTags(body.eventTypes),
      ownerUserId: currentUser.id,
      audit: auditContext(request, "web-admin")
    });
    const secretNonce = stashPendingWebhookSecret(created.id, created.secret);
    return sendRedirect(response, `/admin/webhooks?created=1&secretNonce=${encodeURIComponent(secretNonce)}&webhookId=${encodeURIComponent(created.id)}`);
  }

  const webhookDeleteMatch = /^\/admin\/webhooks\/([^/]+)\/delete$/.exec(pathname);
  if (webhookDeleteMatch && method === "POST") {
    assertLocalOrigin(request);
    if (!currentUser) {
      return sendRedirect(response, "/login");
    }
    requireAdmin(currentUser);
    await deleteWebhook(store, webhookDeleteMatch[1], { audit: auditContext(request, "web-admin") });
    return sendRedirect(response, "/admin/webhooks");
  }

  if (method === "GET" && pathname === "/admin/retention") {
    if (!currentUser) {
      return sendRedirect(response, "/login");
    }
    requireAdmin(currentUser);
    return sendHtml(response, renderAdminRetentionPage({
      baseUrl,
      user: currentUser,
      policy: await getRetentionPolicy(store),
      lastSweep: await lastRetentionSweep(store),
      locale,
      currentPath
    }), 200, headOnly);
  }

  if (method === "POST" && pathname === "/admin/retention") {
    assertLocalOrigin(request);
    if (!currentUser) {
      return sendRedirect(response, "/login");
    }
    requireAdmin(currentUser);
    const body = await readFormBody(request);
    await setRetentionPolicy(store, retentionPolicyFromForm(body), { audit: auditContext(request, "web-admin") });
    return sendRedirect(response, "/admin/retention?saved=1");
  }

  if (method === "POST" && pathname === "/admin/retention/run") {
    assertLocalOrigin(request);
    if (!currentUser) {
      return sendRedirect(response, "/login");
    }
    requireAdmin(currentUser);
    const body = await readFormBody(request);
    // Checkbox semantics: an unchecked checkbox is omitted from the form
    // body entirely, so the presence of any truthy value means "checked".
    const dryRun = body.dryRun === "1" || body.dryRun === "true" || body.dryRun === "on";
    const report = await runRetention(store, {
      dryRun,
      allowPurge: body.allowPurge === "1" || body.allowPurge === "true"
    });
    return sendHtml(response, renderAdminRetentionPage({
      baseUrl,
      user: currentUser,
      policy: await getRetentionPolicy(store),
      lastSweep: await lastRetentionSweep(store),
      report,
      locale,
      currentPath: "/admin/retention"
    }));
  }

  if (pathname === "/mcp") {
    if (!mcpHttp) {
      return sendJson(response, { error: "Not found" }, 404, headOnly);
    }
    // A browser page on another site must not reach the MCP endpoint (DNS
    // rebinding). Agents send no Origin; same-origin and configured origins
    // are allowed (MCP 2025-11-25 Streamable HTTP).
    if (request.headers.origin !== undefined && !isExpectedOrigin(request) && !mcpAllowedOrigins().includes(request.headers.origin)) {
      return sendJson(response, { error: "Origin not allowed for MCP", code: "MCP_ORIGIN_FORBIDDEN" }, 403, headOnly);
    }
    request.artifactyAuth = await requireRequestAuth({ store, request, url, config: security });
    return handleMcpHttpRequest({
      request,
      response,
      store,
      baseUrl,
      headOnly,
      method,
      host
    });
  }

  if (pathname.startsWith("/api/")) {
    // The category UI uses session-authenticated JSON requests. An explicitly
    // supplied token still takes precedence and retains its own scope limits.
    const categoryApi = pathname === "/api/category-teams" || pathname === "/api/categories" || pathname.startsWith("/api/categories/") ||
      pathname === "/api/category-artifacts" || pathname === "/api/category-memberships";
    request.artifactyAuth = categoryApi && currentUser && !requestToken({ request, url, body: {} })
      ? await requireBrowserWriteAuth({ store, request, url, body: {}, config: security, currentUser })
      : await requireRequestAuth({ store, request, url, config: security });
    // API permission checks and attribution follow the checked credential,
    // never a different account's browser cookie.
    currentUser = request.artifactyAuth.user || null;
  }

  if (method === "GET" && pathname === "/categories/organize") {
    if (!currentUser) return sendRedirect(response, localizedHref("/login", locale));
    return sendHtml(response, renderCategoryOrganizerPage({ user: currentUser, locale, currentPath }), 200, headOnly);
  }

  if (method === "GET" && pathname === "/categories") {
    if (!currentUser) return sendRedirect(response, localizedHref("/login", locale));
    const access = accessContext(request, currentUser);
    const artifactId = url.searchParams.get("artifactId") || undefined;
    const artifact = artifactId ? await getArtifact(store, artifactId, { access }) : null;
    return sendHtml(response, renderCategoriesPage({ categories: await listCategories(store, { access, artifactId }), teams: await listCategoryTeams(store, { access }), artifact, user: currentUser, locale, currentPath }), 200, headOnly);
  }

  if (method === "GET" && pathname === "/api/category-teams") {
    await requireApiScope(store, request, "read");
    return sendJson(response, { teams: await listCategoryTeams(store, { access: accessContext(request, null) }) }, 200, headOnly);
  }
  if (pathname === "/api/categories" && method === "GET") {
    await requireApiScope(store, request, "read");
    const access = accessContext(request, null);
    const categories = await listCategories(store, { access, artifactId: url.searchParams.get("artifactId") || undefined });
    return sendJson(response, { categories, preferences: await getUserPreferences(store, access.userId) }, 200, headOnly);
  }
  if (method === "GET" && pathname === "/api/category-artifacts") {
    await requireApiScope(store, request, "read");
    const access = accessContext(request, null);
    const params = url.searchParams;
    const flag = (name) => ["true", "1"].includes(params.get(name) || "");
    const integer = (name, min, max, fallback) => {
      if (!params.has(name)) return fallback;
      const value = Number(params.get(name));
      if (!Number.isInteger(value) || value < min || value > max) {
        throw Object.assign(new Error(`${name} must be an integer from ${min} to ${max}`), { statusCode: 400, code: "INVALID_INPUT" });
      }
      return value;
    };
    const offset = integer("offset", 0, 1_000_000, 0);
    const limit = integer("limit", 1, 100, 50);
    const query = params.get("query") || undefined;
    const page = await listArtifactsPage(store, {
      query,
      mode: query ? "keyword" : undefined,
      categoryId: params.get("categoryId") || undefined,
      uncategorized: flag("uncategorized"),
      includeArchived: flag("includeArchived"),
      offset,
      limit,
      access
    });
    const memberships = await listArtifactCategoryIds(store, page.artifacts.map((artifact) => artifact.id), { access });
    return sendJson(response, {
      artifacts: page.artifacts.map((artifact) => ({
        id: artifact.id,
        title: artifact.title,
        artifactType: artifact.artifactType,
        format: artifact.format,
        updatedAt: artifact.updatedAt,
        tags: artifact.tags || [],
        archived: Boolean(artifact.archivedAt),
        categoryIds: memberships.get(artifact.id) || []
      })),
      offset,
      limit,
      total: page.total,
      hasMore: offset + page.artifacts.length < page.total
    }, 200, headOnly);
  }
  if (method === "POST" && pathname === "/api/category-memberships") {
    assertBrowserFormOrigin(request);
    await requireApiScope(store, request, "write");
    await enforceRateLimit({ store, host, request, bucket: "write" });
    const body = await readJsonBody(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw Object.assign(new Error("Request body must be a JSON object"), { statusCode: 400, code: "INVALID_INPUT" });
    }
    if (body.dryRun !== undefined && typeof body.dryRun !== "boolean") {
      throw Object.assign(new Error("dryRun must be true or false"), { statusCode: 400, code: "INVALID_INPUT" });
    }
    return sendJson(response, await setCategoryMemberships(store, body.changes, {
      access: accessContext(request, null),
      audit: auditContext(request, "http-api"),
      dryRun: body.dryRun === true
    }));
  }
  const categoryMatch = /^\/api\/categories\/([^/]+)$/.exec(pathname);
  const categoryArtifactMatch = /^\/api\/categories\/([^/]+)\/artifacts\/([^/]+)$/.exec(pathname);
  if ((pathname === "/api/categories" && method === "POST") ||
      (categoryMatch && ["PATCH", "DELETE"].includes(method)) ||
      (categoryArtifactMatch && ["PUT", "DELETE"].includes(method))) {
    assertBrowserFormOrigin(request);
    await requireApiScope(store, request, "write");
    await enforceRateLimit({ store, host, request, bucket: "write" });
    const options = { access: accessContext(request, null), audit: auditContext(request, "http-api") };
    if (categoryArtifactMatch) return sendJson(response, await setCategoryArtifact(store, categoryArtifactMatch[1], categoryArtifactMatch[2], method === "PUT", options));
    if (method === "DELETE") return sendJson(response, await deleteCategory(store, categoryMatch[1], options));
    const body = await readJsonBody(request);
    if (method === "PATCH") return sendJson(response, await updateCategory(store, categoryMatch[1], { ...(Object.hasOwn(body, "name") ? { name: body.name } : {}), ...(Object.hasOwn(body, "parentId") ? { parentId: body.parentId } : {}) }, options));
    return sendJson(response, await createCategory(store, { name: body.name, scope: body.scope, teamId: body.teamId, ...(Object.hasOwn(body, "parentId") ? { parentId: body.parentId } : {}) }, options), 201);
  }

  if (method === "GET" && pathname === "/health") {
    // `store` keeps updaters from 0.20.x and earlier working: they run on this
    // host and accept a new release only when /health reports the store path.
    return sendJson(response, { ok: true, name: "artifacty", storeId: storeIdentity(store.home), ...(isSameHostRequest(request) ? { store: store.home } : {}), databaseBackend: store.databaseBackend || "sqlite" }, 200, headOnly);
  }

  if (!currentUser && await getAccessMode(store) === "private" &&
      (["/", "/new", "/collections/new", "/import"].includes(pathname) || pathname.startsWith("/artifacts/"))) {
    const requested = new URL(request.url, "http://artifacty.local");
    return sendRedirect(response, method === "GET" ? loginHref(requested.pathname + requested.search, locale) : localizedHref("/login", locale));
  }

  if (method === "GET" && pathname === "/") {
    const access = accessContext(request, currentUser);
    const resolved = await resolveListFilters(store, url, access);
    const filters = {
      ...resolved,
      groupBy: url.searchParams.get("groupBy") || "",
      limit: url.searchParams.get("limit") || undefined,
      offset: url.searchParams.get("offset") || undefined
    };
    const page = await listArtifactsPage(store, {
      categoryId: filters.categoryId || undefined,
      query: filters.query || undefined,
      tag: filters.tag || undefined,
      sourceAgent: filters.sourceAgent || undefined,
      artifactType: filters.artifactType || undefined,
      publisher: filters.publisher || undefined,
      createdAfter: filters.createdAfter || undefined,
      createdBefore: filters.createdBefore || undefined,
      reviewStatus: filters.reviewStatus || undefined,
      relatedTo: filters.relatedTo || undefined,
      relation: filters.relation || undefined,
      mode: filters.mode || undefined,
      includeArchived: filters.includeArchived,
      limit: filters.limit,
      offset: filters.offset,
      access
    });
    const savedViews = await listSavedViews(store, { access });
    return sendHtml(response, renderDashboard({
      artifacts: page.artifacts,
      baseUrl,
      filters,
      pagination: page,
      locale,
      currentPath,
      user: currentUser,
      savedViews,
      categories: currentUser ? await listCategories(store, { access }) : [],
      embeddingsAvailable: embeddingsAvailable()
    }), 200, headOnly);
  }

  if (method === "POST" && pathname === "/views") {
    assertLocalOrigin(request);
    const body = await readFormBody(request, SMALL_FORM_BODY_LIMIT_BYTES);
    const bodyLocale = localeFromBodyOrUrl(body, url);
    request.artifactyAuth = await requireBrowserWriteAuth({ store, request, url, body, config: security, currentUser });
    await enforceRateLimit({ store, host, request, bucket: "write" });
    await createSavedView(store, {
      name: body.name,
      filters: savedViewFiltersFromForm(body),
      shared: body.shared === "true" || body.shared === "on",
      access: accessContext(request, currentUser),
      audit: auditContext(request, "web")
    });
    return sendRedirect(response, localizedHref("/", bodyLocale));
  }

  const viewDeleteFormMatch = /^\/views\/([^/]+)\/delete$/.exec(pathname);
  if (viewDeleteFormMatch && method === "POST") {
    assertLocalOrigin(request);
    const body = await readFormBody(request, SMALL_FORM_BODY_LIMIT_BYTES);
    const bodyLocale = localeFromBodyOrUrl(body, url);
    request.artifactyAuth = await requireBrowserWriteAuth({ store, request, url, body, config: security, currentUser });
    await enforceRateLimit({ store, host, request, bucket: "write" });
    await deleteSavedView(store, viewDeleteFormMatch[1], {
      access: accessContext(request, currentUser),
      audit: auditContext(request, "web")
    });
    return sendRedirect(response, localizedHref("/", bodyLocale));
  }

  const explainMatch = /^\/artifacts\/([^/]+)\/explain$/.exec(pathname);
  if (explainMatch && method === "GET") {
    const artifact = await getArtifact(store, explainMatch[1], { version: explainerSourceVersion(url.searchParams.get("version")), access: accessContext(request, currentUser) });
    let draft;
    try { draft = artifact.version.format === "mermaid" ? importMermaidFlowchart(artifact.content) : createExplainerDraft(artifact); }
    catch (error) {
      if (!["UNSUPPORTED_EXPLAINER_SOURCE", "UNSUPPORTED_FLOWCHART_SOURCE"].includes(error.code)) throw error;
      draft = { schemaVersion: 1, goal: "Explain the source in your own words", summary: "Manual draft: review the original before writing an explanation.", limitations: ["This draft was not generated from the source content. Replace the placeholder before saving."], blocks: [{ id: "overview", title: "Key idea", type: "steps", items: [{ id: "idea", label: "Your explanation", explanation: "Replace this placeholder with a grounded explanation and a source reference.", basis: "assumption" }] }] };
    }
    return sendHtml(response, renderExplainerDraftPage({ artifact, draft, baseUrl, authToken, user: currentUser, locale, currentPath }), 200, headOnly);
  }
  if (explainMatch && method === "POST") {
    assertLocalOrigin(request);
    const body = await readFormBody(request);
    request.artifactyAuth = requestToken({ request, url, body })
      ? await requireRequestAuth({ store, request, url, body, config: security })
      : await requireBrowserWriteAuth({ store, request, url, body, config: security, currentUser });
    await requireApiScope(store, request, "write");
    await enforceRateLimit({ store, host, request, bucket: "write" });
    currentUser = request.artifactyAuth.user || null;
    try {
      const artifact = await createSourceExplainer(store, { sourceId: explainMatch[1], sourceVersion: body.sourceVersion, title: body.title, explainer: body.content, provenance: { tool: "artifacty" } }, { access: accessContext(request, currentUser), audit: auditContext(request, "web") });
      return sendRedirect(response, localizedHref(`/artifacts/${encodeURIComponent(artifact.id)}`, localeFromBodyOrUrl(body, url)));
    } catch (error) {
      if (error.code !== "INVALID_EXPLAINER") throw error;
      const artifact = await getArtifact(store, explainMatch[1], { version: explainerSourceVersion(body.sourceVersion), access: accessContext(request, currentUser) });
      return sendHtml(response, renderExplainerDraftPage({ artifact, draft: body.content, draftTitle: body.title, error: error.message, baseUrl, authToken, user: currentUser, locale: localeFromBodyOrUrl(body, url), currentPath }), 400, headOnly);
    }
  }

  if (method === "GET" && pathname === "/collections/new") {
    const candidates = await listArtifacts(store, { access: accessContext(request, currentUser), limit: 200 });
    const { visibility: defaultVisibility } = await getArtifactDefaults(store);
    const { teams: autoShareTeams } = await getAutoSharePlan(store);
    return sendHtml(response, renderCollectionFormPage({ baseUrl, authToken, user: currentUser, candidates, locale, currentPath, defaultVisibility, autoShareTeams }), 200, headOnly);
  }

  if (method === "GET" && pathname === "/new") {
    const { visibility: defaultVisibility } = await getArtifactDefaults(store);
    const { teams: autoShareTeams } = await getAutoSharePlan(store);
    return sendHtml(response, renderNewArtifactPage({ baseUrl, authToken, user: currentUser, locale, currentPath, defaultVisibility, autoShareTeams }), 200, headOnly);
  }

  if (method === "POST" && pathname === "/new") {
    assertLocalOrigin(request);
    const body = await readFormBody(request);
    const bodyLocale = localeFromBodyOrUrl(body, url);
    request.artifactyAuth = await requireBrowserWriteAuth({ store, request, url, body, config: security, currentUser });
    await enforceRateLimit({ store, host, request, bucket: "write" });
    const artifact = await createArtifact(store, {
      access: accessContext(request, currentUser),
      title: body.title,
      content: body.content,
      format: body.format,
      artifactType: body.artifactType,
      sourceAgent: body.sourceAgent || "artifacty",
      provenance: { tool: "artifacty" },
      tags: splitTags(body.tags),
      visibility: body.visibility || undefined,
      autoShare: autoShareFromForm(body),
      metadata: {
        createdVia: "artifacty-web"
      },
      audit: auditContext(request, "web")
    });
    return sendRedirect(response, localizedHref(`/artifacts/${encodeURIComponent(artifact.id)}`, bodyLocale));
  }

  if (method === "GET" && pathname === "/import") {
    const { visibility: defaultVisibility } = await getArtifactDefaults(store);
    const { teams: autoShareTeams } = await getAutoSharePlan(store);
    return sendHtml(response, renderImportArtifactPage({ baseUrl, authToken, user: currentUser, locale, currentPath, defaultVisibility, autoShareTeams }), 200, headOnly);
  }

  if (method === "POST" && pathname === "/import") {
    assertLocalOrigin(request);
    const body = await readFormBody(request);
    const bodyLocale = localeFromBodyOrUrl(body, url);
    request.artifactyAuth = await requireBrowserWriteAuth({ store, request, url, body, config: security, currentUser });
    await enforceRateLimit({ store, host, request, bucket: "write" });
    const converted = convertAgentArtifact({
      agent: body.agent,
      title: body.title,
      content: body.content,
      fileName: body.fileName,
      tags: splitTags(body.tags),
      metadata: {
        createdVia: "artifacty-web-import"
      }
    });
    const artifact = await createArtifact(store, {
      access: accessContext(request, currentUser),
      ...converted,
      visibility: body.visibility || undefined,
      autoShare: autoShareFromForm(body),
      auditAction: "import",
      audit: auditContext(request, "web")
    });
    return sendRedirect(response, localizedHref(`/artifacts/${encodeURIComponent(artifact.id)}`, bodyLocale));
  }

  if (method === "GET" && pathname === "/api/artifacts") {
    await requireApiScope(store, request, "read");
    const access = accessContext(request, currentUser);
    const resolved = await resolveListFilters(store, url, access);
    const searchQuery = resolved.query || "";
    if (searchQuery) {
      await enforceRateLimit({ store, host, request, bucket: "search" });
    }
    const page = await listArtifactsPage(store, {
      categoryId: resolved.categoryId || undefined,
      query: searchQuery || undefined,
      tag: resolved.tag || undefined,
      sourceAgent: resolved.sourceAgent || undefined,
      artifactType: resolved.artifactType || undefined,
      publisher: resolved.publisher || undefined,
      createdAfter: resolved.createdAfter || undefined,
      createdBefore: resolved.createdBefore || undefined,
      reviewStatus: resolved.reviewStatus || undefined,
      relatedTo: resolved.relatedTo || undefined,
      relation: resolved.relation || undefined,
      mode: resolved.mode || undefined,
      includeArchived: resolved.includeArchived,
      limit: url.searchParams.get("limit") || undefined,
      offset: url.searchParams.get("offset") || undefined,
      access
    });
    return sendJson(response, {
      artifacts: page.artifacts,
      pagination: paginationJson(page),
      search: page.search
    }, 200, headOnly);
  }

  if (method === "GET" && pathname === "/api/audit") {
    await requireApiScope(store, request, "admin");
    requireAdminAuth(request.artifactyAuth);
    const events = await listAuditEvents(store, {
      artifactId: url.searchParams.get("artifactId") || undefined,
      limit: url.searchParams.get("limit") || undefined,
      access: accessContext(request, currentUser)
    });
    return sendJson(response, { events }, 200, headOnly);
  }

  if (method === "GET" && pathname === "/api/events") {
    await requireApiScope(store, request, "read");
    const filter = eventFilterFromQuery(url);
    const eventsAccess = accessContext(request, currentUser);
    const accept = String(request.headers.accept || "");
    if (accept.includes("text/event-stream")) {
      return handleEventStream({ request, response, store, filter, access: eventsAccess });
    }
    const since = Number(url.searchParams.get("since") || 0) || 0;
    const events = await listEventsSince(store, since, filter, 200, eventsAccess);
    const seq = events.length > 0 ? events[events.length - 1].seq : since;
    return sendJson(response, { events: events.map(sanitizeEventForDelivery), seq }, 200, headOnly);
  }

  if (method === "GET" && pathname === "/api/webhooks") {
    await requireApiScope(store, request, "admin");
    requireWebhookAdminAuth(request.artifactyAuth, await countUsers(store));
    const webhooks = await listWebhooks(store, { ownerUserId: undefined });
    return sendJson(response, { webhooks: webhooks.map(omitSecretHash) }, 200, headOnly);
  }

  if (method === "POST" && pathname === "/api/webhooks") {
    assertLocalOrigin(request);
    await requireApiScope(store, request, "admin");
    requireWebhookAdminAuth(request.artifactyAuth, await countUsers(store));
    await enforceRateLimit({ store, host, request, bucket: "write" });
    const body = await readJsonBody(request);
    const webhook = await createWebhook(store, {
      url: body.url,
      eventTypes: body.eventTypes,
      filter: body.filter,
      ownerUserId: request.artifactyAuth?.user?.id || null,
      audit: auditContext(request, "http-api")
    });
    return sendJson(response, omitSecretHash(webhook, { includeSecret: true }), 201);
  }

  const webhookMatch = /^\/api\/webhooks\/([^/]+)$/.exec(pathname);
  if (webhookMatch && method === "DELETE") {
    assertLocalOrigin(request);
    await requireApiScope(store, request, "admin");
    requireWebhookAdminAuth(request.artifactyAuth, await countUsers(store));
    await enforceRateLimit({ store, host, request, bucket: "write" });
    const webhook = await deleteWebhook(store, webhookMatch[1], { audit: auditContext(request, "http-api") });
    return sendJson(response, omitSecretHash(webhook), 200, headOnly);
  }

  const webhookTestMatch = /^\/api\/webhooks\/([^/]+)\/test$/.exec(pathname);
  if (webhookTestMatch && method === "POST") {
    assertLocalOrigin(request);
    await requireApiScope(store, request, "admin");
    requireWebhookAdminAuth(request.artifactyAuth, await countUsers(store));
    await enforceRateLimit({ store, host, request, bucket: "write" });
    const webhook = await getWebhook(store, webhookTestMatch[1]);
    const testEvent = {
      id: `evt_test_${Date.now()}`,
      type: "artifact.updated",
      createdAt: new Date().toISOString(),
      artifactId: null,
      version: null,
      actor: request.artifactyAuth?.actor || "test",
      sourceAgent: "artifacty-webhook-test",
      surface: "http-api",
      tags: [],
      artifactType: null
    };
    const result = await deliverWebhook({ webhook, event: testEvent });
    await recordWebhookDelivery(store, webhook.id, { ok: result.ok, status: result.status, disable: false });
    return sendJson(response, { ok: result.ok, status: result.status, attempts: result.attempts, error: result.error }, 200, headOnly);
  }

  if (method === "GET" && pathname === "/api/views") {
    await requireApiScope(store, request, "read");
    const views = await listSavedViews(store, { access: accessContext(request, currentUser) });
    return sendJson(response, { views }, 200, headOnly);
  }

  if (method === "POST" && pathname === "/api/views") {
    assertLocalOrigin(request);
    await requireApiScope(store, request, "write");
    await enforceRateLimit({ store, host, request, bucket: "write" });
    const body = await readJsonBody(request);
    const view = await createSavedView(store, {
      name: body.name,
      filters: body.filters,
      shared: Boolean(body.shared),
      access: accessContext(request, currentUser),
      audit: auditContext(request, "http-api")
    });
    return sendJson(response, view, 201);
  }

  const viewDeleteMatch = /^\/api\/views\/([^/]+)$/.exec(pathname);
  if (viewDeleteMatch && method === "DELETE") {
    assertLocalOrigin(request);
    await requireApiScope(store, request, "write");
    await enforceRateLimit({ store, host, request, bucket: "write" });
    const view = await deleteSavedView(store, viewDeleteMatch[1], {
      access: accessContext(request, currentUser),
      audit: auditContext(request, "http-api")
    });
    return sendJson(response, view, 200, headOnly);
  }

  if (method === "GET" && pathname === "/api/admin/backup") {
    await requireApiScope(store, request, "admin");
    requireAdminAuth(request.artifactyAuth);
    const apiExportScope = url.searchParams.get("scope") === "full" ? "full" : "artifacts";
    return sendJson(response, await buildStoreBackup(store, { scope: apiExportScope }), 200, headOnly, {
      "content-disposition": `attachment; filename="${backupFileName(apiExportScope)}"`
    });
  }

  if (method === "POST" && pathname === "/api/admin/backup/import") {
    assertLocalOrigin(request);
    await requireApiScope(store, request, "admin");
    requireAdminAuth(request.artifactyAuth);
    await enforceRateLimit({ store, host, request, bucket: "write" });
    const body = await readJsonBody(request, MAX_BACKUP_BYTES);
    const importOptions = { confirm: body.confirm, forceUsers: Boolean(body.forceUsers) };
    let result;
    if (typeof body.backup === "string") {
      result = await importStoreFromString(store, body.backup, importOptions);
    } else if (body.bundle && typeof body.bundle === "object") {
      result = await importStoreBundle(store, body.bundle, importOptions);
    } else {
      result = await importStoreBundle(store, Array.isArray(body.artifacts) ? body : body.backup, importOptions);
    }
    return sendJson(response, result);
  }

  if (method === "GET" && pathname === "/api/admin/retention") {
    await requireApiScope(store, request, "admin");
    requireAdminAuth(request.artifactyAuth);
    return sendJson(response, await getRetentionPolicy(store), 200, headOnly);
  }

  if (method === "PUT" && pathname === "/api/admin/retention") {
    assertLocalOrigin(request);
    await requireApiScope(store, request, "admin");
    requireAdminAuth(request.artifactyAuth);
    await enforceRateLimit({ store, host, request, bucket: "write" });
    const body = await readJsonBody(request);
    const saved = await setRetentionPolicy(store, body, { audit: auditContext(request, "http-api") });
    return sendJson(response, saved);
  }

  if (method === "POST" && pathname === "/api/admin/retention/run") {
    assertLocalOrigin(request);
    await requireApiScope(store, request, "admin");
    requireAdminAuth(request.artifactyAuth);
    await enforceRateLimit({ store, host, request, bucket: "write" });
    const body = await readJsonBody(request);
    const dryRun = body.dryRun === undefined ? true : Boolean(body.dryRun);
    const report = await runRetention(store, { dryRun, allowPurge: Boolean(body.allowPurge) });
    return sendJson(response, report);
  }

  if (method === "POST" && pathname === "/api/artifacts") {
    assertLocalOrigin(request);
    await requireApiScope(store, request, "write");
    await enforceRateLimit({ store, host, request, bucket: "write" });
    const body = await readJsonBody(request);
    const artifact = await createArtifact(store, {
      access: accessContext(request, currentUser),
      ...pickCreateArtifactInput(body),
      audit: auditContext(request, "http-api")
    });
    return sendJson(response, decorateArtifactUrls(await redactCollectionArtifact(store, artifact, accessContext(request, currentUser)), baseUrl), 201);
  }

  if (method === "POST" && pathname === "/api/import") {
    assertLocalOrigin(request);
    await requireApiScope(store, request, "write");
    await enforceRateLimit({ store, host, request, bucket: "write" });
    const body = await readJsonBody(request);
    const converted = convertAgentArtifact(body);
    const artifact = await createArtifact(store, {
      access: accessContext(request, currentUser),
      ...pickCreateArtifactInput(converted),
      provenance: body.provenance,
      autoShare: body.autoShare,
      auditAction: "import",
      audit: auditContext(request, "http-api")
    });
    return sendJson(response, {
      ...decorateArtifactUrls(await redactCollectionArtifact(store, artifact, accessContext(request, currentUser)), baseUrl),
      converted
    }, 201);
  }

  const editMatch = /^\/artifacts\/([^/]+)\/edit$/.exec(pathname);
  if (editMatch && method === "GET") {
    const artifact = await getArtifact(store, editMatch[1], {
      version: url.searchParams.get("version") || undefined,
      access: accessContext(request, currentUser)
    });
    if (artifact.version.format === "explainer") {
      return sendHtml(response, renderExplainerDraftPage({ mode: "edit", artifact, draft: artifact.content, expectedVersion: artifact.latestVersion, user: currentUser, baseUrl, authToken, locale, currentPath }), 200, headOnly);
    }
    if (artifact.version.format === "collection") {
      const candidates = await listArtifacts(store, { access: accessContext(request, currentUser), limit: 200 });
      return sendHtml(response, renderCollectionFormPage({ user: currentUser, baseUrl, artifact, content: artifact.content, candidates, unavailableCount: artifact.resolvedCollection?.unavailableCount || 0, authToken, locale, currentPath }), 200, headOnly);
    }
    return sendHtml(response, renderArtifactFormPage({
      user: currentUser,
      mode: "edit",
      baseUrl,
      artifact,
      version: artifact.version,
      content: artifact.content,
      expectedVersion: artifact.latestVersion,
      authToken,
      locale,
      currentPath
    }), 200, headOnly);
  }

  if (editMatch && method === "POST") {
    assertLocalOrigin(request);
    const body = await readFormBody(request);
    const bodyLocale = localeFromBodyOrUrl(body, url);
    request.artifactyAuth = requestToken({ request, url, body })
      ? await requireRequestAuth({ store, request, url, body, config: security })
      : await requireBrowserWriteAuth({ store, request, url, body, config: security, currentUser });
    await requireApiScope(store, request, "write");
    currentUser = request.artifactyAuth.user || null;
    await enforceRateLimit({ store, host, request, bucket: "write" });
    const expectedVersion = expectedVersionFromBody(body);
    try {
      await assertCollectionEditableReferences(store, editMatch[1], accessContext(request, currentUser), undefined, body.dropUnavailableReferences === "true");
      if (body.format === "collection" && body.dropUnavailableReferences === "true") body.content = await dropUnavailableCollectionReferences(store, body.content, accessContext(request, currentUser));
      const editingExplainer = body.format === "explainer" ? await getArtifact(store, editMatch[1], { version: body.baseVersion || undefined, access: accessContext(request, currentUser) }) : null;
      const artifact = await updateArtifact(store, editMatch[1], {
        title: body.title,
        content: body.content,
        format: body.format,
        artifactType: body.artifactType,
        sourceAgent: body.sourceAgent || "artifacty",
      provenance: { tool: "artifacty" },
        tags: splitTags(body.tags),
        metadata: {
          updatedVia: "artifacty-web",
          ...(editingExplainer?.version.metadata?.explainerSourceVersion ? { explainerSourceVersion: editingExplainer.version.metadata.explainerSourceVersion, explainerSourceSha256: editingExplainer.version.metadata.explainerSourceSha256 } : {})
        },
        skipNoop: true,
        expectedVersion,
        access: accessContext(request, currentUser),
        audit: auditContext(request, "web")
      });
      return sendRedirect(response, localizedHref(`/artifacts/${encodeURIComponent(artifact.id)}`, bodyLocale));
    } catch (error) {
      if (body.format === "explainer" && error.code === "INVALID_EXPLAINER") {
        const current = await getArtifact(store, editMatch[1], { access: accessContext(request, currentUser) });
        return sendHtml(response, renderExplainerDraftPage({ mode: "edit", artifact: { ...current, title: body.title || current.title }, draft: body.content, baseVersion: body.baseVersion || undefined, expectedVersion, error: error.message, user: currentUser, baseUrl, authToken, locale: bodyLocale, currentPath }), 400, headOnly);
      }
      if (error instanceof VersionConflictError) {
        const current = await getArtifact(store, editMatch[1], { access: accessContext(request, currentUser) });
        const unsavedArtifact = {
          ...current,
          title: body.title || current.title,
          sourceAgent: body.sourceAgent || current.sourceAgent,
          artifactType: body.artifactType || current.artifactType,
          tags: splitTags(body.tags)
        };
        if (body.format === "explainer") {
          return sendHtml(response, renderExplainerDraftPage({ mode: "edit", artifact: unsavedArtifact, draft: body.content, baseVersion: body.baseVersion || undefined, expectedVersion: error.latestVersion, conflict: { latestVersion: error.latestVersion }, user: currentUser, baseUrl, authToken, locale: bodyLocale, currentPath }), 409, headOnly);
        }
        if (body.format === "collection") {
          const candidates = await listArtifacts(store, { access: accessContext(request, currentUser), limit: 200 });
          return sendHtml(response, renderCollectionFormPage({ user: currentUser, baseUrl, artifact: unsavedArtifact, content: body.content, candidates, unavailableCount: current.resolvedCollection?.unavailableCount || 0, expectedVersion: error.latestVersion, conflict: { latestVersion: error.latestVersion }, authToken, locale: bodyLocale, currentPath }), 409, headOnly);
        }
        return sendHtml(response, renderArtifactFormPage({
          user: currentUser,
          mode: "edit",
          baseUrl,
          artifact: unsavedArtifact,
          version: { ...current.version, format: body.format || current.version.format },
          content: body.content,
          expectedVersion,
          conflict: { latestVersion: error.latestVersion },
          authToken,
          locale: bodyLocale,
          currentPath
        }), 409, headOnly);
      }
      throw error;
    }
  }

  const diffMatch = /^\/artifacts\/([^/]+)\/diff$/.exec(pathname);
  if (diffMatch && method === "GET") {
    const diffAccess = accessContext(request, currentUser);
    const latest = await getArtifact(store, diffMatch[1], { access: diffAccess });
    const defaultFrom = Math.max(1, latest.latestVersion - 1);
    const fromNumber = Number(url.searchParams.get("from") || defaultFrom);
    const toNumber = Number(url.searchParams.get("to") || latest.latestVersion);
    const from = await getArtifact(store, diffMatch[1], { version: fromNumber, access: diffAccess });
    const to = await getArtifact(store, diffMatch[1], { version: toNumber, access: diffAccess });
    const diffFormat = diffFormatFor(latest.artifactType, to.version.format);
    const view = resolveDiffView({ artifactType: latest.artifactType, format: to.version.format, requestedView: url.searchParams.get("view") });
    const structuredDiff = view === "structured"
      ? createStructuredDiff(from.content, to.content, { format: diffFormat })
      : null;
    return sendHtml(response, renderDiffPage({
      user: currentUser,
      artifact: latest,
      fromVersion: from.version,
      toVersion: to.version,
      fromContent: from.content,
      toContent: to.content,
      diffRows: view === "lines" ? createLineDiff(from.content, to.content) : [],
      view,
      structuredDiff,
      baseUrl,
      authToken,
      locale,
      currentPath
    }), 200, headOnly);
  }

  const apiDiffMatch = /^\/api\/artifacts\/([^/]+)\/diff$/.exec(pathname);
  if (apiDiffMatch && method === "GET") {
    await requireApiScope(store, request, "read");
    const apiDiffAccess = accessContext(request, currentUser);
    const latest = await getArtifact(store, apiDiffMatch[1], { access: apiDiffAccess });
    const defaultFrom = Math.max(1, latest.latestVersion - 1);
    const fromNumber = Number(url.searchParams.get("from") || defaultFrom);
    const toNumber = Number(url.searchParams.get("to") || latest.latestVersion);
    const from = await getArtifact(store, apiDiffMatch[1], { version: fromNumber, access: apiDiffAccess });
    const to = await getArtifact(store, apiDiffMatch[1], { version: toNumber, access: apiDiffAccess });
    const diffFormat = diffFormatFor(latest.artifactType, to.version.format);
    const view = resolveDiffView({ artifactType: latest.artifactType, format: to.version.format, requestedView: url.searchParams.get("view") });
    const structuredDiff = view === "structured"
      ? createStructuredDiff(from.content, to.content, { format: diffFormat })
      : null;
    return sendJson(response, {
      id: latest.id,
      from: from.version.version,
      to: to.version.version,
      view,
      format: diffFormat,
      diffRows: view === "lines" ? createLineDiff(from.content, to.content) : undefined,
      structuredDiff
    }, 200, headOnly);
  }

  const archiveMatch = /^\/artifacts\/([^/]+)\/(archive|restore)$/.exec(pathname);
  if (archiveMatch && method === "POST") {
    assertLocalOrigin(request);
    const body = await readFormBody(request, SMALL_FORM_BODY_LIMIT_BYTES);
    const bodyLocale = localeFromBodyOrUrl(body, url);
    request.artifactyAuth = await requireBrowserWriteAuth({ store, request, url, body, config: security, currentUser });
    await enforceRateLimit({ store, host, request, bucket: "write" });
    const artifact = archiveMatch[2] === "archive"
      ? await archiveArtifact(store, archiveMatch[1], { access: accessContext(request, currentUser), audit: auditContext(request, "web") })
      : await restoreArtifact(store, archiveMatch[1], { access: accessContext(request, currentUser), audit: auditContext(request, "web") });
    return sendRedirect(response, localizedHref(`/artifacts/${encodeURIComponent(artifact.id)}`, bodyLocale));
  }

  const visibilityFormMatch = /^\/artifacts\/([^/]+)\/visibility$/.exec(pathname);
  if (visibilityFormMatch && method === "POST") {
    assertLocalOrigin(request);
    const body = await readFormBody(request, SMALL_FORM_BODY_LIMIT_BYTES);
    const bodyLocale = localeFromBodyOrUrl(body, url);
    request.artifactyAuth = await requireBrowserWriteAuth({ store, request, url, body, config: security, currentUser });
    await enforceRateLimit({ store, host, request, bucket: "write" });
    const artifact = await setArtifactVisibility(store, visibilityFormMatch[1], body.visibility, {
      access: accessContext(request, currentUser),
      audit: auditContext(request, "web")
    });
    if (request.headers.accept === "application/json") return sendJson(response, { ok: true, visibility: artifact.visibility });
    return sendRedirect(response, localizedHref(`/artifacts/${encodeURIComponent(artifact.id)}`, bodyLocale));
  }

  const apiMatch = /^\/api\/artifacts\/([^/]+)$/.exec(pathname);
  if (apiMatch && method === "GET") {
    await requireApiScope(store, request, "read");
    const artifact = await getArtifact(store, apiMatch[1], {
      version: url.searchParams.get("version") || undefined,
      access: accessContext(request, currentUser)
    });
    if (artifact.version.format === "collection") {
      const resolved = await resolveCollection(artifact.content, { readArtifact: (id, version) => getArtifact(store, id, { version, access: accessContext(request, currentUser) }) });
      artifact.content = collectionContentForReader(resolved);
      return sendJson(response, decorateArtifactUrls(await redactCollectionArtifact(store, artifact, accessContext(request, currentUser)), baseUrl), 200, headOnly, { "cache-control": "no-store" });
    }
    const etag = `"${artifactEtag(artifact)}"`;
    const ifNoneMatch = request.headers["if-none-match"];
    if (ifNoneMatch && matchesEtag(ifNoneMatch, etag)) {
      response.writeHead(304, { etag });
      response.end();
      return;
    }
    return sendJson(response, decorateArtifactUrls(await redactCollectionArtifact(store, artifact, accessContext(request, currentUser)), baseUrl), 200, headOnly, { etag });
  }

  if (apiMatch && method === "POST") {
    assertLocalOrigin(request);
    await requireApiScope(store, request, "write");
    await enforceRateLimit({ store, host, request, bucket: "write" });
    const body = await readJsonBody(request);
    const expectedVersion = expectedVersionFromRequest(request, body);
    await assertCollectionEditableReferences(store, apiMatch[1], accessContext(request, currentUser), undefined, body.dropUnavailableReferences === true);
    if (body.format === "collection" && body.dropUnavailableReferences === true) body.content = await dropUnavailableCollectionReferences(store, body.content, accessContext(request, currentUser));
    const artifact = await updateArtifact(store, apiMatch[1], {
      ...pickUpdateArtifactInput(body),
      expectedVersion,
      access: accessContext(request, currentUser),
      audit: auditContext(request, "http-api")
    });
    return sendJson(response, decorateArtifactUrls(await redactCollectionArtifact(store, artifact, accessContext(request, currentUser)), baseUrl));
  }

  const apiArchiveMatch = /^\/api\/artifacts\/([^/]+)\/(archive|restore)$/.exec(pathname);
  if (apiArchiveMatch && method === "POST") {
    assertLocalOrigin(request);
    await requireApiScope(store, request, "write");
    await enforceRateLimit({ store, host, request, bucket: "write" });
    const artifact = apiArchiveMatch[2] === "archive"
      ? await archiveArtifact(store, apiArchiveMatch[1], { access: accessContext(request, currentUser), audit: auditContext(request, "http-api") })
      : await restoreArtifact(store, apiArchiveMatch[1], { access: accessContext(request, currentUser), audit: auditContext(request, "http-api") });
    return sendJson(response, decorateArtifactUrls(await redactCollectionArtifact(store, artifact, accessContext(request, currentUser)), baseUrl));
  }

  const apiVisibilityMatch = /^\/api\/artifacts\/([^/]+)\/visibility$/.exec(pathname);
  if (apiVisibilityMatch && method === "POST") {
    assertLocalOrigin(request);
    await requireApiScope(store, request, "write");
    await enforceRateLimit({ store, host, request, bucket: "write" });
    const body = await readJsonBody(request);
    const artifact = await setArtifactVisibility(store, apiVisibilityMatch[1], body.visibility, {
      access: accessContext(request, currentUser),
      audit: auditContext(request, "http-api")
    });
    return sendJson(response, decorateArtifactUrls(await redactCollectionArtifact(store, artifact, accessContext(request, currentUser)), baseUrl));
  }

  // Sharing for API tokens and sessions: GET reads the share set, PUT
  // replaces it like the browser form, PATCH adds or removes some shares.
  // Storage allows only the owner or an administrator.
  const apiSharingMatch = /^\/api\/artifacts\/([^/]+)\/sharing$/.exec(pathname);
  if (apiSharingMatch && ["GET", "HEAD", "PUT", "PATCH"].includes(method)) {
    const id = apiSharingMatch[1];
    const access = accessContext(request, currentUser);
    if (method === "GET" || method === "HEAD") {
      await requireApiScope(store, request, "read");
      return sendJson(response, await getArtifactSharing(store, id, { access, includePermissions: true }), 200, headOnly);
    }
    // A browser that sends Origin must be on this server's exact origin.
    assertBrowserFormOrigin(request);
    await requireApiScope(store, request, "write");
    await enforceRateLimit({ store, host, request, bucket: "write" });
    const body = await readJsonBody(request);
    const options = { access, audit: auditContext(request, "http-api") };
    if (method === "PATCH" && body && typeof body === "object" && !Array.isArray(body) && Object.hasOwn(body, "makePrivate")) {
      if (body.makePrivate !== true || Object.keys(body).length !== 1) {
        throw Object.assign(new Error("makePrivate must be true and cannot be combined with add or remove"), { statusCode: 400, code: "INVALID_INPUT" });
      }
      return sendJson(response, await makeArtifactPrivate(store, id, options));
    }
    if (method === "PATCH") return sendJson(response, await mergeArtifactSharing(store, id, body, options));
    if (!body || typeof body !== "object" || Array.isArray(body)
      || Object.keys(body).some((key) => !["userIds", "teamIds", "userPermissions", "teamPermissions"].includes(key))
      || !Array.isArray(body.userIds) || !Array.isArray(body.teamIds)) {
      throw Object.assign(new Error("PUT needs userIds and teamIds arrays, with optional userPermissions and teamPermissions"), { statusCode: 400, code: "INVALID_INPUT" });
    }
    await setArtifactSharing(store, id, {
      userIds: body.userIds, teamIds: body.teamIds,
      userPermissions: body.userPermissions ?? {}, teamPermissions: body.teamPermissions ?? {}
    }, options);
    return sendJson(response, await getArtifactSharing(store, id, { access, includePermissions: true }));
  }

  const apiOwnerMatch = /^\/api\/artifacts\/([^/]+)\/owner$/.exec(pathname);
  if (apiOwnerMatch && method === "POST") {
    assertLocalOrigin(request);
    await requireApiScope(store, request, "write");
    await enforceRateLimit({ store, host, request, bucket: "write" });
    const body = await readJsonBody(request);
    const artifact = await setArtifactOwner(store, apiOwnerMatch[1], body.ownerUserId, {
      access: accessContext(request, currentUser),
      audit: auditContext(request, "http-api")
    });
    return sendJson(response, decorateArtifactUrls(await redactCollectionArtifact(store, artifact, accessContext(request, currentUser)), baseUrl));
  }

  const apiRelationsMatch = /^\/api\/artifacts\/([^/]+)\/relations$/.exec(pathname);
  if (apiRelationsMatch && method === "GET") {
    await requireApiScope(store, request, "read");
    const relations = await listRelations(store, apiRelationsMatch[1], {
      direction: url.searchParams.get("direction") || undefined,
      relation: url.searchParams.get("relation") || undefined,
      access: accessContext(request, currentUser)
    });
    return sendJson(response, relations, 200, headOnly);
  }

  if (apiRelationsMatch && method === "POST") {
    assertLocalOrigin(request);
    await requireApiScope(store, request, "write");
    await enforceRateLimit({ store, host, request, bucket: "write" });
    const body = await readJsonBody(request);
    const relation = await addRelation(store, {
      fromId: apiRelationsMatch[1],
      toId: body.toId,
      relation: body.relation,
      metadata: body.metadata,
      access: accessContext(request, currentUser),
      audit: auditContext(request, "http-api")
    });
    return sendJson(response, relation, 201);
  }

  const apiRelationDeleteMatch = /^\/api\/artifacts\/([^/]+)\/relations\/([^/]+)$/.exec(pathname);
  if (apiRelationDeleteMatch && method === "DELETE") {
    assertLocalOrigin(request);
    await requireApiScope(store, request, "write");
    await enforceRateLimit({ store, host, request, bucket: "write" });
    const relation = await removeRelation(store, {
      relationId: apiRelationDeleteMatch[2],
      access: accessContext(request, currentUser),
      audit: auditContext(request, "http-api")
    });
    return sendJson(response, relation, 200, headOnly);
  }

  const apiCommentsMatch = /^\/api\/artifacts\/([^/]+)\/comments$/.exec(pathname);
  if (apiCommentsMatch && method === "GET") {
    await requireApiScope(store, request, "read");
    const comments = await listComments(store, apiCommentsMatch[1], {
      version: url.searchParams.get("version") || undefined,
      status: url.searchParams.get("status") || undefined,
      includeDeleted: url.searchParams.get("includeDeleted") === "true",
      access: accessContext(request, currentUser)
    });
    return sendJson(response, { comments }, 200, headOnly);
  }

  if (apiCommentsMatch && method === "POST") {
    assertLocalOrigin(request);
    await requireApiScope(store, request, "write");
    await enforceRateLimit({ store, host, request, bucket: "write" });
    const body = await readJsonBody(request);
    const comment = await addComment(store, apiCommentsMatch[1], {
      version: body.version,
      body: body.body,
      anchor: body.anchor,
      parentId: body.parentId,
      access: accessContext(request, currentUser),
      audit: auditContext(request, "http-api")
    });
    return sendJson(response, comment, 201);
  }

  const apiCommentResolveMatch = /^\/api\/artifacts\/([^/]+)\/comments\/([^/]+)\/resolve$/.exec(pathname);
  if (apiCommentResolveMatch && method === "POST") {
    assertLocalOrigin(request);
    await requireApiScope(store, request, "write");
    await enforceRateLimit({ store, host, request, bucket: "write" });
    const comment = await resolveComment(store, apiCommentResolveMatch[1], apiCommentResolveMatch[2], {
      access: accessContext(request, currentUser),
      audit: auditContext(request, "http-api")
    });
    return sendJson(response, comment, 200, headOnly);
  }

  const apiCommentDeleteMatch = /^\/api\/artifacts\/([^/]+)\/comments\/([^/]+)$/.exec(pathname);
  if (apiCommentDeleteMatch && method === "DELETE") {
    assertLocalOrigin(request);
    await requireApiScope(store, request, "write");
    await enforceRateLimit({ store, host, request, bucket: "write" });
    const comment = await deleteComment(store, apiCommentDeleteMatch[1], apiCommentDeleteMatch[2], {
      access: accessContext(request, currentUser),
      audit: auditContext(request, "http-api")
    });
    return sendJson(response, comment, 200, headOnly);
  }

  const apiReviewStatusMatch = /^\/api\/artifacts\/([^/]+)\/review-status$/.exec(pathname);
  if (apiReviewStatusMatch && method === "POST") {
    assertLocalOrigin(request);
    await requireApiScope(store, request, "write");
    await enforceRateLimit({ store, host, request, bucket: "write" });
    const body = await readJsonBody(request);
    const artifact = await setReviewStatus(store, apiReviewStatusMatch[1], body.status, {
      access: accessContext(request, currentUser),
      audit: auditContext(request, "http-api")
    });
    return sendJson(response, decorateArtifactUrls(await redactCollectionArtifact(store, artifact, accessContext(request, currentUser)), baseUrl));
  }

  const commentResolveFormMatch = /^\/artifacts\/([^/]+)\/comments\/([^/]+)\/resolve$/.exec(pathname);
  if (commentResolveFormMatch && method === "POST") {
    assertLocalOrigin(request);
    const body = await readFormBody(request, SMALL_FORM_BODY_LIMIT_BYTES);
    const bodyLocale = localeFromBodyOrUrl(body, url);
    request.artifactyAuth = await requireBrowserWriteAuth({ store, request, url, body, config: security, currentUser });
    await enforceRateLimit({ store, host, request, bucket: "write" });
    await resolveComment(store, commentResolveFormMatch[1], commentResolveFormMatch[2], {
      access: accessContext(request, currentUser),
      audit: auditContext(request, "web")
    });
    return sendRedirect(response, localizedHref(`/artifacts/${encodeURIComponent(commentResolveFormMatch[1])}`, bodyLocale));
  }

  const commentDeleteFormMatch = /^\/artifacts\/([^/]+)\/comments\/([^/]+)\/delete$/.exec(pathname);
  if (commentDeleteFormMatch && method === "POST") {
    assertLocalOrigin(request);
    const body = await readFormBody(request, SMALL_FORM_BODY_LIMIT_BYTES);
    const bodyLocale = localeFromBodyOrUrl(body, url);
    request.artifactyAuth = await requireBrowserWriteAuth({ store, request, url, body, config: security, currentUser });
    await enforceRateLimit({ store, host, request, bucket: "write" });
    await deleteComment(store, commentDeleteFormMatch[1], commentDeleteFormMatch[2], {
      access: accessContext(request, currentUser),
      audit: auditContext(request, "web")
    });
    return sendRedirect(response, localizedHref(`/artifacts/${encodeURIComponent(commentDeleteFormMatch[1])}`, bodyLocale));
  }

  const commentFormMatch = /^\/artifacts\/([^/]+)\/comments$/.exec(pathname);
  if (commentFormMatch && method === "POST") {
    assertLocalOrigin(request);
    const body = await readFormBody(request, SMALL_FORM_BODY_LIMIT_BYTES);
    const bodyLocale = localeFromBodyOrUrl(body, url);
    request.artifactyAuth = await requireBrowserWriteAuth({ store, request, url, body, config: security, currentUser });
    await enforceRateLimit({ store, host, request, bucket: "write" });
    const anchorLine = Number.parseInt(body.line, 10);
    await addComment(store, commentFormMatch[1], {
      version: body.version ? Number(body.version) : undefined,
      body: body.body,
      parentId: body.parentId || undefined,
      anchor: Number.isFinite(anchorLine) ? { line: anchorLine } : undefined,
      access: accessContext(request, currentUser),
      audit: auditContext(request, "web")
    });
    return sendRedirect(response, localizedHref(`/artifacts/${encodeURIComponent(commentFormMatch[1])}`, bodyLocale));
  }

  const reviewStatusFormMatch = /^\/artifacts\/([^/]+)\/review-status$/.exec(pathname);
  if (reviewStatusFormMatch && method === "POST") {
    assertLocalOrigin(request);
    const body = await readFormBody(request, SMALL_FORM_BODY_LIMIT_BYTES);
    const bodyLocale = localeFromBodyOrUrl(body, url);
    request.artifactyAuth = await requireBrowserWriteAuth({ store, request, url, body, config: security, currentUser });
    await enforceRateLimit({ store, host, request, bucket: "write" });
    await setReviewStatus(store, reviewStatusFormMatch[1], body.status, {
      access: accessContext(request, currentUser),
      audit: auditContext(request, "web")
    });
    if (request.headers.accept === "application/json") return sendJson(response, { ok: true, status: body.status });
    return sendRedirect(response, localizedHref(`/artifacts/${encodeURIComponent(reviewStatusFormMatch[1])}`, bodyLocale));
  }

  const reactFrameMatch = /^\/artifacts\/([^/]+)\/react-frame$/.exec(pathname);
  if (reactFrameMatch && method === "GET") {
    if (process.env.ARTIFACTY_ENABLE_REACT_RENDERER !== "true") {
      return sendJson(response, { error: "React renderer is disabled" }, 403, headOnly);
    }
    const artifact = await getArtifact(store, reactFrameMatch[1], {
      version: url.searchParams.get("version") || undefined,
      access: accessContext(request, currentUser),
      audit: auditContext(request, "web-react-frame")
    });
    if (artifact.version.format !== "react") {
      return sendJson(response, { error: "Artifact version is not a React artifact" }, 400, headOnly);
    }
    return sendHtml(
      response,
      renderReactFramePage({ title: artifact.title, content: artifact.content }),
      200,
      headOnly,
      reactFrameContentSecurityPolicy()
    );
  }

  const exportMatch = /^\/artifacts\/([^/]+)\/export$/.exec(pathname);
  if (exportMatch && method === "GET") {
    return handleArtifactExport({ request, response, store, url, headOnly, currentUser, host, security, artifactId: exportMatch[1] });
  }

  const artifactMatch = /^\/artifacts\/([^/]+)(?:\/raw)?$/.exec(pathname);
  if (artifactMatch && method === "GET") {
    const artifact = await getArtifact(store, artifactMatch[1], {
      version: url.searchParams.get("version") || undefined,
      access: accessContext(request, currentUser),
      audit: auditContext(request, "browser")
    });

    const collection = artifact.resolvedCollection || (artifact.version.format === "collection" ? await resolveCollection(artifact.content, {
      readArtifact: (id, version) => getArtifact(store, id, { version, access: accessContext(request, currentUser) })
    }) : null);
    if (collection) artifact.content = collectionContentForReader(collection);

    if (pathname.endsWith("/raw")) {
      const bundleFileName = url.searchParams.get("file");
      if (bundleFileName) {
        const bundleFile = readBundleFile(artifact, artifact.content, bundleFileName);
        if (!bundleFile) {
          return sendJson(response, { error: "Bundle file not found" }, 404, headOnly);
        }
        const disposition = bundleFile.contentType === "application/pdf" ? "inline" : "attachment";
        response.writeHead(200, {
          "content-type": bundleFile.contentType,
          // Bundle file content is untrusted artifact content served under
          // the same origin as the dashboard; no-store (rather than
          // "private") plus a locked-down CSP and nosniff keep it from
          // being cached or executing as anything but an inert download.
          "cache-control": "no-store",
          "content-security-policy": "default-src 'none'; frame-ancestors 'self'",
          "x-content-type-options": "nosniff",
          "content-disposition": buildContentDisposition(disposition, bundleFile.fileName)
        });
        response.end(headOnly ? undefined : bundleFile.body);
        return;
      }

      const raw = rawArtifactResponse(artifact);
      response.writeHead(200, {
        "content-type": raw.contentType,
        "cache-control": "no-store",
        // Artifact bytes are untrusted and share the dashboard's origin. The
        // sandbox gives them an opaque origin and blocks scripts, so an HTML
        // or SVG artifact opened directly cannot act as the signed-in user.
        "content-security-policy": RAW_CONTENT_SECURITY_POLICY,
        "x-content-type-options": "nosniff"
      });
      response.end(headOnly ? undefined : raw.body);
      return;
    }

    const comments = await listComments(store, artifactMatch[1], {
      access: accessContext(request, currentUser)
    });

    return sendHtml(response, renderArtifactPage({
      artifact,
      version: artifact.version,
      content: artifact.content,
      collection,
      comments,
      permission: await getArtifactPermission(store, artifactMatch[1], { access: accessContext(request, currentUser) }),
      baseUrl,
      authToken,
      locale,
      currentPath,
      user: currentUser
    }), 200, headOnly);
  }

  sendJson(response, { error: "Not found" }, 404);
}

// Every HTTP representation (including diff/export/edit) uses the reader's
// permissions for references. A collection never transfers its own grant.
async function getArtifact(store, id, options = {}) {
  const artifact = await getStoredArtifact(store, id, options);
  return redactCollectionArtifact(store, artifact, options.access);
}

async function redactCollectionArtifact(store, artifact, access) {
  if (artifact.version.format === "collection" && access && !artifact.resolvedCollection) {
    const resolved = await resolveCollection(artifact.content, {
      readArtifact: (childId, version) => getStoredArtifact(store, childId, { version, access })
    });
    artifact.content = collectionContentForReader(resolved);
    Object.defineProperty(artifact, "resolvedCollection", { value: resolved });
  }
  return artifact;
}

async function dropUnavailableCollectionReferences(store, content, access) {
  const resolved = await resolveCollection(content, { readArtifact: (id, version) => getStoredArtifact(store, id, { version, access }) });
  return collectionContentForReader(resolved);
}

async function assertCollectionEditableReferences(store, id, access, version, allowDrop = false) {
  const current = await getArtifact(store, id, { access, version });
  if (current.resolvedCollection?.unavailableCount && allowDrop !== true) throw Object.assign(new Error("Restore access or explicitly confirm dropping unavailable references before saving this collection"), { statusCode: 409, code: "COLLECTION_REFERENCES_UNAVAILABLE" });
}

export function decorateArtifactUrls(artifact, baseUrl) {
  return {
    ...artifact,
    url: `${baseUrl}/artifacts/${encodeURIComponent(artifact.id)}`,
    rawUrl: `${baseUrl}/artifacts/${encodeURIComponent(artifact.id)}/raw?version=${artifact.version.version}`
  };
}

async function handleMcpHttpRequest({ request, response, store, baseUrl, headOnly, method, host }) {
  if (method === "OPTIONS") {
    response.writeHead(204, {
      allow: "POST, OPTIONS",
      "cache-control": "no-store"
    });
    response.end();
    return;
  }

  if (method !== "POST") {
    response.writeHead(405, {
      allow: "POST, OPTIONS",
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff"
    });
    response.end(headOnly ? undefined : `${JSON.stringify({ error: "MCP endpoint accepts POST JSON-RPC requests" }, null, 2)}\n`);
    return;
  }

  const body = await readJsonBody(request);
  const messages = Array.isArray(body) ? body : [body];
  const handler = createMcpJsonRpcHandler({
    store,
    transport: "streamable-http",
    publicBaseUrl: baseUrl,
    serverCommand: `${baseUrl}/mcp`,
    browserCommand: baseUrl,
    auditContext: () => auditContext(request, "mcp-http"),
    auth: request.artifactyAuth,
    enforceRateLimit: async (bucket) => {
      const result = checkRateLimit({ store, host, request, bucket });
      if (!result.allowed) {
        await maybeAuditRateLimited(store, request, bucket, result.principal);
      }
      return result;
    }
  });
  const responses = [];
  for (const message of messages) {
    const jsonRpcResponse = await handler(message);
    if (jsonRpcResponse) {
      responses.push(jsonRpcResponse);
    }
  }

  if (responses.length === 0) {
    response.writeHead(202, {
      "cache-control": "no-store"
    });
    response.end();
    return;
  }

  sendJson(response, Array.isArray(body) ? responses : responses[0], 200, headOnly);
}

export async function readJsonBody(request, limitBytes = MAX_ARTIFACT_BYTES + 1024) {
  const raw = await readBody(request, limitBytes);
  if (!raw.trim()) {
    return {};
  }
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw Object.assign(new Error(`Invalid JSON body: ${error.message}`), {
      statusCode: 400,
      code: "INVALID_JSON"
    });
  }
}

// The defaults form submits one team select and one permission select per
// row, in document order. Rows set to "No team" are dropped.
function artifactDefaultsFromForm(body) {
  const teamIds = [].concat(body.autoShareTeamId || []);
  const permissions = [].concat(body.autoSharePermission || []);
  return {
    visibility: body.visibility,
    sharePermission: body.sharePermission,
    autoShareTeams: teamIds.map((teamId, index) => ({ teamId, permission: permissions[index] || body.sharePermission }))
      .filter((entry) => entry.teamId),
    ...(body.mcpShareConfirmation !== undefined ? { mcpShareConfirmation: body.mcpShareConfirmation } : {})
  };
}

// The new, import, and collection forms render the automatic-sharing
// checkbox with a hidden `autoShareChoice` marker. An unchecked checkbox
// submits nothing, so the marker tells "unchecked" apart from a form that
// had no checkbox (no automatic sharing configured, or an older page).
function autoShareFromForm(body) {
  if (body.autoShareChoice === undefined) return undefined;
  return body.autoShare === "true" || body.autoShare === "on";
}

export async function readFormBody(request, limitBytes = MAX_ARTIFACT_BYTES + 1024) {
  const raw = await readBody(request, limitBytes);
  const params = new URLSearchParams(raw);
  const body = Object.fromEntries(params.entries());
  // Sharing checkboxes submit repeated keys; scalar form fields keep their existing shape.
  for (const key of ["userIds", "teamIds", "enabledLocales", "autoShareTeamId", "autoSharePermission"]) {
    if (params.has(key)) body[key] = params.getAll(key);
  }
  return body;
}

export async function readBody(request, limitBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.byteLength;
    if (size > limitBytes) {
      throw Object.assign(new Error("Request body too large"), {
        statusCode: 413,
        code: "REQUEST_TOO_LARGE"
      });
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function embeddingsAvailable() {
  try { return Boolean(createEmbeddingProvider(process.env)); }
  catch { return false; }
}

// Non-browser clients may omit Origin; browser forms must match the full origin.
function assertBrowserFormOrigin(request) {
  if (request.headers.origin !== undefined) assertSameOrigin(request);
  else assertLocalOrigin(request);
}

function configuredPublicOrigin(value) {
  if (!value) return undefined;
  try { return new URL(value).origin; } catch { return undefined; }
}

// The socket cannot see TLS that a reverse proxy terminates, so the operator's
// ARTIFACTY_URL is also an accepted origin. Direct access through the listening
// address keeps working, and request headers can never add a trusted origin.
// Extra browser origins allowed to call /mcp, such as a local MCP inspector.
function mcpAllowedOrigins() {
  return String(process.env.ARTIFACTY_MCP_ALLOWED_ORIGINS || "").split(",").map((value) => value.trim()).filter(Boolean);
}

// Accepts the Host header (and X-Forwarded-Host from a trusted proxy) only for
// names the operator expects. See allowedHostPolicy in server-state.js.
function hostHeadersAllowed(request, { host, publicBaseUrl } = {}) {
  const policy = allowedHostPolicy({ bindHost: host, publicBaseUrl: publicBaseUrl || process.env.ARTIFACTY_URL });
  if (!isAllowedHostHeader(request.headers.host, policy)) return false;
  const forwardedHost = request.headers["x-forwarded-host"];
  if (request.artifactyFromTrustedProxy && forwardedHost !== undefined) {
    return String(forwardedHost).split(",").every((value) => isAllowedHostHeader(value.trim(), policy));
  }
  return true;
}

// A malformed percent-encoding is the client's mistake, not a server error.
function decodePathname(pathname) {
  try {
    return decodeURIComponent(pathname);
  } catch {
    throw Object.assign(new Error("Invalid URL encoding"), { statusCode: 400, code: "INVALID_URL" });
  }
}

function firstHeaderValue(value) {
  const first = String(value ?? "").split(",")[0].trim();
  return first || undefined;
}

// Origins that count as this server: the address the request reached, the
// operator's ARTIFACTY_URL, and, for a trusted reverse proxy, the address
// the proxy reports. Request headers from other peers never add an origin.
function expectedOrigins(request) {
  const scheme = request.socket.encrypted ? "https" : "http";
  const origins = [];
  const hostHeader = parseHostHeader(request.headers.host) ? String(request.headers.host).trim().toLowerCase() : "";
  if (hostHeader) origins.push(`${scheme}://${hostHeader}`);
  if (request.artifactyPublicOrigin) origins.push(request.artifactyPublicOrigin.toLowerCase());
  if (request.artifactyFromTrustedProxy) {
    const proto = firstHeaderValue(request.headers["x-forwarded-proto"])?.toLowerCase();
    const forwardedHost = firstHeaderValue(request.headers["x-forwarded-host"])?.toLowerCase() || hostHeader;
    if ((proto === "http" || proto === "https" || proto === undefined) && forwardedHost && parseHostHeader(forwardedHost)) {
      origins.push(`${proto || scheme}://${forwardedHost}`);
    }
  }
  return origins;
}

function isExpectedOrigin(request) {
  const origin = request.headers.origin;
  if (typeof origin !== "string" || !origin) return false;
  return expectedOrigins(request).includes(origin.toLowerCase());
}

// Only mark cookies Secure for requests that arrive through the HTTPS address.
// A browser would discard them on a direct plain-HTTP LAN address.
function usesSecureCookies(request) {
  if (request.socket.encrypted) return true;
  if (request.artifactyFromTrustedProxy && firstHeaderValue(request.headers["x-forwarded-proto"])?.toLowerCase() === "https") return true;
  const publicOrigin = request.artifactyPublicOrigin;
  if (!publicOrigin?.startsWith("https://")) return false;
  return request.headers.origin === publicOrigin || request.headers.host === new URL(publicOrigin).host;
}

function assertSameOrigin(request) {
  if (!isExpectedOrigin(request)) {
    throw Object.assign(new Error("An exact same-origin request is required"), { statusCode: 403, code: "SAME_ORIGIN_REQUIRED" });
  }
}

// CSRF guard for state-changing routes. A browser request must come from this
// server's exact origin (scheme, host and port): a page on another localhost
// port is a different origin. Agents and scripts send no Origin header and
// keep working; a browser that omits Origin but reports a cross-site or
// same-site (other port) fetch is still rejected.
export function assertLocalOrigin(request) {
  const origin = request.headers.origin;
  if (origin === undefined) {
    const site = String(request.headers["sec-fetch-site"] || "").toLowerCase();
    if (site === "cross-site" || site === "same-site") {
      throw Object.assign(new Error("Rejected cross-origin browser request"), { statusCode: 403, code: "NON_LOCAL_ORIGIN" });
    }
    return;
  }
  if (!isExpectedOrigin(request)) {
    throw Object.assign(new Error("Rejected untrusted origin"), {
      statusCode: 403,
      code: "NON_LOCAL_ORIGIN"
    });
  }
}

export function sendJson(response, data, statusCode = 200, headOnly = false, headers = {}) {
  response.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    ...headers
  });
  response.end(headOnly ? undefined : `${JSON.stringify(data, null, 2)}\n`);
}

function sendBackupDownload(response, content, headOnly = false, scope = "artifacts") {
  response.writeHead(200, {
    "content-type": "application/json; charset=utf-8",
    "content-disposition": `attachment; filename="${backupFileName(scope)}"`,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  });
  response.end(headOnly ? undefined : content);
}

function backupFileName(scope = "artifacts") {
  const suffix = scope === "full" ? "-full" : "";
  return `artifacty${suffix}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
}

export function sendHtml(response, html, statusCode = 200, headOnly = false, contentSecurityPolicy = defaultContentSecurityPolicy()) {
  response.writeHead(statusCode, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "content-security-policy": contentSecurityPolicy
  });
  response.end(headOnly ? undefined : html);
}

async function handleArtifactExport({ request, response, store, url, headOnly, currentUser, host, security, artifactId }) {
  // Unlike /artifacts/:id/raw and the viewer page, export renders a fresh
  // CSV/SARIF file server-side and can be a meaningfully sized response, so
  // it must go through the same token auth, scope, and rate-limit checks
  // /api/ routes get rather than being reachable by anyone who can hit
  // /artifacts/:id (session auth still works with no token configured).
  request.artifactyAuth = await requireBrowserWriteAuth({ store, request, url, body: {}, config: security, currentUser });
  await requireApiScope(store, request, "read");
  await enforceRateLimit({ store, host, request, bucket: "search" });

  const artifact = await getArtifact(store, artifactId, {
    version: url.searchParams.get("version") || undefined,
    access: accessContext(request, currentUser),
    audit: auditContext(request, "browser-export")
  });

  const format = url.searchParams.get("format");
  if (format !== "csv" && format !== "sarif") {
    throw Object.assign(new Error("format query parameter must be \"csv\" or \"sarif\""), {
      statusCode: 400,
      code: "invalid_export"
    });
  }
  if (artifact.version.format !== format) {
    throw Object.assign(new Error(`Artifact version format is "${artifact.version.format}", not "${format}"`), {
      statusCode: 400,
      code: "invalid_export"
    });
  }

  if (format === "csv") {
    const sortCol = url.searchParams.get("sort") || undefined;
    const dir = url.searchParams.get("dir") || undefined;
    const filterParsed = parseCsvFilterParam(url.searchParams.get("filter") || "");
    if (!filterParsed.ok) {
      throw Object.assign(new Error(filterParsed.error), { statusCode: 400, code: "invalid_export" });
    }
    const result = buildCsvExport({
      content: artifact.content,
      sortCol,
      dir,
      filters: filterParsed.filters,
      maxBytes: MAX_ARTIFACT_BYTES
    });
    if (!result.ok) {
      throw Object.assign(new Error(result.error), { statusCode: 400, code: "invalid_export" });
    }
    response.writeHead(200, {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${exportFileName(artifact, "csv")}"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff"
    });
    response.end(headOnly ? undefined : result.csv);
    return;
  }

  const levelParam = url.searchParams.get("level") || "";
  const levels = levelParam
    ? levelParam.split(",").map((value) => value.trim().toLowerCase()).filter(Boolean)
    : [];
  const ruleFilter = url.searchParams.get("rule") || "";
  const result = buildSarifExport({
    content: artifact.content,
    levels,
    ruleFilter,
    maxBytes: MAX_ARTIFACT_BYTES
  });
  if (!result.ok) {
    throw Object.assign(new Error(result.error), { statusCode: 400, code: "invalid_export" });
  }
  response.writeHead(200, {
    "content-type": "application/sarif+json; charset=utf-8",
    "content-disposition": `attachment; filename="${exportFileName(artifact, "sarif.json")}"`,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  });
  response.end(headOnly ? undefined : result.json);
}

function exportFileName(artifact, extension) {
  const slug = String(artifact.id || "artifact").replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 64) || "artifact";
  return `${slug}-export.${extension}`;
}

// Serves an individual binary file entry out of a bundle artifact (roadmap
// section 17: Document Assets in Bundles). Returns null when the artifact
// isn't a bundle, its content isn't valid bundle JSON, or no file entry
// matches `fileName`, so callers can respond 404.
// Builds a Content-Disposition header value safely from a publisher-supplied
// filename. The bundle name is untrusted content: it must never let CR/LF,
// quotes, or other control characters reach a raw header value (header
// injection / a thrown ERR_INVALID_CHAR from Node's header validation).
// `filename` is a strict ASCII allowlist fallback for legacy clients;
// `filename*` carries the full name (including non-ASCII) via RFC 5987
// percent-encoding for clients that support it.
function buildContentDisposition(disposition, rawName) {
  const fallback = "file";
  const name = typeof rawName === "string" && rawName.trim() ? rawName.trim() : fallback;
  const asciiName = name.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 200) || fallback;
  const extended = encodeRfc5987ValueChars(name).slice(0, 400);
  return `${disposition}; filename="${asciiName}"; filename*=UTF-8''${extended}`;
}

// Percent-encodes a string for use as an RFC 5987 ext-value (the value.after
// filename*=UTF-8''). encodeURIComponent already escapes everything outside
// its unreserved set except ! * ' ( ), which are not valid attr-chars, so
// those are escaped explicitly too.
function encodeRfc5987ValueChars(value) {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

const RAW_CONTENT_SECURITY_POLICY = "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; media-src data:; frame-ancestors 'self'";

// Text types a browser renders as inert text. Anything else that a publisher
// supplied (for example text/html on a Markdown artifact) is replaced with
// the type that belongs to the artifact's format.
const ACTIVE_TEXT_TYPES = new Set(["text/html", "text/xml", "text/xsl", "text/javascript", "text/ecmascript", "text/jscript", "text/livescript", "text/vbscript", "text/x-javascript", "text/x-ecmascript"]);

// HTML is returned as source text: a sandbox CSP stops scripts but not a
// <meta http-equiv="refresh"> redirect away from this origin.
export function rawContentType(version) {
  const type = declaredRawContentType(version);
  return /^(text\/html|application\/xhtml\+xml)\b/i.test(type) ? "text/plain; charset=utf-8" : type;
}

function declaredRawContentType(version) {
  const formatType = contentTypeForFormat(version?.format) || "text/plain; charset=utf-8";
  const stored = String(version?.contentType || "").trim();
  const base = stored.toLowerCase().split(";")[0].trim();
  if (!stored || /[\r\n]/.test(stored)) return formatType;
  if (base === formatType.split(";")[0]) return stored;
  if (base.startsWith("text/") && !ACTIVE_TEXT_TYPES.has(base)) return stored;
  return formatType;
}

function rawArtifactResponse(artifact) {
  if (artifact.version.format === "image" || artifact.version.format === "video") {
    const decoded = decodeMediaContent(artifact.content);
    if (decoded) {
      return {
        body: decoded,
        contentType: mediaContentType(artifact)
      };
    }
  }
  return {
    body: artifact.content,
    contentType: rawContentType(artifact.version)
  };
}

function defaultContentSecurityPolicy() {
  return [
    "default-src 'self' data: blob:",
    "frame-src 'self' data: blob:",
    "img-src 'self' data: blob:",
    "style-src 'self' 'unsafe-inline'",
    "script-src 'self' 'unsafe-inline'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'"
  ].join("; ");
}

function reactFrameContentSecurityPolicy() {
  return [
    // The viewer embeds this page in <iframe sandbox="allow-scripts">. The
    // same sandbox applies when the frame URL is opened directly, so React
    // code never runs with the dashboard's origin.
    "sandbox allow-scripts",
    "default-src 'none'",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "img-src data: blob:",
    "font-src data:",
    "connect-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'"
  ].join("; ");
}

export async function sendJavaScriptFile(response, filePath, headOnly = false, request = null) {
  return sendStaticFile(response, filePath, headOnly, request, "text/javascript");
}

const compressAsset = promisify(gzip);

async function sendStaticFile(response, filePath, headOnly, request, type) {
  const versioned = new URL(request?.url || "/", "http://artifacty.local").searchParams.get("v") === APP_VERSION;
  const javascript = type === "text/javascript";
  const acceptsGzip = /(?:^|,)\s*gzip\s*(?:;\s*q=(?:1(?:\.0*)?|0?\.\d*[1-9]\d*))?\s*(?:,|$)/i.test(request?.headers?.["accept-encoding"] || "");
  let content = headOnly ? null : await readFile(filePath);
  if (acceptsGzip && content) content = await compressAsset(content, { level: 4 });
  response.writeHead(200, {
    "content-type": type + "; charset=utf-8",
    "cache-control": versioned ? "private, max-age=31536000, immutable" : "private, no-cache",
    vary: javascript ? "Origin, Accept-Encoding" : "Accept-Encoding",
    ...(javascript && request?.headers?.origin === "null" ? { "access-control-allow-origin": "null" } : {}),
    ...(acceptsGzip ? { "content-encoding": "gzip" } : {}),
    "x-content-type-options": "nosniff"
  });
  response.end(content);
}

export function sendRedirect(response, location, headers = {}) {
  const existingCookies = response.getHeader("set-cookie");
  if (existingCookies && headers["set-cookie"]) {
    headers = { ...headers, "set-cookie": [...[].concat(existingCookies), ...[].concat(headers["set-cookie"])] };
  }
  response.writeHead(303, {
    location,
    "cache-control": "no-store",
    ...headers
  });
  response.end();
}

export function sendError(response, error) {
  const statusCode = error.statusCode || 500;
  // An error without a status code is unexpected (a bug, a database or file
  // system failure). Its message can name files or SQL, so log it for the
  // operator and send a generic message.
  const unexpected = !error.statusCode;
  if (statusCode >= 500) {
    process.stderr.write(`Artifacty request error: ${error.stack || error.message}\n`);
  }
  if (response.headersSent) {
    response.destroy?.();
    return;
  }
  const body = {
    error: unexpected ? "Internal server error" : error.message,
    code: unexpected ? "SERVER_ERROR" : error.code || "SERVER_ERROR"
  };
  if (error.findings) {
    body.findings = error.findings;
  }
  if (error.details) {
    body.details = error.details;
  }
  const headers = {};
  if (Number.isFinite(error.retryAfter)) {
    headers["retry-after"] = String(error.retryAfter);
  }
  sendJson(response, body, statusCode, false, headers);
}

function parseEtagValue(value) {
  if (!value) {
    return null;
  }
  let trimmed = String(value).trim();
  if (trimmed.toUpperCase().startsWith("W/")) {
    trimmed = trimmed.slice(2).trim();
  }
  if (trimmed.startsWith("\"") && trimmed.endsWith("\"") && trimmed.length >= 2) {
    trimmed = trimmed.slice(1, -1);
  }
  return trimmed || null;
}

function matchesEtag(headerValue, currentEtag) {
  const current = parseEtagValue(currentEtag);
  if (!current) {
    return false;
  }
  return String(headerValue)
    .split(",")
    .map((part) => parseEtagValue(part))
    .some((candidate) => candidate === "*" || candidate === current);
}

function expectedVersionFromBody(body) {
  const raw = body?.expectedVersion;
  const parsed = typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

function expectedVersionFromIfMatch(request) {
  const header = request?.headers?.["if-match"];
  if (!header) {
    return null;
  }
  const parsed = parseEtagValue(header);
  if (!parsed) {
    return null;
  }
  const separatorIndex = parsed.lastIndexOf(":");
  if (separatorIndex === -1) {
    return null;
  }
  const versionPart = parsed.slice(separatorIndex + 1);
  const version = Number(versionPart);
  return Number.isFinite(version) ? version : null;
}

function expectedVersionFromRequest(request, body) {
  const fromBody = expectedVersionFromBody(body);
  if (fromBody !== null) {
    return fromBody;
  }
  return expectedVersionFromIfMatch(request);
}

function splitTags(value) {
  if (!value) {
    return [];
  }
  return String(value)
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean);
}

async function lastRetentionSweep(store) {
  const events = await listAuditEvents(store, { action: "retention-sweep", limit: 1 });
  return events[0] || null;
}

function retentionPolicyFromForm(body) {
  const byType = parseArchiveAfterDaysPairs(String(body.archiveAfterDaysByType || "").split("\n"));
  return {
    archiveAfterDays: {
      default: body.archiveAfterDaysDefault === "" || body.archiveAfterDaysDefault === undefined ? null : Number(body.archiveAfterDaysDefault),
      byType
    },
    purgeArchivedAfterDays: body.purgeArchivedAfterDays === "" || body.purgeArchivedAfterDays === undefined ? null : Number(body.purgeArchivedAfterDays),
    auditRetentionDays: body.auditRetentionDays === "" || body.auditRetentionDays === undefined ? null : Number(body.auditRetentionDays),
    eventRetentionRows: body.eventRetentionRows === "" || body.eventRetentionRows === undefined ? null : Number(body.eventRetentionRows),
    keepTags: splitTags(body.keepTags)
  };
}

function eventFilterFromQuery(url) {
  const filter = {};
  for (const key of ["type", "tag", "artifactId", "sourceAgent"]) {
    const value = url.searchParams.get(key);
    if (value) {
      filter[key] = value;
    }
  }
  if (filter.type && !EVENT_TYPES.includes(filter.type)) {
    throw Object.assign(new Error(`Unsupported event type filter: ${filter.type}`), {
      statusCode: 400,
      code: "invalid_filter"
    });
  }
  return filter;
}

// Query-string keys for list filters, shared by the "/" dashboard and
// "/api/artifacts" so both surfaces reuse listArtifactsPage's filters.
// Derived from the canonical SAVED_VIEW_FILTER_KEYS (storage.js) rather than
// hand-copied, so a filter added there can't silently go missing here (or
// in savedViewFiltersFromForm below) the way relatedTo/relation once did.
// `query` is the one key whose query-string param name differs from the
// filter key ("q"); `includeArchived` is handled separately below because
// it needs boolean coercion, not string passthrough.
const LIST_FILTER_QUERY_KEYS = Object.fromEntries(
  SAVED_VIEW_FILTER_KEYS
    .filter((key) => key !== "includeArchived")
    .map((key) => [key, key === "query" ? "q" : key])
);

// Resolves list filters from the query string, expanding `?view=<name|id>`
// into its saved filters first so explicit query params can override them.
async function resolveListFilters(store, url, access) {
  const viewName = url.searchParams.get("view") || "";
  let base = {};
  if (viewName) {
    const view = await resolveSavedView(store, viewName, { access });
    if (view) {
      base = { ...view.filters };
    }
  }

  const explicit = {};
  if (url.searchParams.has("categoryId")) explicit.categoryId = url.searchParams.get("categoryId");
  for (const [filterKey, paramKey] of Object.entries(LIST_FILTER_QUERY_KEYS)) {
    if (url.searchParams.has(paramKey)) {
      explicit[filterKey] = url.searchParams.get(paramKey);
    }
  }
  if (url.searchParams.has("includeArchived")) {
    explicit.includeArchived = url.searchParams.get("includeArchived") === "true";
  }

  const merged = { ...base, ...explicit };
  merged.includeArchived = Boolean(merged.includeArchived);
  merged.view = viewName;
  return merged;
}

// Builds a saved-view filters object from the dashboard "Save current
// filters" form body, dropping blank fields.
function savedViewFiltersFromForm(body) {
  const filters = {};
  for (const key of SAVED_VIEW_FILTER_KEYS) {
    if (key === "includeArchived") {
      continue;
    }
    if (body[key]) {
      filters[key] = body[key];
    }
  }
  if (body.includeArchived === "true") {
    filters.includeArchived = true;
  }
  return filters;
}

// GET /api/events with Accept: text/event-stream. Streams events published
// after connection, plus a Last-Event-ID replay, with a heartbeat comment
// every SSE_HEARTBEAT_MS and a bounded number of concurrent connections
// (ARTIFACTY_SSE_MAX_CLIENTS, default 64).
async function handleEventStream({ request, response, store, filter, access }) {
  if (activeSseClients >= sseMaxClients()) {
    return sendJson(response, { error: "Too many event stream connections", code: "sse_capacity" }, 503);
  }

  const lastEventId = request.headers["last-event-id"];

  activeSseClients += 1;
  let unsubscribe = () => {};
  let heartbeat;
  let closed = false;

  const cleanup = () => {
    if (closed) {
      return;
    }
    closed = true;
    activeSseClients = Math.max(0, activeSseClients - 1);
    clearInterval(heartbeat);
    unsubscribe();
  };

  response.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-store",
    connection: "keep-alive",
    "x-accel-buffering": "no"
  });
  response.write(": connected\n\n");

  if (lastEventId) {
    const replaySeq = Number(lastEventId) || 0;
    const missed = await listEventsSince(store, replaySeq, filter, 500, access);
    for (const event of missed) {
      writeSseEvent(response, event);
    }
  }

  unsubscribe = subscribe(filter, (event) => {
    // Recheck persisted permissions: sharing and membership can change while connected.
    const readable = canReadArtifactEvent(store, event, access).catch(() => false);
    readable.then(async (allowed) => {
      await assertNetworkAccess(store, request.artifactyClientAddress);
      if (allowed && !closed) writeSseEvent(response, event);
    }).catch(() => { cleanup(); response.end(); });
  });

  heartbeat = setInterval(async () => {
    try {
      await assertNetworkAccess(store, request.artifactyClientAddress);
      if (!closed) response.write(": heartbeat\n\n");
    } catch {
      cleanup();
      response.end();
    }
  }, SSE_HEARTBEAT_MS);
  heartbeat.unref?.();

  request.on("close", cleanup);
  response.on("close", cleanup);
}

function writeSseEvent(response, event) {
  response.write(`id: ${event.seq ?? ""}\n`);
  response.write(`event: ${event.type}\n`);
  response.write(`data: ${JSON.stringify(sanitizeEventForDelivery(event))}\n\n`);
}

function omitSecretHash(webhook, { includeSecret = false } = {}) {
  const { secretHash, secret, ...rest } = webhook;
  return includeSecret ? { ...rest, secret } : rest;
}

// Webhook administration follows the same rule as other admin surfaces:
// admin-only once user accounts exist, otherwise the sole token owner
// (single-user mode) may manage webhooks.
function requireWebhookAdminAuth(auth, userCount) {
  if (userCount > 0) {
    requireAdminAuth(auth);
  }
}

// One in-memory fixed-window limiter per store (keyed by store.home), so
// tests using isolated temp stores don't share counters with each other or
// with a long-running production server sharing this process.
const rateLimiterRegistry = new Map();
// Throttle maps for audit-log noise control: at most one audit row per
// (bucket, principal) rate-limit window, and at most one per token/actor per
// minute for scope denials.
const rateLimitedAuditThrottle = new Map();
const scopeDeniedAuditThrottle = new Map();
const SCOPE_DENIED_AUDIT_THROTTLE_MS = 60000;
const RATE_LIMITED_AUDIT_THROTTLE_MS = 60000;

// One-time reveal slot for a freshly created webhook's raw signing secret.
// The POST handler stores it here under a random nonce and redirects with
// only the nonce (never the secret) in the URL; the GET handler consumes
// (deletes) it on first read. This keeps the raw secret out of browser
// history, Referer headers, and reverse-proxy/access logs, and stops the
// admin from being able to re-reveal it by revisiting the URL.
const pendingWebhookSecrets = new Map();
const PENDING_WEBHOOK_SECRET_TTL_MS = 5 * 60 * 1000;

function stashPendingWebhookSecret(webhookId, secret) {
  const nonce = generateToken({ bytes: 32 }).token;
  const now = Date.now();
  // Opportunistically drop expired entries so an admin who creates many
  // webhooks without ever loading the redirect doesn't grow this map
  // without bound.
  for (const [key, entry] of pendingWebhookSecrets) {
    if (now >= entry.expiresAt) {
      pendingWebhookSecrets.delete(key);
    }
  }
  pendingWebhookSecrets.set(nonce, { secret, webhookId, expiresAt: now + PENDING_WEBHOOK_SECRET_TTL_MS });
  return nonce;
}

function consumePendingWebhookSecret(nonce) {
  if (!nonce) {
    return null;
  }
  const entry = pendingWebhookSecrets.get(nonce);
  pendingWebhookSecrets.delete(nonce);
  if (!entry || Date.now() >= entry.expiresAt) {
    return null;
  }
  return entry;
}

function getRateLimiter(store) {
  let limiter = rateLimiterRegistry.get(store.home);
  if (!limiter) {
    limiter = createRateLimiter({ windowMs: 60000, limits: rateLimitFromEnv() });
    rateLimiterRegistry.set(store.home, limiter);
  }
  return limiter;
}

function rateLimitPrincipal(request) {
  const auth = request.artifactyAuth;
  return auth?.tokenId || auth?.user?.id || request.artifactyClientAddress || "unknown";
}

// Non-throwing rate-limit check, shared by the throwing HTTP helper below
// and the MCP-over-HTTP tool call path (which needs to turn a limit into an
// isError tool result rather than a JSON-RPC/HTTP error).
function checkRateLimit({ store, host, request, bucket }) {
  if (!rateLimitEnabled({ host, behindTrustedProxy: request.artifactyBehindTrustedProxy })) {
    return { allowed: true };
  }
  const principal = rateLimitPrincipal(request);
  return { ...getRateLimiter(store).check(principal, bucket), principal };
}

async function maybeAuditRateLimited(store, request, bucket, principal) {
  const key = `${bucket}:${principal}`;
  const now = Date.now();
  // Prune stale entries on every write so this map cannot grow without
  // bound over the process lifetime, matching scopeDeniedAuditThrottle.
  for (const [existingKey, last] of rateLimitedAuditThrottle) {
    if (now - last >= RATE_LIMITED_AUDIT_THROTTLE_MS) {
      rateLimitedAuditThrottle.delete(existingKey);
    }
  }
  const last = rateLimitedAuditThrottle.get(key) || 0;
  if (now - last < RATE_LIMITED_AUDIT_THROTTLE_MS) {
    return;
  }
  rateLimitedAuditThrottle.set(key, now);
  await insertSecurityAudit(store, {
    action: "rate-limited",
    actor: request.artifactyAuth?.actor || request.headers["x-artifacty-actor"] || "unknown",
    surface: "http-api",
    metadata: { bucket, principal }
  }).catch(() => {});
}

async function enforceRateLimit({ store, host, request, bucket }) {
  const result = checkRateLimit({ store, host, request, bucket });
  if (result.allowed) {
    return;
  }
  await maybeAuditRateLimited(store, request, bucket, result.principal);
  throw Object.assign(new Error(`Rate limit exceeded for ${bucket}`), {
    code: "rate_limited",
    statusCode: 429,
    retryAfter: result.retryAfterSeconds
  });
}

async function maybeAuditScopeDenied(store, request, scope) {
  const auth = request.artifactyAuth;
  // Keyed on the server-derived tokenId only, never `auth?.actor` (sourced
  // from the client-controlled x-artifacty-actor header, see auditContext
  // below) — otherwise a caller could mint a fresh throttle-map key on every
  // request at zero cost, defeating both the throttle and the map's bound.
  const principal = auth?.tokenId || "anonymous";
  const now = Date.now();
  // Prune stale entries on every write so this map cannot grow without
  // bound over the process lifetime.
  for (const [key, last] of scopeDeniedAuditThrottle) {
    if (now - last >= SCOPE_DENIED_AUDIT_THROTTLE_MS) {
      scopeDeniedAuditThrottle.delete(key);
    }
  }
  const last = scopeDeniedAuditThrottle.get(principal) || 0;
  if (now - last < SCOPE_DENIED_AUDIT_THROTTLE_MS) {
    return;
  }
  scopeDeniedAuditThrottle.set(principal, now);
  await insertSecurityAudit(store, {
    action: "token-scope-denied",
    actor: auth?.actor || request.headers["x-artifacty-actor"] || "unknown",
    surface: "http-api",
    metadata: { scope, tokenId: auth?.tokenId || null }
  }).catch(() => {});
}

async function requireApiScope(store, request, scope) {
  try {
    requireScope(request.artifactyAuth, scope);
  } catch (error) {
    if (error.code === "scope_denied") {
      await maybeAuditScopeDenied(store, request, scope);
    }
    throw error;
  }
}

function auditContext(request, surface) {
  const auth = request.artifactyAuth;
  return {
    surface,
    actor: auth?.actor || request.headers["x-artifacty-actor"] || "unknown",
    userId: auth?.user?.id || null,
    publisherName: auth?.user?.name || null,
    tokenId: auth?.tokenId || null
  };
}

// Builds the { userId, role, anonymous } object storage.js visibility checks
// use. A personal session or personal API token carries its own user; the
// global shared token (or the pre-auth "anonymous" fallback when no users
// exist yet) has no user identity and is treated as an anonymous team
// principal per Section 10.
// Field allowlists for the JSON request bodies of POST /api/artifacts,
// POST /api/artifacts/:id, and POST /api/import. createArtifact/
// updateArtifact read a handful of fields (notably `ownerUserId` and
// `auditAction`) from their `input` that must never be settable by an HTTP
// caller: `ownerUserId` would let a write-scoped caller create content
// "owned" by an arbitrary other user, and `auditAction` would let it forge
// an action string that events.js/webhooks would deliver as a fake
// artifact.archived/restored notification. Picking only these known-safe
// fields out of the parsed body (instead of `{ ...body }`) makes both
// impossible regardless of what the request JSON contains.
const CREATE_ARTIFACT_FIELDS = [
  "title",
  "content",
  "format",
  "contentType",
  "artifactType",
  "schemaVersion",
  "sourceAgent",
  "provenance",
  "tags",
  "metadata",
  "allowSecrets",
  "visibility",
  "autoShare",
  "relations"
];

const UPDATE_ARTIFACT_FIELDS = [
  "title",
  "content",
  "format",
  "contentType",
  "artifactType",
  "schemaVersion",
  "sourceAgent",
  "provenance",
  "tags",
  "metadata",
  "allowSecrets",
  "relations",
  "skipNoop"
];

function pickFields(body, fields) {
  const picked = {};
  for (const field of fields) {
    if (body && Object.prototype.hasOwnProperty.call(body, field)) {
      picked[field] = body[field];
    }
  }
  return picked;
}

function pickCreateArtifactInput(body) {
  return pickFields(body, CREATE_ARTIFACT_FIELDS);
}

function pickUpdateArtifactInput(body) {
  return pickFields(body, UPDATE_ARTIFACT_FIELDS);
}

async function requireRequestAuth({ store, request, url, body = {}, config }) {
  const token = requestToken({ request, url, body });
  if (config.apiToken && tokensEqual(token, config.apiToken)) {
    return {
      type: "global-token",
      actor: request.headers["x-artifacty-actor"] || "artifacty-token",
      role: "admin"
    };
  }

  const tokenAuth = await authenticateApiToken(store, token);
  if (tokenAuth) {
    return tokenAuth;
  }

  const authRequired = Boolean(config.apiToken) || await countUsers(store) > 0;
  if (!authRequired) {
    return {
      type: "anonymous",
      actor: request.headers["x-artifacty-actor"] || "anonymous"
    };
  }

  throw Object.assign(new Error("Artifacty authentication required"), {
    code: "AUTH_REQUIRED",
    statusCode: 401
  });
}

async function requireBrowserWriteAuth({ store, request, url, body, config, currentUser }) {
  if (currentUser) {
    return {
      type: "session",
      actor: currentUser.email,
      user: currentUser,
      role: currentUser.role
    };
  }
  return requireRequestAuth({ store, request, url, body, config });
}

function requireAdmin(user) {
  if (user?.role !== "admin") {
    throw Object.assign(new Error("Artifacty admin privileges required"), {
      code: "ADMIN_REQUIRED",
      statusCode: 403
    });
  }
}

function requireAdminAuth(auth) {
  if (auth?.role !== "admin" && auth?.user?.role !== "admin") {
    throw Object.assign(new Error("Artifacty admin privileges required"), {
      code: "ADMIN_REQUIRED",
      statusCode: 403
    });
  }
}

async function sessionUserFromRequest(store, request) {
  return getSessionUser(store, sessionTokenFromRequest(request));
}

function sessionTokenFromRequest(request) {
  const cookies = parseCookies(request.headers.cookie || "");
  return cookies.artifacty_session || "";
}

function parseCookies(header) {
  const cookies = {};
  for (const part of String(header || "").split(";")) {
    const index = part.indexOf("=");
    if (index === -1) {
      continue;
    }
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) {
      try { cookies[key] = decodeURIComponent(value); } catch { /* Ignore malformed cookies. */ }
    }
  }
  return cookies;
}

function sessionCookie(token, secure = false) {
  return `artifacty_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${7 * 24 * 60 * 60}${secure ? "; Secure" : ""}`;
}

function clearSessionCookie(secure = false) {
  return `artifacty_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`;
}


if (isMainModule(import.meta.url)) {
  runServerMain(parseServerArgs(process.argv.slice(2))).catch((error) => {
    process.stderr.write(`${error.stack || error.message}\n`);
    process.exitCode = 1;
  });
}

async function runServerMain(options) {
  if (options.generateToken && options.apiToken) {
    throw new Error("Use either --api-token or --generate-token, not both");
  }
  const generatedToken = options.generateToken ? generateToken(options) : null;
  const { url, store, securityWarning } = await startServer({
    ...options,
    apiToken: generatedToken?.token || options.apiToken
  });
  process.stderr.write(`Artifacty listening on ${url}\n`);
  process.stderr.write(`Store: ${store.home}\n`);
  if (securityWarning) {
    process.stderr.write(`${securityWarning}\n`);
  }
  if (generatedToken) {
    process.stderr.write(`API token: ${generatedToken.token}\n`);
    process.stderr.write(`HTTP header: ${generatedToken.header}\n`);
    process.stderr.write(`Create URL: ${url}/new?token=${encodeURIComponent(generatedToken.token)}\n`);
    process.stderr.write(`Import URL: ${url}/import?token=${encodeURIComponent(generatedToken.token)}\n`);
  }
}

function parseServerArgs(args) {
  const options = {};
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--host") {
      options.host = args[++index];
    } else if (arg === "--port") {
      options.port = Number(args[++index]);
    } else if (arg === "--home") {
      options.home = args[++index];
    } else if (arg === "--api-token") {
      options.apiToken = args[++index];
    } else if (arg === "--share-mode") {
      options.shareMode = args[++index];
    } else if (arg === "--bytes") {
      options.bytes = Number(args[++index]);
    } else if (arg === "--generate-token") {
      options.generateToken = true;
    } else if (arg === "--allow-secrets") {
      options.allowSecrets = true;
    } else if (arg === "--mcp-http") {
      options.mcpHttp = true;
    }
  }
  return options;
}
