# Security Policy

English | [한국어](SECURITY.ko.md)

## Supported Versions

Artifacty is pre-1.0. The project provides security fixes for the latest
published minor release. Upgrade to the latest `artifacty` version before reporting a
suspected issue.

## Reporting a Vulnerability

[Report a vulnerability privately on GitHub](https://github.com/raeseoklee/artifacty/security/advisories/new).
Keep the report private until a fix or mitigation is available. If the form
is unavailable, request a private contact channel in a
[GitHub issue](https://github.com/raeseoklee/artifacty/issues/new).
Omit vulnerability details from the public request. Remove secrets, private
artifacts and sensitive network information from all reports.

Include the following information:

- Artifacty version and install method.
- Node.js version and operating system.
- Whether the HTTP server was localhost-only, LAN/team mode, or behind a proxy.
- Whether `ARTIFACTY_API_TOKEN` and `ARTIFACTY_ENABLE_REACT_RENDERER` were set.
- Reproduction steps using non-sensitive sample content.

## Security Model

Artifacty is local-first. The HTTP server binds to `127.0.0.1` by default.
To bind outside loopback, set `ARTIFACTY_SHARE_MODE=lan|team` and an API token.

Artifacty treats artifact content as untrusted:

- HTML, SVG, Mermaid, and React render in sandboxed frames. Each frame uses
  a scoped Content Security Policy (CSP).
- React execution is disabled unless `ARTIFACTY_ENABLE_REACT_RENDERER=true`.
- Raw content is served with a `sandbox` Content Security Policy that blocks
  scripts. Raw HTML is returned as `text/plain` source.
- Mutating browser routes accept only requests from this server's exact
  origin (scheme, host, and port). A page on another port of the same
  computer is a different origin.
- Every request must use an allowed host name. By default, Artifacty accepts
  IP addresses, `localhost`, the bind host, and the host of `ARTIFACTY_URL`.
  `ARTIFACTY_ALLOWED_HOSTS` adds more names. Other names receive `403` with
  `HOST_NOT_ALLOWED`.
- If `ARTIFACTY_API_TOKEN` is set and no user account exists, creating the
  first administrator and opening browser pages require that token.
- API token checks use constant-time digest comparison.
- Before storage, Artifacty scans content for common API keys and private keys,
  including the decoded base64 payloads of bundle artifacts. Only the
  `--allow-secrets` option, the `allowSecrets` input flag, or
  `ARTIFACTY_ALLOW_SECRETS=true` can store content with findings. Artifact
  metadata cannot.

Administrators can select public or private site access. Private mode requires
a personal account and limits artifact access to owners, administrators, and
users with direct or team grants. A grant permits reading, commenting, or editing.
Token scopes further restrict API and MCP actions.

Administrators can also restrict HTTP access by IP address or CIDR range.
Artifacty checks the TCP peer address. If `ARTIFACTY_TRUSTED_PROXIES` lists
the peer, Artifacty instead checks the client address from `X-Forwarded-For`.
For those trusted proxies, `X-Forwarded-Proto` and `X-Forwarded-Host` also
count for the browser origin check. Without that setting, Artifacty ignores
forwarding headers.
In private mode, an administrator must explicitly enable public share links.

Artifacty does not provide TLS termination, remote OAuth, or a hosted sync
service. Do not expose the server directly to the public internet.

## Supply Chain

GitHub Actions publishes npm releases through npm Trusted Publishing OIDC.
Before publication, the release workflow runs lint, tests, and smoke checks on
supported Node versions.

See [docs/threat-model.md](docs/threat-model.md) and
[docs/network-sharing.md](docs/network-sharing.md) for operational guidance.
