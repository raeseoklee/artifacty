# Agent Integration

English | [한국어](ko/integrations.md)

Artifacty exposes one shared MCP stdio server and one local browser server.

Use Node.js 22.16.0 or newer. The optional Babel 8 React renderer requires Node `^22.18.0 || >=24.11.0`. Mermaid 12.4.1 requires an ES2024-capable browser, such as Safari 17.4 or newer. The React renderer runs React 19 from the committed bundle `src/client/react-bundle.js`. Rebuild it with `npm run build:react` after changing the React version.

## Start the Browser Server

```bash
npm start
```

The dashboard uses `http://127.0.0.1:8787` by default. If that port is busy and you did not configure a port, the server uses the next available local port. It records the actual URL in the store. The default store is `~/.artifacty`. To use a different local directory, set `ARTIFACTY_HOME`.

Use a generated startup token when running a protected foreground server:

```bash
node src/cli.js serve --foreground --generate-token
node src/cli.js serve --foreground --host 0.0.0.0 --share-mode lan --generate-token
npm start -- --generate-token
```

When the server runs in the foreground, it prints the generated token and URLs for creating and importing artifacts. You can open these URLs directly. Background runs return the same values in JSON.

To run the local server in the background, use these lifecycle commands:

```bash
node src/cli.js serve --port 8787
node src/cli.js start --port 8787
node src/cli.js status
node src/cli.js stop
```

`serve`, `serve --detach`, and `start` use the same detached-process path. They write `server.pid`, `server.json`, and logs under `ARTIFACTY_HOME` (default `~/.artifacty`). With `--generate-token`, `serve` and `start` generate the API token in the parent CLI process. The JSON response contains the token and create/import URLs. To see attached logs during debugging, use `serve --foreground`.

The lifecycle commands are intended to be cross-platform:

- macOS and Linux: `stop` signals the detached process group first, then falls back to the server process id.
- Windows: `start` hides the child console window. `stop` uses `taskkill /PID <pid> /T`. If Windows requires forceful termination, `stop` retries with `/F`. `--force` uses `/F` immediately.
- All platforms: `status` checks the managed PID file and the HTTP `/health` endpoint. A stale PID alone does not produce a healthy status.

Run diagnostics when setup behaves unexpectedly:

```bash
node src/cli.js doctor
node src/cli.js doctor --skip-mcp
```

`doctor` checks Node version support, local exposure settings, store integrity, managed server health, service definition rendering, and MCP discovery. A stopped server is reported as a warning, not a failure. When `ARTIFACTY_ENABLE_REACT_RENDERER=true` but the optional Babel package is missing, `doctor` warns and states whether the Node version can install it (`^22.18.0 || >=24.11.0`).

To start the server at login or system startup, use the operating system's service manager. Artifacty's `service` command can generate macOS LaunchAgent, Linux systemd user-unit, and Windows Task Scheduler definitions.

Create artifacts directly in the browser at `http://127.0.0.1:8787/new`.

For LAN or VPN sharing, keep the default local binding unless you intentionally need another machine to reach the server. See [network-sharing.md](network-sharing.md) before using `--host 0.0.0.0`.

The browser screens for creating, importing, and editing artifacts use CodeMirror 6. They support Markdown, HTML, JSON, source-like text, SVG, Mermaid, React, SARIF, CSV, image, and video artifacts. Artifacty serves editor and renderer assets from local npm dependencies. It uses `/assets/*.js` and allowlisted `/vendor/npm/*` module routes. For sandboxed iframe imports, `Origin: null` requests receive `Access-Control-Allow-Origin: null`. This lets opaque-origin iframes import local ESM without `allow-same-origin`.

The browser UI defaults to English. Add `?lang=ko` to browser routes to use Korean UI labels; API and MCP payloads are not localized.

## MCP Server Command

Use this stdio command from this repository root:

```bash
node /path/to/artifacty/src/mcp-server.js
```

Useful environment variables:

- `ARTIFACTY_HOME`: store directory, shared by all agents.
- `ARTIFACTY_URL`: optional browser URL override. Leave it unset to let MCP read the last running server URL from `server.json`.
- `ARTIFACTY_MCP_MODE`: `local` by default, or `bridge` to forward stdio MCP to a central HTTP MCP endpoint.
- `ARTIFACTY_MCP_URL`: central MCP endpoint used by bridge mode, for example `http://10.0.0.50:8787/mcp`.
- `ARTIFACTY_API_TOKEN`: required token for HTTP API routes when configured. Generate one with `node src/cli.js token --raw`.
- `ARTIFACTY_SHARE_MODE`: set to `lan` or `team` before binding outside localhost.
- `ARTIFACTY_ALLOW_SECRETS`: set to `true` only when intentionally storing detected secrets.

## Automatic Install

Artifacty can write MCP configuration for supported local agents:

```bash
node src/cli.js install claude
node src/cli.js install codex
node src/cli.js install gemini
node src/cli.js install copilot
node src/cli.js install cursor
node src/cli.js install all
node src/cli.js check
```

Choose the command for your agent, or use `install all` for all supported clients. Add `--dry-run` to preview changes without writing configuration files.

Start the central team server in a server terminal:

```bash
ARTIFACTY_BOOTSTRAP_TOKEN="$(node src/cli.js token --raw)"
node src/cli.js serve --foreground \
  --host 10.0.0.50 \
  --share-mode team \
  --api-token "$ARTIFACTY_BOOTSTRAP_TOKEN" \
  --mcp-http
```

Keep that terminal running. Open `http://10.0.0.50:8787/login`, create the first administrator, then issue a personal token at `/account`. On each client machine, open another terminal in its Artifacty checkout. Replace the placeholder below with that user's personal token before installing the MCP configuration:

```bash
ARTIFACTY_PERSONAL_TOKEN="paste-your-personal-token-here"
node src/cli.js install all \
  --mcp-url http://10.0.0.50:8787/mcp \
  --api-token "$ARTIFACTY_PERSONAL_TOKEN"
```

Administrators can create users one at a time from `/admin/users` or import a
CSV from the same page. The CLI can import the same file when run on the server:

```csv
email,name,role,password,password_reset_required
user@example.com,User,user,,
admin2@example.com,Admin Two,admin,temporary-password,true
```

```bash
artifacty users import --file users.csv
```

If a row has no password, Artifacty generates a temporary password. It shows
this password only in the import result and always requires a password change.
Supplied passwords also require a change by default. For a supplied password,
CSV `password_reset_required=false` disables that requirement; CLI
`--no-password-reset` changes the default for rows without that CSV setting.
Users whose reset is required must change their password before opening
`/account` and issuing MCP/API tokens.

- Claude: writes project `.mcp.json`. The parent `MCP_TIMEOUT` environment variable controls the startup timeout. The default is 30 seconds. Artifacty does not add a per-server `.mcp.json` `timeout` field.
- Codex: writes or replaces `[mcp_servers.artifacty]` in `~/.codex/config.toml`. To use another file, pass `--config`. The generated block uses a 30-second startup timeout for slower Windows or cold-start environments.
- Gemini: writes project `.gemini/settings.json` with a 30 second timeout.
- GitHub Copilot in VS Code: writes workspace `.vscode/mcp.json` using the VS Code `servers` shape. Pass `--config` to target a user-profile `mcp.json` instead.
- Cursor: writes project `.cursor/mcp.json` using the Cursor `mcpServers` shape. Pass `--config ~/.cursor/mcp.json` for global Cursor setup.
- `--dry-run` returns the generated config without writing it.
- `--mcp-url <url>` installs stdio bridge mode for central Artifacty. If the URL has no path, `/mcp` is appended.
- `--api-token <token>` is written into the generated MCP environment for bridge mode. For central servers, prefer a personal token issued from `/account`. A configuration file that contains `ARTIFACTY_API_TOKEN` is written with mode `0600`, so only your account can read it. If the file already has the same content, reinstalling removes group and other permissions from it.
- The installer replaces a configuration file atomically. If the path is a symbolic link, it writes the target only when the target is a regular file that you own, and keeps the link. It refuses a dangling link, a directory, or another user's file with `UNSAFE_CONFIG_PATH`.
- With `--mcp-url` and no `--api-token`, the installer does not copy `ARTIFACTY_API_TOKEN` from your shell into the config, because that token usually belongs to a different server. The result includes a warning. Pass `--api-token` with a token that the central server issued.
- `--url <url>` remains a browser-link override and does not enable central MCP by itself.
- `--timeout <ms>` adjusts Codex `startup_timeout_sec` and Gemini `timeout`. It does not change the Claude Code startup timeout. To increase that timeout, set `MCP_TIMEOUT` before launching Claude Code.
- Do not use `artifacty install all --config <path>`. Each MCP client uses a
  different config file shape, so shared config overrides are rejected. Use
  `artifacty install <agent> --config <path>` only when targeting one agent.
- JSON-based installers preserve unrelated servers and replace only the
  `artifacty` entry. If `mcpServers` or `servers` already exists but is not a
  JSON object, Artifacty stops with an error instead of rewriting the file.
- `check` starts the local MCP server and verifies required tools, resources, and prompts through MCP discovery methods.
- `doctor` combines MCP discovery with runtime, storage, server, and service diagnostics.

Codex troubleshooting:

- If Codex reports a duplicate `mcp_servers.artifacty.env` or `artifacty.env`
  key, update Artifacty and rerun the Codex installer. Older installs could
  leave a legacy `[mcp_servers.artifacty.env]` child table behind while adding a
  new inline `env = { ... }` value.

```bash
npm install -g artifacty@latest
artifacty install codex \
  --mcp-url http://10.0.0.50:8787/mcp \
  --api-token "$ARTIFACTY_PERSONAL_TOKEN"
```

## Client Compatibility Matrix

| Client | Config shape | Scope | Timeout behavior | Restart requirement | Notes |
| --- | --- | --- | --- | --- | --- |
| Claude Code | `.mcp.json` `mcpServers` | project | parent `MCP_TIMEOUT`, default 30s | restart Claude Code | no per-server startup timeout field |
| Codex | TOML `[mcp_servers.artifacty]` | user or explicit config | `startup_timeout_sec = 30.0` | restart Codex session | Windows cold starts may need the 30s default |
| Gemini CLI | JSON `mcpServers` | user or project | `timeout: 30000` | reload `/mcp` or restart | `trust` is preserved from installer options |
| GitHub Copilot in VS Code | `.vscode/mcp.json` `servers` | workspace or user profile | client-managed | reload VS Code MCP server | tools are the primary tested surface |
| Cursor | `.cursor/mcp.json` `mcpServers` | workspace or global | client-managed | restart/reload Cursor MCP | tools are the primary tested surface |

All clients should support MCP tools. Each client displays resources and
prompts differently. Artifacty's core workflows use tools and still work when a
client does not display resources or prompts.

Generate a token for protected HTTP routes:

```bash
node src/cli.js token
node src/cli.js serve --generate-token
npm start -- --generate-token
ARTIFACTY_API_TOKEN="$(node src/cli.js token --raw)" node src/cli.js serve --foreground
```

## Claude Code

Manual local stdio MCP server:

```bash
claude mcp add --transport stdio artifacty -- node /path/to/artifacty/src/mcp-server.js
```

Project-scoped `.mcp.json` shape:

```json
{
  "mcpServers": {
    "artifacty": {
      "command": "node",
      "args": ["/path/to/artifacty/src/mcp-server.js"],
      "env": {
        "ARTIFACTY_HOME": "/absolute/path/to/artifacty-store"
      }
    }
  }
}
```

Claude plugins can bundle MCP servers, so this MCP server can later be wrapped as a plugin. The MVP keeps the server standalone so Claude, Codex, Gemini, GitHub Copilot, Cursor, and other MCP clients use the same integration surface.

Claude Code uses a 30 second MCP startup timeout by default. If a slower
environment needs more time, launch Claude Code with a larger `MCP_TIMEOUT`
value, for example `MCP_TIMEOUT=45000 claude`. Do not add a `.mcp.json`
`timeout` field for startup; that field is for tool execution timeout.

## Codex

Add a local MCP server entry to the Codex config:

```toml
[mcp_servers.artifacty]
command = "node"
args = ["/path/to/artifacty/src/mcp-server.js"]
startup_timeout_sec = 30.0
env = { ARTIFACTY_HOME = "/absolute/path/to/artifacty-store" }
```

Restart the Codex session after editing config so the MCP server is loaded.

Codex can publish continuation artifacts directly through MCP. Prefer explicit
`sourceAgent: "codex"` and an `artifactType` when the content is already
Markdown:

```json
{
  "title": "Implementation Handoff",
  "content": "# Handoff\n\n- Continue Phase 3.",
  "format": "markdown",
  "artifactType": "handoff",
  "sourceAgent": "codex",
  "tags": ["handoff"]
}
```

For structured continuation payloads, use `artifacty_import` with `agent:
"codex"`. Artifacty converts handoffs, file bundles, diff walkthroughs, code
reviews, and verification reports into the shared schema. Metadata preserves
changed files, commands, tests, blockers, and next steps.

## Gemini CLI

Add a server to `~/.gemini/settings.json` or `.gemini/settings.json`:

```json
{
  "mcpServers": {
    "artifacty": {
      "command": "node",
      "args": ["/path/to/artifacty/src/mcp-server.js"],
      "env": {
        "ARTIFACTY_HOME": "/absolute/path/to/artifacty-store"
      },
      "timeout": 30000,
      "trust": false
    }
  }
}
```

Then run `/mcp` inside Gemini CLI to confirm that the Artifacty tools are connected.

## MCP Tools

[MCP public API](mcp-public-api.md) describes every argument and result. The server offers these tools:

- Create and change: `artifacty_create` (`artifacty_publish` is its backwards-compatible alias), `artifacty_import`, `artifacty_update`, `artifacty_set_visibility`, `artifacty_set_sharing`, `artifacty_archive`, and `artifacty_restore`. `artifacty_get_sharing` reads an artifact's shares.
- Find and read (read-only): `artifacty_find_related`, `artifacty_list`, `artifacty_get`, `artifacty_diff`, `artifacty_audit`, `artifacty_info`, and `artifacty_wait`.
- Connect and review: `artifacty_link`, `artifacty_unlink`, `artifacty_comment`, `artifacty_resolve_comment`, and `artifacty_set_review_status`.
- Organize and explain: `artifacty_collection_create`, `artifacty_collection_update`, and `artifacty_explain`.
- Categories: `artifacty_category_list` and `artifacty_category_suggest` (read-only), and `artifacty_category_create`, `artifacty_category_set_membership`, and `artifacty_category_apply`. These tools require a signed-in personal user. An agent shows category suggestions to you and changes categories only after you approve a dry-run plan; see [Let an agent organize categories](organizing-artifacts.md#let-an-agent-organize-categories).

Mutating MCP tools scan content for common API keys and private keys before storage. Pass `allowSecrets: true` only for intentional exceptions. For bundle artifacts, the scan covers the complete bundle JSON and the decoded text of base64 file and asset payloads. A `metadata.secretScan.allowSecrets` value in the input does not allow secrets; Artifacty ignores it.

### Ask before creating an artifact

Agents first call `artifacty_find_related` with the new artifact's title and, optionally, its tags and an excerpt. It returns up to five of your own artifacts that look related. When it returns candidates, the agent asks you to choose one of these:

- **Link as a reference.** The agent creates the artifact with `references` set to the chosen IDs.
- **Publish as a new version.** The agent adds the content to the chosen artifact with `artifacty_update`. `likelySameDocument: true` marks a candidate with nearly the same title.
- **Create a separate artifact.** The agent creates it with no link.

The server's MCP instructions ask agents to follow these steps. If an agent creates an artifact without asking, the result still lists `relatedCandidates`, so the agent can ask you afterwards. The agent asks; Artifacty does not open a dialog of its own.

### After a server update

New or changed MCP tools come from the server that answers the MCP requests:

| How the client connects | Update on each computer? |
| --- | --- |
| HTTP to a central server (`url` ends in `/mcp`) | No. Update the central server. |
| Stdio bridge mode (`ARTIFACTY_MCP_MODE=bridge`) | No. The bridge forwards requests and results unchanged. Update the central server. |
| Local mode (the computer's own store) | Yes. Run `npm install -g artifacty@latest`, or `artifacty update` for a service installation. |

MCP clients read the tool list when a session starts. After the update, restart Claude Code, Codex, or Gemini CLI, or reload the MCP servers in Cursor, before you look for a new tool.

## MCP Resources and Prompts

Artifacty also exposes read-only MCP resources:

- `artifacty://recent`: recent artifacts with pagination and browser URLs.
- `artifacty://schema/v1`: Artifact schema v1 Markdown.
- `artifacty://artifacts/{id}`: artifact JSON with metadata, content, and URLs.
- `artifacty://artifacts/{id}/raw{?version}`: raw latest or versioned content.

Prompt templates:

- `artifacty_handoff`: continuation handoff.
- `artifacty_review`: findings-first code review artifact.
- `artifacty_test_report`: verification evidence.
- `artifacty_visual_qa`: screenshot/media/browser evidence.
- `artifacty_release_notes`: release notes with publish evidence and risks.
- `artifacty_categorize`: suggest categories, review them with you, and apply only the changes you approve.

See [mcp-public-api.md](mcp-public-api.md) for the public MCP surface.

## Importing Agent Artifacts

Use `artifacty_import` or the CLI `import` command when the artifact was produced by another agent and needs normalization before sharing.

```bash
node src/cli.js import --agent claude --file ./artifact.html --tag review
node src/cli.js import --agent codex --file ./handoff.md --tag handoff
node src/cli.js import --agent codex --content '{"agent":"codex","title":"Verification","verification":{"status":"passed","commands":[{"command":"npm test","status":"passed"}]}}'
node src/cli.js import --agent copilot --content '{"agent":"github-copilot","title":"PR Review","findings":[{"severity":"medium","file":"src/app.js","line":42,"title":"Handle missing state"}]}'
node src/cli.js import --agent cursor --content '{"sourceAgent":"cursor","title":"Cursor Handoff","summary":"Editor pass complete.","nextSteps":["Run visual QA."]}'
node src/cli.js import --agent cursor --file ./browser-screenshot.png --tag visual
node src/cli.js import --agent cursor --file ./demo.webm --tag demo
node src/cli.js import --agent gemini --content '{"title":"Options","returnDisplay":"# Options\n- A\n- B"}'
```

Supported converter inputs:

- Claude: local `.html`, `.htm`, `.md`, `.svg`, `.mmd`, `.jsx`, `.tsx`, source files, or JSON payloads with `title`/`content`/Claude artifact `type`.
- Codex: markdown/text/json handoff files; Artifacty-compatible JSON payloads; structured handoff, bundle, diff, review, and verification JSON payloads with `agent` or `sourceAgent` set to `codex`.
- GitHub Copilot: markdown/text/json outputs; Artifacty-compatible JSON payloads; structured handoff, review, diff, and verification JSON payloads with `agent` or `sourceAgent` set to `github-copilot` or `copilot`.
- Cursor: markdown/text/json outputs; Artifacty-compatible JSON payloads; structured handoff, review, diff, verification, screenshot, demo/video, and visual evidence bundle JSON payloads with `agent` or `sourceAgent` set to `cursor`.
- Gemini: `returnDisplay`, `llmContent`, text blocks, or local markdown/text/json files.
- Generic: file extension, content type, HTML doctype/fragments, JSON shape, media data URLs, and markdown headings are used to infer format and title. Generic `text/plain` uploads are upgraded to a more specific format, such as `html`, when filename or content makes that clear.

The converter normalizes source-agent aliases. For example, it stores `claude-code` and `Claude Code` as `claude`. It adds `imported` and source-agent tags. It preserves the raw content as an immutable Artifacty version and records source details under `metadata.artifactyImport`.

The `test/fixtures/` directory contains Copilot and Cursor examples for PR
reviews, screenshots, demo recordings, and visual evidence bundles. Converter
tests verify these examples.

## HTTP API

- `GET /`: dashboard.
- `GET /new`: browser artifact editor.
- `POST /new`: create from the browser editor and redirect to the artifact.
- `GET /import`: browser artifact import form.
- `POST /import`: convert and save pasted agent output.
- `GET /health`: health check. It returns `ok`, `name`, the database backend, and an opaque `storeId`. A request from the same machine that did not pass through a proxy also receives `store`, the store path, because updaters from 0.20.x and earlier check it. Remote and proxied requests never receive the path.
- `POST /mcp`: token-protected MCP Streamable HTTP JSON-RPC endpoint when `--mcp-http` or `ARTIFACTY_MCP_HTTP=true` is enabled.
- `GET /api/artifacts`: list artifacts.
- `POST /api/artifacts`: create artifact.
- `POST /api/import`: convert and save an agent-produced artifact.
- `GET /api/artifacts/:id`: read metadata and content.
- `POST /api/artifacts/:id`: append a version.
- `POST /api/artifacts/:id/archive`: archive without deleting versions.
- `POST /api/artifacts/:id/restore`: restore an archived artifact.
- `GET /api/audit`: list recent audit events, optionally filtered by `artifactId`.
- `GET /artifacts/:id`: browser viewer.
- `GET /artifacts/:id/react-frame?version=n`: gated React renderer frame. Returns content only when `ARTIFACTY_ENABLE_REACT_RENDERER=true`.
- `GET /artifacts/:id/edit`: browser version editor.
- `POST /artifacts/:id/edit`: append a version from the browser editor. Unchanged browser edits record `update-noop` without creating another version.
- `POST /artifacts/:id/archive`: archive from the browser.
- `POST /artifacts/:id/restore`: restore from the browser.
- `GET /artifacts/:id/diff`: compare two versions.
- `GET /artifacts/:id/raw?version=n`: raw content.
- `GET /admin/artifacts/:id/versions`: administrator-only version repair/delete screen.
- `POST /admin/artifacts/:id/versions/:version/repair`: administrator-only replacement of one version's content and format.
- `POST /admin/artifacts/:id/versions/:version/delete`: administrator-only deletion of one version. The last remaining version cannot be deleted.

If `ARTIFACTY_API_TOKEN` is configured, `/api/*` routes require `Authorization: Bearer <token>` or `x-artifacty-token: <token>`. If users exist, personal tokens from `/account` also authenticate API and MCP requests. New artifacts record the token owner's email as `publisherId`. Audit entries use the same identity as `actor`. Browser forms can also accept `?token=<token>` in the URL. Artifacty copies the token to hidden form fields for local team workflows.

Renderer notes:

- `code` artifacts use a read-only CodeMirror viewer with escaped source fallback.
- `svg` artifacts render in a scriptless sandboxed iframe after viewer-side sanitization; `/raw` still returns the original SVG.
- `mermaid` artifacts load the vendored local Mermaid bundle from `/vendor/npm/mermaid/...` in a sandboxed iframe without `allow-same-origin`. The JavaScript asset route answers the iframe's `Origin: null` module request with `Access-Control-Allow-Origin: null`.
- `react` artifacts are source-only unless `ARTIFACTY_ENABLE_REACT_RENDERER=true` is set. When enabled, JSX transformation and React execution happen only in `/artifacts/:id/react-frame`, with `unsafe-eval` scoped to that frame CSP.
- `sarif` artifacts render a bounded findings summary and keep the complete formatted JSON available in the browser viewer and `/raw`.
- `csv` artifacts render as an escaped table with bounded rows and columns; `/raw` preserves the original CSV text.
- `image` and `video` artifacts store base64 content inline, render with native browser media elements, and decode bytes through `/raw`.

## Background Service

Generate platform-specific service definitions:

```bash
node src/cli.js service plist --dry-run
node src/cli.js service unit --dry-run
node src/cli.js service task --dry-run
```

Install the definition for the current OS:

```bash
node src/cli.js service install --dry-run
node src/cli.js service install
node src/cli.js service uninstall --dry-run
```

Use `--platform macos|linux|windows` when preparing a definition for another host. Use `--path` to choose the output path, or the platform-specific aliases `--plist`, `--unit`, and `--script`.

The generated service runs `src/server.js` with explicit `--host` and `--home` arguments. If you configure a port, it also includes `--port`. Otherwise, the default port fallback remains available. If you provide `--api-token`, `--share-mode`, or `--allow-secrets`, the generated definition preserves those values. Because the definition can contain the API token, `service install` writes it with mode `0600` (owner read and write only).

Use the OS service manager to activate the service:

- macOS: `launchctl load ~/Library/LaunchAgents/com.artifacty.server.plist`
- Linux: `sudo loginctl enable-linger $USER`, then `systemctl --user enable --now com.artifacty.server.service`
- Windows: run the generated PowerShell script, which registers and starts the `ArtifactyServer` scheduled task. The task does not receive the API token as a command-line argument, because other local users can read process arguments. If a token is configured, the script writes it to `artifacty-server.env` next to the script, grants access only to the current user, and starts Node with `--env-file`. The token must be printable ASCII without quotes, `#`, or backslashes. `service uninstall` also removes this file.

On Linux central servers, user services stop when the user's systemd manager exits unless lingering is enabled. Run `loginctl show-user $USER -p Linger` to check this setting. The result should be `Linger=yes`. Without lingering, Artifacty may stop after logout and become available only after the user signs in again.

For background services, prefer a stable `ARTIFACTY_API_TOKEN` or `--api-token` value. `serve --generate-token` is intended for temporary interactive sessions; the parent CLI returns the generated token in JSON.

## Backup and Audit

Administrators can open `/admin/backup` to download an artifact backup JSON file
or restore a backup into the current server. Use browser restore for small and medium migrations. Use the CLI for large
bundles.

```bash
node src/cli.js audit --limit 20
node src/cli.js backup
node src/cli.js export --file ./artifacty-backup.json
node src/cli.js import-store --file ./artifacty-backup.json
```

The default backup contains artifact metadata and immutable version contents
in one JSON bundle. It excludes users, sessions, API token records, audit
logs, comments, relations, and sharing grants. A store import replaces the target artifact records and removes
unreferenced version files. Before importing, set `ARTIFACTY_HOME` to a new store or the store you intend to
replace. If the target has comments, relations, or sharing grants, an
artifacts-only import refuses unless you pass `--confirm replace-all`. That
confirmation allows deletion of those records; the default backup cannot
restore them.

For a fuller migration, export with `--full` and import with
`--confirm replace-all`. If the target already has users, `--force-users` is
also required to replace them. Review the [backup scopes and exclusions](../README.md#storage) before restoring.

Upgrade snapshots protect schema migrations and optionally application updates. They preserve raw database security state and differ from JSON export backups. Stop all server and MCP processes before recovery. See [upgrade snapshots and recovery](upgrade-backups.md).
