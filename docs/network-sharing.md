# Network Sharing

English | [한국어](ko/network-sharing.md)

Artifacty stores artifacts locally. By default, the server binds to `127.0.0.1` for use on one machine. For a short sharing session, you can bind to a non-local address. Other machines can then reach the server.

## Recommended Defaults

Use the local server for normal work:

```bash
artifacty serve
```

If another device on a trusted LAN or private VPN needs read access, bind to a specific interface address. Avoid listening on every interface:

```bash
artifacty serve --host 192.168.1.20 --share-mode lan --generate-token
```

For a central internal MCP server, enable `/mcp` explicitly and install clients
with `--mcp-url` and a personal token from `/account`:

```bash
ARTIFACTY_BOOTSTRAP_TOKEN="$(artifacty token --raw)"
artifacty serve --host 10.0.0.50 --share-mode team --api-token "$ARTIFACTY_BOOTSTRAP_TOKEN" --mcp-http --foreground
# Open /login, enter the bootstrap token, and create the first admin.
# Then open /account to issue a personal token.
artifacty install all --mcp-url http://10.0.0.50:8787/mcp --api-token "$ARTIFACTY_PERSONAL_TOKEN"
```

Use `0.0.0.0` only if you intend to listen on every network interface:

```bash
artifacty serve --host 0.0.0.0 --share-mode lan --generate-token
```

### First administrator on a token-protected server

If `ARTIFACTY_API_TOKEN` is set and the store has no user accounts, the API token is the only credential. Artifacty then applies these rules until the first administrator exists:

- The first-administrator form at `/login` shows an **API token** field. Enter the server API token there, with the email, name, and password of the new administrator. Without the correct token, Artifacty does not create the account and shows the form again with status `401`. If you open `/login?token=<token>` with the correct token, the field is already filled. Prefer typing the token, because a token in a URL can appear in browser history.
- Browser pages, raw content, and renderer frames require the API token. Send it as `?token=...` or in a token header. Without it, a browser page redirects to `/login`, and raw content returns `401` with `AUTH_REQUIRED`.
- When a page opens with a valid `?token=`, the response sets the `artifacty_read` cookie so that the browser can follow links that do not carry the token. The cookie value is derived from the API token, not the token itself. The cookie is `HttpOnly` and `SameSite=Lax`, lasts seven days, and is marked `Secure` on HTTPS requests. It only opens browser pages, raw content, and frames; it grants no API, MCP, or write access. Changing `ARTIFACTY_API_TOKEN` invalidates it. Prefer creating the first administrator and signing in instead of browsing with token URLs.
- `/login`, `/logout`, `/health`, `/openapi.json`, and `/docs/api` remain available without the token. API routes, `/mcp`, and export routes keep their own token checks.

The default loopback setup without an API token does not change: the first person who opens `/login` creates the administrator. After the first administrator exists, these rules no longer apply, and normal sign-in and access-mode rules control browser access.

![English first-administrator form on a server with an API token. The API token field is above the email, name, and password fields.](assets/screenshots/first-admin-setup-token.png)

The screenshot shows `/login` on a new store that the server protects with `ARTIFACTY_API_TOKEN`. The **API token** field appears only in this state.

## Required Safeguards

Before binding to a non-local address, set both `ARTIFACTY_SHARE_MODE=lan|team` and an API token. Artifacty rejects startup without these settings.

The generated token protects HTTP API routes and browser write forms. Until the first administrator exists, it also protects browser pages, as described in [First administrator on a token-protected server](#first-administrator-on-a-token-protected-server). For scripts, use the `x-artifacty-token` or `Authorization: Bearer <token>` header. Local foreground sessions can use `?token=...` URLs. These URLs can expose tokens in browser history, shell history, reverse-proxy logs, or referrers.

Artifacty does not terminate TLS. Do not expose it directly on the public internet. If a shared instance must cross an untrusted network, put it behind a TLS reverse proxy or a private VPN.

If Artifacty binds outside loopback, startup output warns that other machines can reach the server. The warning also states that Artifacty does not provide TLS. Background `serve` returns the warning in JSON. Foreground `serve` and `src/server.js` also write it to stderr.

## Allowed host names

Artifacty checks the `Host` header of every HTTP request before it handles the request. This check protects a local server from DNS rebinding, where a web page uses its own domain name to reach a server on `127.0.0.1` or the LAN. By default, Artifacty accepts these host names:

- Any IP address, such as `127.0.0.1`, `192.168.1.20`, or `[::1]`.
- `localhost` and names that end in `.localhost`.
- The bind host, if it is a name.
- The host of `ARTIFACTY_URL`.
- If the server listens on an address other than loopback, the computer's host name and that name with `.local`.

A request without a `Host` header is accepted. Artifacty ignores the port when it compares names. It rejects every other name with status `403` and `code: "HOST_NOT_ALLOWED"`, including requests to `/health`.

To accept more names, set `ARTIFACTY_ALLOWED_HOSTS` to a list separated by commas or spaces:

```bash
ARTIFACTY_ALLOWED_HOSTS="artifacty.lan,.corp.example" artifacty serve --host 192.168.1.20 --share-mode lan --generate-token
```

- A plain entry, such as `artifacty.lan`, accepts only that name.
- An entry that starts with a dot, such as `.corp.example`, accepts `corp.example` and every subdomain of it.
- `*` turns off the check. Use it only if another component, such as a reverse proxy, already rejects unexpected host names.

Set this variable when clients reach the server through a LAN DNS name, such as `artifacty.lan` or a Tailscale name under `.ts.net`, or a name in `/etc/hosts`. These names are not accepted by default.

Behind a reverse proxy, the `Host` header that Artifacty receives must be an allowed name. Use one of these setups:

- Configure the proxy to pass the public `Host` header (for nginx, `proxy_set_header Host $host;`) and set `ARTIFACTY_URL` to the public address. Its host is then accepted automatically.
- If the proxy sends its upstream name instead, such as `artifacty-backend`, add that name to `ARTIFACTY_ALLOWED_HOSTS` or use it as the host of `ARTIFACTY_URL`.

Otherwise, every request through the proxy fails with `HOST_NOT_ALLOWED`. If the request comes from a peer in `ARTIFACTY_TRUSTED_PROXIES`, Artifacty also checks every name in `X-Forwarded-Host`.

## IP ranges and shared links

In **Administration → Access → Network access**, enter one allowed IP address
or CIDR per line. Commas also work. An empty list allows all addresses. Include
the IP address of your current connection. Save the policy, then confirm it
within 120 seconds. If you do not confirm it, Artifacty restores the previous
policy on the first access after the deadline.

**Allow shared links outside these IP ranges** is off by default. Enable it to
let people outside the allowed ranges read an artifact through its valid shared
link. Only the shared page, its raw content, and the public style, script, and
icon files that the page loads are exempt. The dashboard,
search, API, MCP, and ordinary artifact URLs remain restricted. Expired or
revoked links do not grant access. Private mode still requires the separate
setting that permits shared links in private mode. Saving this option uses the
same confirmation and rollback process as the IP ranges.

By default, Artifacty applies the rules to the direct socket peer and ignores
forwarded IP headers. With a reverse proxy, the peer is the proxy. If
`ARTIFACTY_TRUSTED_PROXIES` lists the proxy, Artifacty applies the rules to the
client address that it reads from `X-Forwarded-For`, as described in
[Reverse proxies and audit addresses](#reverse-proxies-and-audit-addresses).
Artifacty never reads the `Forwarded` header. Without a trusted proxy list,
enforce client IP restrictions at the proxy.

## Browser Write Behavior

Remote browsers can read pages allowed by the current access mode and artifact permissions. To submit a browser form, the request origin must exactly match an origin of this server: the same scheme, host, and port. Artifacty accepts these origins:

- The scheme and `Host` header of the request. For example, `Origin: http://10.0.0.50:8787` matches `Host: 10.0.0.50:8787`.
- The origin of `ARTIFACTY_URL`.
- If the request comes from a peer in `ARTIFACTY_TRUSTED_PROXIES`, the origin built from the first `X-Forwarded-Proto` value and the first `X-Forwarded-Host` value. If a header is missing, Artifacty uses the scheme of the connection or the `Host` header instead.

A page on another port of the same computer, such as `http://localhost:3000`, is a different origin and cannot submit writes. Routes that change data reject these requests with `403` and `NON_LOCAL_ORIGIN` to reduce CSRF risk. A request without an `Origin` header is accepted, unless the browser marks it as a cross-site or same-site request with `Sec-Fetch-Site`. Scripts and agents usually send no `Origin` header. For them, use API or MCP writes with an explicit token header.

Keep the origin check enabled. A write request from the central dashboard should pass when its origin matches the server. A write from another website or another local port should fail with `NON_LOCAL_ORIGIN`.

## Renderer Guidance

Treat artifact content as untrusted. Artifacty uses sandboxing and CSP controls to render HTML, SVG, Mermaid, and React. Shared content still reaches each viewer's browser. Keep `ARTIFACTY_ENABLE_REACT_RENDERER` disabled for LAN sessions unless every viewer trusts the artifact source.

Raw content (`/artifacts/:id/raw` and the raw content of a shared link) is served with a `sandbox` Content Security Policy that blocks scripts. HTML content (`text/html` or `application/xhtml+xml`) is returned as `text/plain` source, so the browser shows the markup instead of rendering a page. Use the artifact viewer to see rendered HTML. An HTML or SVG artifact opened directly through `/raw` therefore cannot run code as the signed-in user. The React frame, when enabled, also carries a `sandbox allow-scripts` policy if someone opens its URL directly.

See [threat-model.md](threat-model.md) for the full trust-boundary summary.

For a durable internal deployment where many MCP clients share one central
Artifacty instance, see [central-team-deployment-design.md](central-team-deployment-design.md).

## Reverse proxies and audit addresses

Set `ARTIFACTY_URL` to the externally reachable HTTP(S) base URL. Artifacty normalizes trailing slashes and uses that address in browser pages and OpenAPI. Without this setting, the listening address remains the default. Set it when a TLS reverse proxy serves Artifacty, because the server cannot see TLS that the proxy terminates. Browser forms from this exact origin pass Origin checks. Requests through an `https` address that use this origin or its host receive `Secure` cookies. Requests through the direct listening address still work and do not receive `Secure` cookies over plain HTTP. The host of `ARTIFACTY_URL` is also an [allowed host name](#allowed-host-names).

Set `ARTIFACTY_TRUSTED_PROXIES` to a comma- or newline-separated list of proxy IP addresses or CIDRs. Invalid entries prevent server startup. Only a trusted socket peer may supply `X-Forwarded-For`. Artifacty reads the list from right to left and stops at the first untrusted address. Values further left come from the client and do not affect the result. A request without the header, or a chain containing only trusted addresses, uses the socket peer. If an entry that Artifacty must read is malformed, or the header exceeds 8192 bytes or 100 entries, the client address is unresolved: a non-empty network policy denies the request, and all such requests share one rate-limit bucket. Empty trust lists ignore forwarded headers. Configure the proxy to append its peer address; do not trust arbitrary upstream header values.

A trusted proxy can also report the address that the browser used. For requests from a trusted proxy, Artifacty uses `X-Forwarded-Proto` (`http` or `https`) and `X-Forwarded-Host` as an additional expected origin for the browser origin check. If `X-Forwarded-Proto` is `https`, the response marks session cookies `Secure`. Every name in `X-Forwarded-Host` must also be an allowed host name. Configure the proxy to set these headers itself and to replace any values that the client sent. Requests from other peers cannot add an origin with these headers.

The resolved address drives network policy, policy lockout checks, rate limiting and ongoing SSE checks. New HTTP audit records store it as `metadata.clientAddress`; old records and local CLI operations do not gain an address retroactively. `/api/audit` requires an administrator and the `admin` token scope. Non-administrator audit readers do not receive this field. Event, webhook and notification payloads do not gain the address. Full administrator backups include audit records and must be protected accordingly.
