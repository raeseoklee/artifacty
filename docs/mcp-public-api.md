# MCP Public API

English | [한국어](ko/mcp-public-api.md)

Artifacty's MCP server is the primary interface for agent-to-agent integration.
It uses local stdio MCP by default. The browser server can also expose a
token-protected HTTP `/mcp` endpoint. Stdio bridge mode lets a client use local
stdio configuration to write to a central Artifacty server. The server targets
MCP protocol `2025-11-25`, with `2025-06-18` still supported.

## Capabilities

`initialize` advertises:

- `tools`: Artifact create, import, list, get, update, archive, restore, link, unlink, diff, audit, and info.
- `resources`: static and dynamic read-only artifact resources, with `subscribe: true` and `listChanged: true`.
- `prompts`: reusable workflow prompt templates.

The server reads the client's `elicitation` capability from `initialize`. Over local stdio, it uses form elicitation only to ask the person whether a new artifact should get the administrator's automatic team shares; see [Automatic team sharing and confirmation](#automatic-team-sharing-and-confirmation).

## Visibility and Access Control

Administrators can select a site-wide `public` or `private` access mode
at `/admin/access`. Public mode preserves the visibility rules below. Private
mode requires a personal identity regardless of artifact visibility: artifact reads are limited to the owner,
administrators, and explicitly shared users or team members; shared recipients
have read, comment, or edit grants. Artifacty applies the strongest permission
from the user's direct and team grants.
Comment grants permit feedback and resolution of the caller's own comments;
edit grants also permit new versions. Sharing, archive/restore, and review-status
management stay owner/admin-only. Over HTTP, including the stdio bridge,
token scopes are an additional restriction: a read-scoped token cannot mutate
even when its user has an edit grant. Trusted local stdio does not enforce
token scopes, but still applies artifact permissions to the identified user.
In private mode, a shared server token or an anonymous stdio connection cannot
read or create artifacts. Use a personal API token for
agent access. Revoking shares or team membership affects subsequent resource
reads, searches, and live notifications. The HTTP transport also obeys the
administrator's IP/CIDR allowlist, using the TCP peer address, not forwarding
headers; local stdio has no HTTP source address.

In public mode, artifact `visibility` and `ownerUserId` control access after the
server has a user account. A personal API token identifies the user. The shared
`ARTIFACTY_API_TOKEN` has no personal identity. Artifacty treats it as an
anonymous caller: it can read `public` artifacts, but cannot write them or
read `team` or `private` artifacts. Authenticated users can read and write
`team` artifacts unless `ARTIFACTY_TEAM_WRITE=owner` restricts writes to the
owner or an administrator. Only the owner or an administrator can write
`public` artifacts or access `private` artifacts through normal artifact routes.

Local stdio uses a personal identity only when `ARTIFACTY_API_TOKEN` resolves to
a personal token in the local store. Otherwise, it is anonymous after the store
has users. Before the store has users, public mode does not apply these user
access checks.

If a caller cannot read an artifact, `artifacty_get` and resource reads return
`ARTIFACT_NOT_FOUND`. List results omit the artifact. These rules prevent
disclosure of its existence. If a caller can read the artifact but lacks the
required write or management permission, the tool result contains
`structuredContent.code === "forbidden"`. See the README Security Model section
for the full rule table.

## Tools

Stable tool names:

- `artifacty_find_related`: read-only. Before creating an artifact, finds the caller's own artifacts that it may relate to, from `title` and optional `content`, `tags`, and `limit` (1-10, default 5). Each candidate has a `score`, the signals that `matched` (`title`, `tags`, `semantic`), and `likelySameDocument`. The result's `nextSteps` tells the agent to ask the person whether to link candidates as references, publish the content as a new version of one with `artifacty_update`, or create a separate artifact. The server's `initialize` instructions ask agents to call it before `artifacty_create`.
- `artifacty_create`: create a native Artifacty artifact. Accepts an optional `relations` array (`[{ toId, relation }]`) to link the new artifact to others in the same call, and an optional `visibility` (`"private"`, `"team"`, or `"public"`). Without `visibility`, the artifact gets the administrator's default visibility for new artifacts (`"team"` unless configured). When the administrator chose teams for automatic sharing, the boolean `autoShare` decides whether the new artifact is shared with them; see [Automatic team sharing and confirmation](#automatic-team-sharing-and-confirmation). These shares send no notifications. The same defaults and `autoShare` apply to `artifacty_publish`, `artifacty_import`, and `artifacty_collection_create`.
  - `references` takes up to 20 artifact IDs and adds a `references` relation to each. When the call links nothing and `skipRelatedCheck` is not `true`, the result also lists `relatedCandidates` and `relatedNextSteps`, so an agent that skipped `artifacty_find_related` can still ask the person. `artifacty_publish` keeps its original result.
  - `categoryIds` takes up to 20 personal or team category IDs that the person chose. The server checks every ID before it creates the artifact. If an ID is unknown or not accessible to the caller, the call returns `CATEGORY_NOT_FOUND` (or `forbidden` for an anonymous caller) and creates nothing. The server then adds the artifact to all of the categories in one all-or-nothing change. If that change fails after the artifact exists, the artifact stays created and the result reports `categories.error` instead of a tool error.
  - `autoCategorize` (default `false`) asks the server to place the artifact. Agents should set it only when the person asked for automatic placement. The server scores the new artifact against the caller's categories, as `artifacty_category_suggest` does for a draft, and adds it to the top candidate only when all of these are true: `noGoodMatch` is `false`, the score is at least 0.25, and the score leads the second candidate by at least 0.15. When `categoryIds` is also given, the server ignores `autoCategorize`; explicit categories win.
  - When `categoryIds` or `autoCategorize` is given, the result includes `categories: { applied, auto, reason, error? }`. Each `applied` entry has `categoryId`, `path`, `scope`, `teamName`, and `score` (`null` for categories from `categoryIds`). `auto` is `true` only when the server chose the category. `reason` explains the decision, and `error` (`{ code, message }`) appears when a placement failed.
  - When nothing was placed and the caller is a signed-in account with at least one category, the result also includes `categorySuggestions` (up to 3 candidates, in the `artifacty_category_suggest` candidate shape) and `categoryNextSteps`. `categoryNextSteps` tells the agent to show the suggestions to the person, ask which to use, call `artifacty_category_set_membership` only after the person chooses, remember that team categories are visible to the whole team, and use `autoCategorize` only on request. Anonymous callers and accounts without categories get neither field. When the account has no categories, the server does not call the embedding provider; when embeddings are disabled, suggestions use title and tag overlap only.
- `artifacty_publish`: backwards-compatible alias for `artifacty_create`. It accepts `categoryIds`, `autoCategorize`, and `autoShare` and returns `categories`, `categorySuggestions`, `categoryNextSteps`, and `sharing` the same way, but it does not list `relatedCandidates`.
- `artifacty_import`: convert external Claude, Codex, Gemini, Copilot, Cursor, Artifacty, or generic payloads. It also accepts `visibility` and `autoShare` and returns `sharing`.
- `artifacty_list`: list artifacts with `query`, `tag`, `sourceAgent`, `artifactType`, `publisher`, `createdAfter`, `createdBefore`, `reviewStatus`, `relatedTo`, `relation`, `mode`, `includeArchived`, `view`, `limit`, and `offset`. `relatedTo` restricts results to artifacts related (in either direction) to the given artifact ID; `relation` further restricts to that relation name. `publisher` matches `publisherId`, `publisherUserId`, or `ownerUserId`. `createdAfter`/`createdBefore` take an ISO date or date-time and return an `isError: true` result with `structuredContent.code === "invalid_filter"` if either value cannot be parsed. `view` names a saved view (by id or name, see docs/roadmap-design.md section 8) whose filters are applied first. Any other argument passed alongside `view` overrides the corresponding filter. `mode` is `"keyword"`, `"semantic"`, or `"hybrid"` (see docs/roadmap-design.md section 6): `hybrid` is the default when `query` is set, using the bundled local ONNX model unless another provider is selected (see [embeddings](embeddings.md)); with embeddings disabled or unavailable, `semantic`/`hybrid` silently fall back to `keyword` and the response's `search.fallback` is `true`. Responses include `search.mode` and, for `semantic`/`hybrid` results, a per-artifact `searchScore`.
- `artifacty_get`: read one artifact by `id` and optional `version`. The response includes `relations: { outgoing, incoming }`, where each entry contains the related artifact's summary (or `missing: true` if the target no longer exists). Pass `includeComments: true` to also return `comments`, the requested version's open (unresolved, non-deleted) comments; omitted by default.
- `artifacty_update`: append an immutable version. Accepts an optional `expectedVersion` (the `latestVersion` returned by `artifacty_get`); if `latestVersion` has changed since that read, the call returns an `isError: true` tool result with `structuredContent.code === "version_conflict"` and `structuredContent.latestVersion` without creating a version. This prevents a concurrent change from being silently discarded. Agents should pass `latestVersion` from their last `artifacty_get` as `expectedVersion` when updating. Also accepts an optional `relations` array like `artifacty_create`. An update never changes visibility; its `visibility` argument is ignored. Use `artifacty_set_visibility` instead.
- `artifacty_archive` / `artifacty_restore`: toggle archive state. Requires the artifact's owner or an admin once any user account exists.
- `artifacty_set_visibility`: change `id`'s `visibility` to `"private"`, `"team"`, or `"public"`. Requires the artifact's owner or an admin once any user account exists.
- `artifacty_get_sharing`: read-only. Returns `{ userIds, teamIds, userPermissions, teamPermissions }` for `id`. Requires the artifact's owner or an admin; other callers get an `isError: true` result.
- `artifacty_set_sharing`: write. Changes `id`'s shares and returns the new share set. By default it merges: `add.users` and `add.teams` take `[{ id, permission? }]`, and `remove.userIds` and `remove.teamIds` take ID arrays. An `add` entry sets that user or team to the given permission, even when this lowers an existing grant, so the caller decides. Without a permission, an existing share keeps its permission and a new share gets the administrator's default share permission (`"read"` unless configured). Pass `replace: { userIds, teamIds, userPermissions?, teamPermissions? }` instead of `add` and `remove` to set the complete share set, as the browser form does. Pass `makePrivate: true` alone to remove every user and team share and set the visibility to `"private"` in one transaction with one `artifact-make-private` audit entry; the result then also has `visibility`, `previousVisibility`, and `removed: { userIds, teamIds }`. Share links stay valid until the owner or an administrator revokes them. `makePrivate` cannot be combined with `add`, `remove`, or `replace`. Requires the artifact's owner or an admin; invalid input and denied calls return `isError: true`. Newly added users and members of newly added teams get a shared-with-me notification. Shares decide access in private server mode; in public mode, visibility decides access.
- `artifacty_link`: create a typed, directional relation from one artifact (`id`) to another (`toId`) with a `relation` name: `derived-from`, `supersedes`, `reviews`, `references`, or `part-of`.
- `artifacty_unlink`: remove a previously created relation given the same `id`, `toId`, and `relation`.
- `artifacty_comment`: add a comment or a reply to an artifact (`id`), given `body` (Markdown, up to 16 KB), and optional `version` (defaults to the latest), `anchor` (a format-specific rendering hint, e.g. `{ line: 42 }`, not validated against content), and `parentId` (reply to a root comment; threads are one level deep, so the target must not itself be a reply).
- `artifacty_resolve_comment`: mark a comment (`id`, `commentId`) resolved.
- `artifacty_set_review_status`: set an artifact's (`id`) `status` to `none`, `pending`, `changes-requested`, or `approved`. Requires the artifact's owner or an admin once any user account exists. Automatically resets to `pending` (noted in that update's audit metadata) when a new version is appended after `approved`.
- `artifacty_diff`: diff two versions of an artifact given `id` and optional `from`/`to` (defaults: `to` = latest version, `from` = `to - 1`) and `view` (`structured` or `lines`; defaults to `structured` for JSON-like formats — `json`, `sarif`, `csv`, `notebook`, `bundle` — and `lines` otherwise). Returns a compact unified-diff text in `content[].text` and the structured diff (JSON path entries, CSV row/cell entries, line entries with word-level highlight ranges, or bundle per-file entries) in `structuredContent`, capped at `ARTIFACTY_MAX_DIFF_ENTRIES` (default 5000) with `structuredContent.structuredDiff.truncated` set when the cap is hit.
- `artifacty_audit`: list audit events. It follows the same rule as `GET /api/audit`: store-wide rows that have no artifact (sign-ins, users, tokens, webhooks, and settings) are returned only to an administrator whose credential has the `admin` scope. Other callers receive the history of artifacts that they can read. A local stdio connection without a personal API token is the local operator and receives the full log, like `artifacty audit`. Webhook rows show only the scheme, host, and port of the webhook URL.
- `artifacty_info`: return the store path, browser URL, transport, and protocol information. The absolute `store` path is returned only over local stdio; over HTTP MCP, including through a stdio bridge, the field is omitted. The result also includes `embeddings: { provider, model } | null` reporting whether a semantic-search embedding provider is configured, and `artifactDefaults: { visibility, autoShareTeams: [{ teamId, permission }], sharePermission, mcpShareConfirmation } | null`, the defaults an administrator set for new artifacts and shares (team IDs only).
- `artifacty_wait`: `{ artifactId?, tag?, type?, timeoutMs }` blocks up to `timeoutMs` (default 30000, max 120000) for the first change event matching the filter, and returns it as `structuredContent.event`, or `{ timedOut: true }` if none arrived in time. It works over any transport, including stateless HTTP, where `resources/subscribe` cannot push notifications (see Resources below). Clients that cannot receive pushed notifications can use this long-poll operation.

### Automatic team sharing and confirmation

An administrator can choose teams that every new artifact is shared with (**Access** > **Defaults for new artifacts** > **Automatic team sharing**). In private server mode, these shares give the teams access at once. So that a person who wants a private document does not get team shares by accident, the MCP create tools (`artifacty_create`, `artifacty_publish`, `artifacty_import`, and `artifacty_collection_create`) take a boolean `autoShare`:

- `autoShare: true` shares the new artifact with the automatic teams.
- `autoShare: false` creates it without these team shares. It does not change `visibility`.

The server's `initialize` instructions and the tool descriptions tell agents to ask the person before creating, naming the teams and their permissions, unless the person already said, and then to pass `autoShare`. When no automatic teams are configured, `autoShare` has no effect and nothing below applies.

When an agent leaves `autoShare` out and automatic teams exist, the server does the following before it creates anything:

1. **The client supports form elicitation.** The client declared `capabilities.elicitation` in `initialize`: `{}` (2025-06-18), or `{ "form": {} }` or `{}` (2025-11-25). A capability with only `url` does not count. The server then sends the client an `elicitation/create` request on the same stdio stream. The request id is a string such as `"artifacty-1"`, separate from the client's request ids. With 2025-11-25, the request includes `"mode": "form"`; with 2025-06-18, it leaves `mode` out. The `message` names the artifact title, the teams, and their permissions in the server's default language (English or Korean). The schema is flat:

   ```json
   { "type": "object", "properties": { "share": { "type": "boolean", "title": "Share with 연구소 (Read)", "description": "Turn this off to create the artifact without these team shares.", "default": true } }, "required": ["share"] }
   ```

   The server follows the person's answer:

   - `accept` with `content.share` `true` or `false`: creates the artifact with or without the team shares.
   - `decline`: creates the artifact without the team shares and, unless the call passed `visibility`, with `"private"` visibility. The result's `sharingNextSteps` says so.
   - `cancel`: creates nothing and returns a tool error with `structuredContent.code` `SHARE_CONFIRMATION_CANCELLED`.
   - `accept` without a boolean `share`: creates nothing and returns `SHARE_CONFIRMATION_INVALID`.
   - No answer within 120 seconds: creates nothing, sends `notifications/cancelled` for the request id, and returns `SHARE_CONFIRMATION_TIMEOUT`. `ARTIFACTY_MCP_ELICITATION_TIMEOUT_MS` changes the wait (maximum 600000). A late answer is ignored.
   - A JSON-RPC error response, for example when the client cannot show the form after all: the server falls back to step 2.

   While the server waits, it keeps answering the client's other requests, including other tool calls. Each create asks separately.

2. **The client does not support elicitation, or the transport cannot carry server-to-client requests.** This covers clients without the capability, bridge mode (`ARTIFACTY_MCP_MODE=bridge`), and the HTTP `/mcp` endpoint. The administrator's **Confirmation before MCP sharing** setting (`mcpShareConfirmation` in `artifactDefaults`) decides:

   - `ask` (default): the server creates nothing and returns a tool error with `isError: true` and `structuredContent: { code: "SHARE_CONFIRMATION_REQUIRED", teams: [{ teamId, teamName, permission }] }`. The text tells the agent to ask the person whether to share with the listed teams and then call again with `autoShare: true` or `autoShare: false`.
   - `notify`: the server creates the artifact with the team shares. The result's `sharingNextSteps` tells the agent to tell the person and to offer to remove the shares with `artifacty_set_sharing` (`remove.teamIds`, or `makePrivate: true`).

Every create result from these tools includes `sharing: { autoShared: [{ teamId, teamName, permission }], confirmation }`. `autoShared` lists the team shares that were applied. `confirmation` is `argument` (the call passed `autoShare`), `accepted` or `declined` (the person answered the elicitation), `notify` (shared under the `notify` setting), or `none` (no automatic teams). The HTTP `POST /api/artifacts` and `POST /api/import` routes accept the same `autoShare` and return `sharing.autoShared`; there, an omitted `autoShare` applies the automatic shares, as before.

### Category tools

Category tools require a signed-in personal user, such as a personal API token. An anonymous caller or a shared server token receives a tool error with `structuredContent.code === "forbidden"`. A token without the `write` scope cannot see or call the three write tools. Categories, team membership rules, and limits are the same as in the browser; see [Organizing artifacts](organizing-artifacts.md#let-an-agent-organize-categories).

- `artifacty_category_list`: read-only. `{ artifactId? }` returns `{ categories, teams }`. Each category has `id`, `name`, `scope` (`personal` or `team`), `parentId`, `teamId`, `teamName`, `artifactCount` (artifacts readable by the caller), and `path`, a readable path such as `"Projects / Alpha"`. With `artifactId`, each category also reports `containsArtifact`. `teams` lists the teams in which the caller can create team categories.
- `artifacty_category_create`: write. `{ name, scope?, teamId?, parentId? }` creates a category and returns it with its `path`. `scope` defaults to `personal`. A team category requires `teamId` and is visible to every member of that team. `parentId` must name a category in the same personal or team scope. A duplicate sibling name returns `CATEGORY_EXISTS`.
- `artifacty_category_set_membership`: write. `{ categoryId, artifactIds, present, dryRun? }` adds 1 to 200 artifacts to one category (`present: true`) or removes them (`present: false`). Use it, for example, to remove a mistaken addition. Removing a membership does not change or delete the artifact. `dryRun` defaults to `false`.
- `artifacty_category_suggest`: read-only. Pass exactly one of `artifactIds` (up to 50), `uncategorized: true`, or `draft`, and optionally `categoryIds`, `limit` (1-10, default 3), and `minScore` (0-1, default 0.25). It never changes a category. The result has `method` (`semantic` or `lexical`), `embeddings` (`{ provider, model }` or `null`), `truncated`, `nextSteps`, and `suggestions`. Each suggestion has `artifactId`, `title`, `currentCategoryIds`, `semanticBaseline`, `noGoodMatch`, and ranked `candidates` with `categoryId`, `name`, `path`, `scope`, `teamId`, `teamName`, `score`, `signals`, `memberCount`, and `examples`. Categories that already contain the artifact are not candidates. `signals.semantic` is calibrated: many embedding models give unrelated text a high raw similarity, so the signal measures how far the similarity rises above `semanticBaseline`, the median similarity between the artifact and the other artifacts in the store. With fewer than 5 other stored embeddings, the baseline is 0 and the raw similarity is used. `semanticBaseline` is `null` when the artifact has no stored embedding. `draft` (`{ title, content?, tags? }`) suggests categories for an artifact that does not exist yet. `title` is required (up to 500 characters), `tags` takes up to 50 strings of up to 100 characters, and only the first 2000 characters of `content` are used. The draft returns one suggestion with `artifactId: null` and empty `currentCategoryIds`. When an embedding provider is configured and the store has stored embeddings, the server embeds the draft once (title, tags, and the content excerpt) and compares it like a stored artifact, including the baseline; otherwise it uses title and tag overlap. `nextSteps` tells the agent to show the suggestions to the person, ask which to apply, never apply them on its own, and treat team categories as shared with other people.
- `artifacty_category_apply`: write. `{ changes: [{ categoryId, artifactId, present }], dryRun? }` applies 1 to 200 reviewed membership changes. **`dryRun` defaults to `true`**, so a call without it saves nothing and returns the plan. The agent must call it with `dryRun: true` first, show the plan to the person, and call it with `dryRun: false` only after the person approves.

`artifacty_category_set_membership` and `artifacty_category_apply` return the same result: `{ dryRun, results, changedCount, undo }`. Each entry in `results` has `categoryId`, `categoryName`, `scope`, `teamId`, `artifactId`, `present`, `wasPresent`, and `changed`. `changed: false` means that the artifact was already in the requested state. `undo` lists the changes that reverse this call; pass it as `changes` to `artifacty_category_apply` with `dryRun: false` to reverse the applied changes. Both tools are all-or-nothing: if one category or artifact is missing or unreadable, the call returns `CATEGORY_NOT_FOUND` or `ARTIFACT_NOT_FOUND` and changes nothing. Invalid arguments return `INVALID_INPUT` or `invalid_arguments`. Each applied change writes a `category-artifact-add` or `category-artifact-remove` audit event.

Tool schemas use Artifacty schema v1 formats and artifact types. During 0.x releases, maintainers may add optional
properties. They should not rename existing properties without a documented
migration.

Storage validation errors and not-found errors carry a machine-readable `code`.
This includes relation and comment errors. `tools/call` returns an
`isError: true` tool result with `structuredContent.code`, rather than a
JSON-RPC protocol error. Example codes include `INVALID_RELATION`,
`SELF_RELATION`, `ARTIFACT_NOT_FOUND`, `RELATION_NOT_FOUND`,
`COMMENT_NOT_FOUND`, `THREAD_TOO_DEEP`, `COMMENT_TOO_LARGE`, and
`INVALID_REVIEW_STATUS`. Clients can use the code without parsing error text.

## Interactive explanations (since 0.17.0)

These additions are available in Artifacty 0.17.0 and later.

- `artifacty_explain`: create a private `explainer` artifact from `sourceId`, optional positive `sourceVersion`, optional `title`, a structured `explainer` object, and optional `provenance`. The caller must be able to read the source and create an artifact. A multiuser store requires personal authentication. The tool does not invoke a model or generate an explanation; the calling agent supplies the content.
- The result has a `derived-from` relation to the source. Its version metadata records `explainerSourceVersion` and `explainerSourceSha256`. Source content remains unchanged, and access to the new artifact does not grant source access. Copied excerpts follow the new artifact's permissions.
- The MCP prompt `artifacty_explanation` accepts required `artifactId` and optional `goal`. It provides authoring instructions, including reading the source and separating source-supported claims, interpretations, and assumptions.

See [interactive explanations](interactive-explainers.md) for a complete call, the four block types, and validation limits. Source labels and citations are author declarations, not server-verified facts.

## Collections and author provenance (since 0.17.0)

These additions are available in Artifacty 0.17.0 and later.

- `artifacty_collection_create`: create a collection from `title`, optional `description`, and `sections`. Each section has `id`, `title`, and `items`; each item references `artifactId`, with `version: "latest"` or a positive version number and `display: "inline"` or `"card"`.
- `artifacty_collection_update`: append a collection version with `id`, the complete section list, and `expectedVersion` from the last read. A stale version returns a conflict. If existing references are unavailable, restore access or explicitly use `dropUnavailableReferences: true` to remove them from the new version; earlier versions remain unchanged.
- `artifacty_get` and artifact resources read collections through the existing artifact interface. Collection access does not grant access to child artifacts. Unreadable references are omitted from the returned collection content.

Create, import, update, and collection tools accept `provenance: { tool, provider, model }`. Supply actual values or omit unknown fields. The server derives user identity from the request context; client-supplied provenance cannot assign another user. `createdBy` records the initial author and `version.provenance` records the selected version’s author. The artifact-level `provenance` describes the latest version.

For stdio, the client name declared during `initialize` can identify the tool. It is still a client declaration, not verified software identity. Model identifiers are self-reported. Stateless HTTP and bridge calls do not retain client identity from an earlier initialization. See [organizing artifacts and author history](organizing-artifacts.md) for a complete collection call and provenance details.

## Resources

Static resources:

- `artifacty://recent`: JSON list of recent artifacts with pagination and browser URLs.
- `artifacty://schema/v1`: Markdown reference for Artifacty schema v1.

Resource templates:

- `artifacty://artifacts/{id}`: JSON artifact metadata, selected version, content, and URLs.
- `artifacty://artifacts/{id}/raw{?version}`: raw artifact content for latest or specified version.
- `artifacty://artifacts/{id}/graph`: JSON depth-2 adjacency list of artifacts reachable from `{id}` through relations, as `{ rootId, nodes, edges }` where `nodes` are artifact summaries and each edge is `{ from, to, relation }`.

Resources are read-only and may record an audit `read` event for artifact content.

### Subscriptions

`resources/subscribe` accepts `{ uri }` for `artifacty://artifacts/{id}` (that
artifact only) or `artifacty://recent` (every artifact). While subscribed, a
matching change event sends `notifications/resources/updated` with the same
`{ uri }`. `resources/unsubscribe` accepts the same `{ uri }` shape and stops
delivery.

Subscriptions deliver notifications only over the **stdio transport**. One MCP
context lasts for the whole process and writes notifications to stdout.

The streamable-HTTP `/mcp` transport creates a stateless JSON-RPC context for
each POST request. The stdio bridge (`ARTIFACTY_MCP_MODE=bridge`) uses the same
HTTP transport. After the server sends a response, no connection remains for
push notifications. These transports accept `resources/subscribe`, as the
protocol requires, but do not deliver notifications. Clients should use
`artifacty_wait` for a bounded long-poll within one request. Alternatively,
clients can poll with `artifacty_list`.

## Prompts

Prompt names:

- `artifacty_handoff`
- `artifacty_review`
- `artifacty_test_report`
- `artifacty_visual_qa`
- `artifacty_release_notes`
- `artifacty_categorize`

Each prompt returns one user message. The message instructs an agent to create
or update an artifact with searchable `artifactType`, `sourceAgent`, and tags.
Prompts accept optional context arguments such as `artifactId`, `goal`, `scope`,
`target`, or `version`. `artifacty_handoff` and `artifacty_review` additionally
instruct the agent to pass `relations` on the create/update call so Artifacty automatically adds the graph relations: `artifacty_handoff` recommends
`relations: [{ toId: <source artifact ID>, relation: "derived-from" }]`, and
`artifacty_review` recommends `relations: [{ toId: <reviewed artifact ID>, relation: "reviews" }]`.
For a short review with a few findings, `artifacty_review` recommends
`artifacty_comment`. It recommends `artifacty_set_review_status` to record the
verdict. Longer reviews and reviews of multiple files use a separate review
artifact.

`artifacty_categorize` does not create an artifact. It accepts optional
`artifactIds` (comma-separated) and `goal`, and walks the agent through
`artifacty_category_suggest`, showing the suggestions to the person, an
`artifacty_category_apply` dry run, the person's confirmation, and the final
apply with `dryRun: false`. Without `artifactIds`, it organizes uncategorized
artifacts. It also tells the agent how to file an artifact it is about to
create: call `artifacty_category_suggest` with `draft`, ask the person, and pass
the choice to `artifacty_create` as `categoryIds`.

## OpenAPI

An OpenAPI 3.1 document describes every `/api/*` HTTP route and the `/mcp`
JSON-RPC endpoint. The HTTP routes include artifacts, versions, import, audit,
and admin backup:

- `GET /openapi.json`: the machine-readable document. No authentication
  required; served with `cache-control: no-store` so it always reflects the
  running server's route set.
- `GET /docs/api`: a server-rendered HTML reference built from the same
  document (no external UI bundle, no CDN dependency).
- `artifacty_info` (MCP tool) and `artifacty doctor` both report the
  document's URL as `<serverUrl>/openapi.json`.

The document uses the JSON Schemas from the MCP tool `outputSchema`
definitions (see `src/lib/schemas.js`). The HTTP API and MCP tools therefore
use the same artifact summaries, full artifact records, versions, audit events,
and relation entries. They also use the same `{ error, code?, details? }`
error shape. `test/openapi.test.js`
keeps the document's route table in sync with `src/server.js`'s dispatch.

## Compatibility Notes

### Protocol version compatibility matrix

| Client-requested `protocolVersion` | Server behavior |
| --- | --- |
| `2025-11-25` | Echoed back. Invalid tool arguments return a tool error (`isError: true`, `structuredContent.code: "invalid_arguments"`) so the model can correct its call; an unknown tool name is still a JSON-RPC error. |
| `2025-06-18` | Echoed back, with the same behavior. |
| Any other value (older, or newer such as `2026-07-28`, which this server does not implement) | Server falls back to `2025-11-25` in its `initialize` response rather than rejecting the connection, so unfamiliar clients still get a usable session. |

Over HTTP, `/mcp` rejects a request whose `Origin` header is neither the server's own origin nor listed in `ARTIFACTY_MCP_ALLOWED_ORIGINS` (comma-separated) with `403` and `code: "MCP_ORIGIN_FORBIDDEN"`. Agents and CLI clients send no `Origin` and are unaffected; list a browser-based tool such as a local MCP inspector to allow it.

`tools/list` reports an `outputSchema` for every tool that returns
`structuredContent`, generated from the shared schema table described above.

- Local stdio remains the default. Enable the central HTTP endpoint with
  `artifacty serve --mcp-http` and install bridge mode with
  `artifacty install <agent> --mcp-url http://host:8787/mcp --api-token <token>`.
- On central servers, use a personal token from `/account` so created artifacts
  include the token owner's email as `publisherId` and audit logs record the
  same identity as `actor`.
- Remote MCP uses bearer or header token authentication. Personal tokens support
  `read`, `write`, and `admin` scopes. OAuth is not supported.
- Binary media resources return stored base64 text through MCP; browser `/raw`
  decodes first-class `image` and `video` artifacts into bytes.
- Clients may display resources and prompts differently. Tools remain the most
  widely supported integration path across Claude, Codex, Gemini, Copilot, and
  Cursor.
