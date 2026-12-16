# Threat Model

English | [한국어](ko/threat-model.md)

Artifacty is a local artifact exchange for LLM agents. Its default deployment
uses one operator, one local store, and trusted local MCP clients.

## Assets

- Artifact content, including generated code, reports, screenshots, and media.
- Artifact metadata, tags, audit records, and version history.
- API tokens and generated startup tokens.
- User accounts, password hashes, browser sessions, and personal API tokens.
- Local MCP client configuration files.
- The Artifacty SQLite database and immutable version files.

## Trust Boundaries

- **HTTP browser server**: local by default. An operator can configure access
  from LAN or team networks.
- **MCP stdio server**: local process launched by an MCP client. It inherits the
  local user account's filesystem permissions. In bridge mode, it forwards
  JSON-RPC to a configured central `/mcp` endpoint instead of accessing local
  storage.
- **HTTP MCP endpoint**: optional `POST /mcp` endpoint exposed only when
  `--mcp-http` or `ARTIFACTY_MCP_HTTP=true` is configured.
- **Artifact renderers**: untrusted content is rendered inside browser sandbox
  boundaries where practical.
- **Storage**: Artifacty stores content under `ARTIFACTY_HOME`; anyone with
  filesystem access to that directory can read artifacts.
- **npm package**: published through GitHub Actions OIDC after automated checks.

## Primary Threats and Controls

### Accidental Network Exposure

Risk: binding to `0.0.0.0` exposes Artifacty on every interface, including VPNs
or cloud VM public interfaces.

Controls:

- Default host is `127.0.0.1`.
- Non-loopback binding requires `ARTIFACTY_SHARE_MODE=lan|team`.
- Non-loopback binding also requires `ARTIFACTY_API_TOKEN`.
- Startup logs warn when the server binds outside loopback.
- If `ARTIFACTY_API_TOKEN` is set and no user account exists, creating the
  first administrator at `/login` requires the token. Until that account
  exists, browser pages, raw content, and renderer frames also require the
  token. A valid `?token=` sets a read-only `artifacty_read` cookie that is
  derived from the token and grants no API, MCP, or write access. A person
  who can only reach the server cannot claim the
  administrator account or browse artifacts. Without an API token, the
  default loopback setup is unchanged.

Guidance: prefer a specific private interface IP over `0.0.0.0`. Do not expose
Artifacty directly to the public internet.

### Token Leakage

Risk: query-string tokens can appear in browser history, shell history, logs, or
referrers.

Controls:

- Scripts should send tokens in the `x-artifacty-token` or `Authorization: Bearer <token>` header.
- Browser form token URLs exist only for local convenience.
- Token comparisons use timing-safe digest comparison.
- Personal API tokens are stored only as hashes.
- Browser sessions use `HttpOnly` and `SameSite=Lax` cookies.
- Changing a password at `/account/password` revokes the user's other
  browser sessions and keeps the session that made the change. Personal API
  tokens are separate credentials and stay valid until the user revokes them.
- MCP client configuration files that contain `ARTIFACTY_API_TOKEN` and
  generated service definitions are written with mode `0600`. The Windows
  scheduled task does not receive the token as a command-line argument: the
  generated script writes it to `artifacty-server.env` next to the script,
  with access for the current user only, and starts Node with `--env-file`.
- Audit records keep only the scheme, host, and port of webhook URLs, because
  receivers often put a credential in the path or query. Older audit rows are
  redacted the same way when they are read.
- A blank SMTP password keeps the saved password only while the host, port,
  TLS mode, and username stay the same. If any of them changes, the
  administrator must enter the password again (`SMTP_PASSWORD_REQUIRED`).
  The saved password therefore cannot be sent to a different server.

Guidance:

- Rotate tokens after sharing sessions.
- Use token headers in scripts.
- Use generated startup tokens only for temporary interactive shares.

### Cross-Site Request Forgery

Risk: a remote website could attempt to submit writes to an Artifacty server
reachable from the user's browser.

Controls:

- Mutating browser routes accept only this server's exact origin: the
  request's scheme and `Host`, the origin of `ARTIFACTY_URL`, or, for a peer
  in `ARTIFACTY_TRUSTED_PROXIES`, the origin from `X-Forwarded-Proto` and
  `X-Forwarded-Host`. A page on another port of the same computer is a
  different origin and is rejected with `NON_LOCAL_ORIGIN`.
- A request without an `Origin` header is accepted for agents and scripts,
  unless the browser reports a cross-site or same-site request with
  `Sec-Fetch-Site`.
- When a server-wide API token is configured or user accounts exist, API routes require a valid server-wide or personal API token. Authentication does not bypass the route’s scope and artifact-access checks.
- LAN/team mode does not allow arbitrary browser origins.

### DNS Rebinding

Risk: a web page can make its own domain name resolve to `127.0.0.1` or a LAN
address. The browser then sends requests to Artifacty with that domain name in
the `Host` header and treats the responses as same-origin for that page.

Controls:

- Artifacty checks the `Host` header of every request before it handles the
  request. It accepts IP addresses, `localhost` and `*.localhost`, the bind
  host, the host of `ARTIFACTY_URL`, and, on a non-loopback bind, the
  computer's host name and `<name>.local`. Other names receive `403` with
  `HOST_NOT_ALLOWED`.
- `ARTIFACTY_ALLOWED_HOSTS` adds names. An entry that starts with a dot also
  accepts subdomains. `*` turns off the check.
- For a peer in `ARTIFACTY_TRUSTED_PROXIES`, every name in
  `X-Forwarded-Host` must also be allowed.

Guidance: add only names that you control. Use `*` only if a reverse proxy
already rejects unexpected host names.

### Untrusted Artifact Rendering

Risk: HTML, SVG, Mermaid, or React content could execute code in a viewer's
browser.

Controls:

- HTML artifacts render in sandboxed iframes.
- SVG artifacts render in sandboxed iframes with a `script-src 'none'` policy.
  The viewer also renames script elements and event-handler attributes and
  replaces `javascript:` link targets as defense in depth.
- Raw content (`/artifacts/:id/raw` and shared raw content) carries a
  `sandbox` Content Security Policy that blocks scripts. HTML is returned as
  `text/plain` source, because a sandbox policy does not stop every
  navigation that an HTML page can start. A stored content type
  cannot declare an active type, such as HTML, SVG, XML, or JavaScript, that
  does not belong to the version's format; Artifacty uses the format's own
  type instead.
- Markdown links follow only `http`, `https`, `mailto`, and relative URLs.
  Markdown images use only `http`, `https`, and relative URLs. Other schemes
  render as text.
- CSV exports prefix cells that start with `=`, `+`, `-`, `@`, a tab, or a
  carriage return with `'`, so spreadsheet applications do not evaluate them
  as formulas. Plain numbers keep their form. Values such as `+82-10-1234`
  or `@alice` also receive the prefix, so an exported CSV can differ from the
  stored original.
- Mermaid renders in a sandboxed iframe without `allow-same-origin`.
- React is source-only unless `ARTIFACTY_ENABLE_REACT_RENDERER=true`.
- React rendering, when enabled, runs in a separate sandboxed frame with
  frame-scoped CSP. The frame response itself carries `sandbox allow-scripts`,
  so opening the frame URL directly does not give the code the dashboard's
  origin.

Guidance: keep React rendering disabled for shared sessions unless all viewers
trust the source.

### Secret Storage

Risk: agents may accidentally publish API keys or private keys into artifacts.

Controls:

- Artifacty scans common API key and private key patterns before storage.
  For bundle artifacts, it scans the complete bundle JSON and the decoded text
  of base64 `files[].content` and `assets[].data` payloads.
- Writes fail unless `allowSecrets` (`--allow-secrets` on the CLI) or
  `ARTIFACTY_ALLOW_SECRETS=true` is set. A caller-supplied
  `metadata.secretScan.allowSecrets` is ignored.
- Artifacty records the scan status in version metadata.

Limitation: pattern scanning can miss sensitive data. A successful scan does
not prove that content is safe to share.

### MCP Tool Abuse

Risk: an MCP client can create, update, import, archive, restore, and read
artifacts through local stdio or the central HTTP MCP endpoint.

Controls:

- Local stdio remains the default.
- The HTTP MCP endpoint is disabled unless explicitly enabled.
- Remote MCP requests require the configured API token.
- Stdio bridge mode sends tokens in headers, not URLs.
- Personal tokens map requests to a server-side user record for artifact
  `publisherId` and audit `actor` attribution.
- MCP writes go through the same secret scan and audit paths as CLI/HTTP writes.
- MCP resources are read-only.
- `artifacty_audit` returns store-wide rows (sign-ins, users, tokens,
  webhooks, and settings) only to an administrator whose credential has the
  `admin` scope, as `GET /api/audit` does. Other callers receive the history
  of artifacts that they can read. A local stdio connection without a
  personal API token is the local operator and receives the full log.
- `artifacty_info` returns the absolute `store` path only over local stdio.

Guidance:

- Install Artifacty MCP only in trusted clients and workspaces.
- For central deployments, use TLS through a reverse proxy.
- Rotate shared tokens after team changes.

### Personal API Token Scopes

Risk: an attacker can use a leaked personal API token. A read-only reporting
token should not permit artifact changes or access to admin routes, such as
backup and webhooks.

Controls:

- Each personal token carries a `scopes_json` list drawn from `read`,
  `write`, `admin` (default `["read", "write"]` for both new tokens and
  tokens created before scopes existed).
- Only a user with the admin role can own a token with the `admin` scope.
  `createApiToken` rejects other requests for this scope.
- `requireScope` (`src/lib/security.js`) is called on every `/api/*` HTTP
  route: read routes need `read`, mutating routes need `write`, and
  admin-only routes (`/api/webhooks*`, `/api/admin/backup*`) need `admin` in
  addition to the existing admin-role check. A denial returns `403` with
  `code: "scope_denied"` and writes a `token-scope-denied` audit row,
  throttled to one per token per minute.
- The shared `ARTIFACTY_API_TOKEN` and browser sessions always have full
  scopes. Scope settings only restrict a *personal* token.
- For HTTP MCP, `tools/list` omits write tools when the token lacks `write`.
  A direct call to one of these tools returns an `isError` result with
  `structuredContent.code: "scope_denied"`. The tool does not execute.
- Local stdio is a trusted local process and does not enforce token scopes.
  If its configured token identifies a personal account, artifact access rules
  still apply to that account. Private site mode requires that personal identity.

Guidance: issue read-only tokens to reporting and analytics integrations.
Reserve tokens with the `admin` scope for operator tools.

### HTTP and MCP Rate Limiting

Risk: a compromised or faulty client could send excessive writes or searches.
An attacker could also send repeated password guesses to `/login`.

Controls:

- The in-memory limiter uses fixed one-minute windows and the key
  `(principal, bucket)`. The principal is the token ID. If there is no token
  ID, it uses the authenticated user ID, or the remote address if neither
  ID is available.
- Buckets: `write` (mutating `/api/*` routes and browser write posts;
  default 120/min, `ARTIFACTY_RATE_WRITE_PER_MIN`), `auth` (`POST /login`;
  default 10/min per address, `ARTIFACTY_RATE_AUTH_PER_MIN`), `search`
  (`GET /api/artifacts` with a `q` query; default 300/min,
  `ARTIFACTY_RATE_SEARCH_PER_MIN`).
- Disabled by default on a loopback bind (single-user local use is not
  throttled) unless `ARTIFACTY_RATE_LIMIT=always` or
  `ARTIFACTY_TRUSTED_PROXIES` is set, because remote clients then reach that
  bind through the proxy; `ARTIFACTY_RATE_LIMIT=off` disables it
  unconditionally.
- Exceeding a bucket's limit returns `429` with a `Retry-After` header (in
  seconds) and `code: "rate_limited"`, and writes a `rate-limited` audit
  row, throttled to one per `(bucket, principal)` window. A mutating MCP
  tool call over the streamable-HTTP transport that exceeds the `write`
  bucket returns an `isError` tool result with
  `structuredContent.code: "rate_limited"` instead of a hard HTTP error.
- The limiter is in-memory and per-process; it resets on restart and does
  not coordinate across multiple server processes sharing one store.

Guidance: increase the `*_PER_MIN` environment variables for integrations that
need higher throughput. Keep rate limiting enabled on non-loopback interfaces.

### Request and Content Size Limits

Artifacty enforces the following byte limits in its server process. These
limits are independent of reverse proxy limits:

| Limit | Value | Constant / env |
| --- | --- | --- |
| Artifact version content | 16 MiB | `MAX_ARTIFACT_BYTES` (`src/lib/storage.js`) |
| Backup import body | see `src/lib/backup.js` | `MAX_BACKUP_BYTES` |
| Comment body | 16 KiB | `MAX_COMMENT_BYTES` (`src/lib/storage.js`) |
| Generic JSON/form request body | `MAX_ARTIFACT_BYTES + 1024` | default `limitBytes` in `readJsonBody`/`readFormBody` (`src/server.js`) |
| `POST /login` form body | 16 KiB | `LOGIN_BODY_LIMIT_BYTES` (`src/server.js`) |
| Small browser form bodies (password, token, preference, comment, saved view, archive, visibility, review-status, and inbox forms) | 64 KiB | `SMALL_FORM_BODY_LIMIT_BYTES` (`src/server.js`) |

Artifacty rejects a request body over its limit with `413` before parsing it.

### Webhook SSRF and Secret Handling

Risk: an attacker who controls a webhook URL can influence outbound HTTP
requests from the Artifacty server. A leaked webhook secret lets an attacker
forge signed deliveries.

Controls:

- Webhook targets must be `http` or `https`.
- Loopback (`127.0.0.0/8`, `::1`), link-local (`169.254.0.0/16`, `fe80::/10`),
  private ranges (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`,
  `fc00::/7`), CGNAT (`100.64.0.0/10`), IETF protocol assignments
  (`192.0.0.0/24`), benchmarking (`198.18.0.0/15`), multicast
  (`224.0.0.0/4`), `0.0.0.0/8`, IPv6 site-local (`fec0::/10`) and multicast
  (`ff00::/8`), deprecated IPv4-compatible IPv6 (`::/96`), and IPv6 forms that
  embed one of the blocked IPv4 ranges (IPv4-mapped `::ffff:0:0/96`,
  IPv4-translated `::ffff:0:0:0/96`, NAT64 `64:ff9b::/96`, 6to4
  `2002::/16`, and Teredo `2001::/32`), plus local-use NAT64
  (`64:ff9b:1::/48`), are rejected as webhook target hosts unless
  `ARTIFACTY_WEBHOOK_ALLOW_PRIVATE=true` (intended for local development and
  tests only; never set it on a shared or internet-reachable server). The
  IPv4 check parses every legacy `inet_aton` literal form (decimal, octal,
  hex, and 1-3 part shorthand, e.g. `2130706433`, `0177.0.0.1`, `0x7f000001`,
  `127.1`) into its 32-bit value before range-checking it, not just
  four-part dotted-decimal. The IPv6 check fully expands `::` and zone IDs
  before comparing groups. It rejects alternate forms of a blocked address
  in the same way as the canonical form. For example, it rejects
  `[0:0:0:0:0:0:0:1]` as an alternate form of `::1`.
- The guard is a literal-address check on the URL's hostname, evaluated only
  at webhook creation time (`assertPublicWebhookUrl`, also exercised by
  tests) — it does not resolve DNS, and it does not run again at delivery
  time. A hostname that resolves to a private/loopback address only when the
  outbound HTTP request is actually made (DNS rebinding, or a name whose
  records changed after the webhook was created) is not caught by this
  control. Treat webhook creation as an administrator-only operation that
  requires a trusted target URL. Do not expose it to untrusted callers.
- Deliveries use `redirect: "manual"` and never follow redirects. A webhook
  target cannot use a 3xx response to send delivery to a blocked address.
- The webhook secret is shown once, in the create response, and never stored
  or returned again in plaintext. What is persisted is `secretHash =
  sha256(secret)`, and every delivery is signed as
  `X-Artifacty-Signature: sha256=HMAC-SHA256(key = secretHash, body =
  <raw request body>)`. A receiver that kept the raw secret from the create
  response verifies a delivery by computing `sha256(secret)` locally to
  recover the same key before checking the HMAC. The server does not need to
  read the raw secret again to sign future deliveries.
- Webhook creation is admin-only once any user account exists; in
  single-user mode (no accounts configured) it is available to whoever holds
  the configured API token, matching every other write route's trust
  boundary.
- After 20 consecutive delivery failures, Artifacty disables the webhook and
  writes a `webhook-deliver-failed` audit row. The webhook stays disabled until
  an administrator deletes and recreates it.

Guidance:

- Register only webhook endpoints that you control or trust.
- Prefer HTTPS targets.
- If you suspect secret exposure, delete the webhook.
- Recreate the webhook with a new secret. This also rotates its signing
  `secretHash`.

### Artifact Visibility and Ownership

Risk: one user could read or change another user's artifacts without permission.
This includes sensitive drafts that the owner did not intend to share.

Controls:

- Administrators select public or private site mode at `/admin/access`.
- In public mode, every artifact has `visibility` (`private`, `team`, or
  `public`, default `team`) and an `ownerUserId`. Anonymous browser visitors
  can read `public` artifacts. Only the owner or an administrator can change
  them. Reading or writing `team` artifacts requires a personal identity.
  `ARTIFACTY_TEAM_WRITE=owner` further restricts these writes to owners and
  administrators. Only the owner or an administrator can read or write
  `private` artifacts through normal artifact routes. API authentication
  requirements still apply. The no-account exception below also applies.
- Private site mode requires a personal identity. Owners and administrators
  retain access. Other users need a direct or team grant. Grants permit
  reading, commenting, or editing. Artifacty applies the strongest matching
  grant. Token scopes impose an additional restriction.
- Archiving, restoring, sharing, and changes to visibility or ownership require
  the owner or an administrator. These rules apply in both site modes.
- If a caller cannot read an artifact, the server returns
  `404`/`ARTIFACT_NOT_FOUND`. This prevents disclosure of the artifact's
  existence. If the caller can read it but lacks the required write or management
  permission, the server returns `403` with `code: "forbidden"`.
- List queries apply access checks in SQL for both metadata and FTS search.
  Relations to unreadable targets return `{ restricted: true }` without the
  target summary.
- A shared `ARTIFACTY_API_TOKEN` has no personal identity. In public mode with
  user accounts, it can read `public` artifacts but cannot change them or access
  `team` or `private` artifacts. In private mode, it cannot read or create
  artifacts. Administrative privileges on other server routes do not give it
  a personal artifact identity.
- In public mode with no user accounts, user access checks do not apply.

Guidance: use separate stores for mutually untrusted parties. Administrators can
read, write, and reassign any artifact in their store.

### Public Share Links and Network Restrictions

Risk: a copied share link can disclose an artifact to anyone who holds the link.
An incorrect network policy can either expose the server or lock out its
administrator.

Controls:

- Share links provide read-only access. The owner or an administrator creates
  and revokes them. A link can select the latest version or one fixed version.
- Links expire. Private site mode disables them unless an administrator enables
  them. The server stores token hashes and shows the raw token only at creation.
- Share pages omit artifact ownership, tags, history, and internal artifact URLs.
  They use `Referrer-Policy: no-referrer` and `Cache-Control: no-store`.
- By default, all HTTP requests, including share links, obey the configured
  IP/CIDR allowlist. An administrator can enable **Allow shared links outside
  these IP ranges**, which is off by default. This exception permits only
  read access to a valid shared page and its raw content. It does not permit
  access to the dashboard, search, API, MCP, or ordinary artifact URLs.
  Expired or revoked links do not grant access. In private mode, the separate
  setting that permits shared links must also be enabled. Changes to this
  exception use the same confirmation and rollback process as IP ranges.
  The server checks the TCP peer address. Only when the peer is listed in
  `ARTIFACTY_TRUSTED_PROXIES` does it use the client address from
  `X-Forwarded-For`.
- A network change must include the administrator's current address. It remains
  pending until confirmed. If it expires without confirmation, Artifacty restores
  the previous policy. Administrators can also roll back a pending change.

Guidance: treat share links as credentials. Revoke a link if it reaches an
unintended recipient. When using a reverse proxy, account for its TCP peer
address in the network policy.

### Retention Purge Gate

Risk: an incorrect retention policy can permanently delete artifacts and their
version files. For example, an operator could set `purgeArchivedAfterDays` too
low or apply it without reviewing the affected artifacts. Purging permanently
deletes artifact content. Audit and event pruning also permanently deletes
history; the purge gate does not protect these records.

Controls:

- Changing `archiveAfterDays`, `purgeArchivedAfterDays`, `auditRetentionDays`,
  `eventRetentionRows`, or `keepTags` does not delete data. The new policy takes
  effect on the next sweep or explicit `artifacty retention run`.
- `artifacty retention run --dry-run` previews archive, purge, and history
  pruning candidates without changing the store. Without `--dry-run`, the CLI
  applies the policy. `POST /api/admin/retention/run` defaults to `dryRun: true`;
  send `dryRun: false` to apply it. `/admin/retention` displays a preview before
  an administrator runs cleanup.
- Archiving removes an artifact from active lists without deleting content.
  `artifacty restore` reverses it. The existing owner or administrator check
  on `archiveArtifact` is the only access requirement.
- Purging is irreversible and additionally requires
  `ARTIFACTY_RETENTION_ALLOW_PURGE=true` in the server's environment. A
  policy with purge candidates but no allow-purge gate set records them as
  `purgeSkipped: true` in the sweep result instead of silently doing nothing or
  deleting the candidates. The CLI and scheduled sweeps permit purging when
  this environment variable is set; the CLI does not require `--allow-purge`
  as a second gate. Browser and HTTP API runs additionally require the
  "Allow purge" choice or `allowPurge: true`. None of these options bypasses
  the environment-variable check.
- Every applied sweep writes one `retention-sweep` audit summary row
  (actor `system:retention`), and every purged artifact gets its own
  `retention-purge` audit row before deletion. `retention-purge` rows are
  exempt from `auditRetentionDays` pruning. The audit log therefore keeps a
  record of the purge even after the artifact has been removed.
- A purge deletes the artifact's dependent rows that cascade via foreign
  keys (comments, relations, embeddings) plus its `events` rows and search
  index entries (neither of which has a foreign key to the artifact, so
  those are cleared explicitly rather than relying on `ON DELETE CASCADE`).
  Its audit log rows deliberately survive a purge. They record that the purge
  happened.

### Backup Restore Paths

Risk: a modified backup bundle could name files outside the artifact
directory or invalid artifact IDs.

Controls:

- Restore validates every artifact entry before it changes the store. An
  invalid artifact ID fails with `INVALID_BACKUP_ARTIFACT_ID`. A recorded
  version path other than `artifacts/<id>/v<n>.<ext>` for the same artifact
  and version fails with `INVALID_BACKUP_PATH`. Duplicate IDs, invalid
  version numbers, and unsupported formats fail with `INVALID_BACKUP`.
- Restore never writes to a recorded path. It derives each version file path
  from the artifact ID, version number, and format.
- Every read, write, and delete of a version file must stay inside
  `artifacts/<id>/`. `artifacty integrity` reports a stored path outside that
  directory as an inconsistency.

Guidance: restore only bundles from trusted sources, and keep full backups
private.

## Out of Scope

- Public internet hosting without a separate TLS/auth proxy.
- OAuth. Personal API token scopes and direct or team artifact grants are
  supported, as described above.
- Encrypted-at-rest storage in the current released version. Development work
  on store encryption does not change the released version's security scope.
- Malware analysis of arbitrary artifact content.

## Security Review Checklist

- Run `npm run release:check`.
- Run `artifacty integrity` against important stores.
- Confirm non-local sharing uses a token and trusted LAN/VPN.
- Keep `ARTIFACTY_ENABLE_REACT_RENDERER` disabled unless required.
- Prefer token headers over query tokens in scripts.
- Review generated MCP configs before committing workspace files.
