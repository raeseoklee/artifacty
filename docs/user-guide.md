# Browser user guide

English | [한국어](ko/user-guide.md)

This guide covers everyday work in the Artifacty browser interface. Install and start the server using the [README](../README.md), then open the address printed by the server.

The screenshots use English UI labels and example data on a local, single-user server. A shared server can require sign-in and show different controls according to your permissions. Additional feature screenshots use a fictional administrator account on a separate private test server. Both guides use the same English screenshots. Settings screenshots do not prove that external email delivery or a server update was performed. Changing the interface language does not translate artifact content.

Jump to a task: [Find an artifact](#find-an-artifact) · [Create or edit an artifact](#create-or-edit-an-artifact) · [Preview content](#preview-content) · [Read versions and compare changes](#read-versions-and-compare-changes) · [Share and review](#share-and-review) · [Administration and preferences](#administration-and-preferences) · [Check your work](#check-your-work)

## Find an artifact

![English artifact dashboard with search and compact filters](assets/screenshots/dashboard.png)

1. Open **Artifacts** in the sidebar.
2. Enter a term in **Search artifacts** and select **Search**.
3. Open **Advanced filters** to narrow results by tag, source, type, publisher, date, or review status. With JavaScript enabled, these filters apply when you change them. Use **Clear** to reset the filters.
4. Select an artifact title to open it.

![English artifact list scrolled down, with the floating bar for search, category, Import, and New docked at the top](assets/screenshots/floating-list-bar.png)

On a screen wider than 720 px, scrolling past the search row docks a bar at the top of the list with the search field, the category filter, **Import**, and **New**. It uses the same filters as the page, so advanced filters and the page size stay applied. Phones keep the page header instead.

![English advanced filters](assets/screenshots/filters.png)

At the bottom of the list, use **Previous** and **Next** to change pages. **Per page** offers 10, 25, 50, or 100 items and applies immediately with JavaScript enabled. Check the result count to confirm that the filter or page change took effect.

![English saved view settings](assets/screenshots/saved-views.png)

Use **Saved views** to name and save a set of filters for reuse. Saving a view is an explicit action; changing filters does not overwrite an existing view. A filter changes the displayed results, not the underlying artifacts.

The bundled local ONNX model adds semantic matching to the default hybrid search. For setup, model selection, indexing existing artifacts, and a search example screenshot, see [local models and semantic search](embeddings.md).

## Organize artifacts and inspect authors

Artifacty 0.17.0 adds collection pages, personal and team categories, and per-version author records. Follow [organizing artifacts and author history](organizing-artifacts.md) for the browser steps, screenshots, permission rules, and MCP examples.

## Explain existing content

Artifacty 0.17.0 also adds **Explain interactively** on the artifact viewer. Create a separate private explanation with guided steps, comparisons, connected elements, or authored scenarios. The source remains unchanged. See [interactive explanations](interactive-explainers.md) for screenshots, evidence labels, and sharing precautions.

## Create or edit an artifact

![English artifact creation form](assets/screenshots/create.png)

1. Select **New** on the artifact list.
2. Enter a title and choose the content format. Add source, type, and tags as needed.
3. Choose the visibility and enter the content. The visibility list starts with the default that an administrator set for new artifacts (**Team** unless configured). See [Defaults for new artifacts](#defaults-for-new-artifacts).
   When an administrator set up automatic team sharing, the form also shows a checked **Share with the default teams** box that names the teams and their permissions, for example "Share with the default teams: Research Lab (Read)". Clear it to create the artifact without these team shares. The import and collection forms show the same box. The box does not appear when no automatic sharing is configured.
4. Select **Create**. Confirm that the viewer opens with the expected title and content.

![English artifact editor](assets/screenshots/edit.png)

To change an existing artifact, open the version you want and select **Edit**. The editor loads that selected version. Saving creates a new version and preserves the original. Select **Save Version** when the content is ready. Editing is not auto-saved. Confirm that a new version number appears in the viewer. If another person saved a version while you were editing, inspect the conflict and its diff before submitting again.

Visibility and server access mode are separate controls. Public visibility does not bypass a private server's sign-in and sharing rules. Owners and administrators can change visibility from the artifact viewer. See the [README access reference](../README.md) for the complete permission rules.

If you open an artifact link without signing in and the artifact needs an account, Artifacty shows the sign-in page with **Sign in to continue**. After you sign in, the same page opens if your account can view it. If your account cannot view it, the viewer shows **Artifact unavailable** instead. A missing artifact and one you cannot view look the same, so the page does not reveal whether a private artifact exists. API, raw, and export requests still return JSON errors.

After you sign in, the **Artifact unavailable** page also shows **Request access**. Select it to ask the artifact owner for access. The server shows the same confirmation, "If this artifact exists and its owner can receive requests, they were notified.", whether the artifact exists, is private, is archived, or does not exist, so the response does not reveal which case applies. Artifacty notifies the owner only when the artifact exists, has an active owner, and your account cannot already view it. Repeat requests do not create more notifications while the owner's inbox item for you is unread. Requests use the `write` rate limit. Signed-out visitors see the sign-in page first and do not see the form.

![English Artifact unavailable page with the Request access button, signed in as a user without access](assets/screenshots/access-request.png)

The screenshot shows the page for a signed-in user whose account cannot view the artifact.

![English confirmation shown after selecting Request access](assets/screenshots/access-request-sent.png)

The owner receives an **Access requested** item in **Inbox** with your name, your email address, and an **Open sharing settings** link. Artifacty does not grant access automatically. To grant access, the owner selects **Open sharing settings**, adds the user, and saves. If the owner selects **Mark as read**, the request is closed and you can ask again later.

![English Inbox item showing an access request with an Open sharing settings link](assets/screenshots/access-request-inbox.png)

The screenshot shows the owner's Inbox after a request.

## Preview content

Use **Zoom out**, **Zoom in**, **Fit**, and **100%** in a Mermaid preview, including C4 diagrams, to read large diagrams. You can also zoom with Ctrl + scroll (Cmd + scroll on macOS) or a trackpad pinch; the point under the pointer stays in place. Drag a diagram that is larger than its box to move it, or hold Space and drag. Scroll inside the preview to reach content beyond its visible area.

![Mermaid zoom controls](assets/screenshots/mermaid-zoom.png)

![English artifact viewer displaying a Mermaid diagram](assets/screenshots/diagram.png)

Markdown follows GitHub-flavored Markdown: headings from `#` to `######`, bold, italic, strikethrough, links, images, numbered and nested lists, block quotes, horizontal rules, tables, task lists, and fenced code, including Mermaid. Each heading gets an anchor from its text, so a link to `#scope` jumps to a heading named Scope. Raw HTML inside Markdown is shown as text, and only web, mail, in-page, and relative links are followed.

The viewer selects a preview based on the stored format. Markdown can contain fenced Mermaid diagrams. Other formats include HTML, SVG, code, JSON, CSV, SARIF, notebooks, and media. Preview capabilities depend on the format and server settings; select **Raw** in the **More** (⋯) menu to inspect the stored source.

HTML runs inside a sandboxed frame. In-document links such as a table of contents (`#section`) scroll the viewer page to that section and add the section to the page address, so you can share or reload a link to it. Public share links have stricter previews: HTML scripts and external resources are disabled, while React, notebook, SVG, and Mermaid artifacts show source instead of active content. Do not assume that a public share link will behave exactly like the signed-in viewer.

## Read versions and compare changes

![English version comparison showing changes between two artifact versions](assets/screenshots/version-diff.png)

1. Open an artifact and select a version such as **v1** or **v2** in the version strip.
2. Confirm the displayed version number before reading or copying content.
3. Open the **More** (⋯) menu, select **Diff**, choose **From** and **To**, then select **Compare**.
4. Inspect the changes. Where supported, switch between structured and line views.

![English artifact page scrolled down, with the floating bar for title, version, More, Sharing, and Edit docked at the top](assets/screenshots/floating-artifact-bar.png)

While you read a long artifact on a screen wider than 720 px, a bar docks at the top once the title and the version strip scroll away. It keeps the title, the format and version, the version strip, **More** (⋯), **Sharing**, and **Edit** within reach. Select the title in the bar to return to the top.

![English administrator version maintenance](assets/screenshots/versions.png)

Opening an older version does not restore it or remove newer versions. **Versions** is a separate administrator control for version maintenance; it is not required to read earlier versions. For recovery and backups, see [upgrade snapshots and recovery](upgrade-backups.md).

## Share and review

![English user and team sharing and share links](assets/screenshots/sharing.png)

On a shared server, an artifact owner or administrator can open **Sharing**. Select users or teams, set their read, comment, or edit permission, and save the sharing settings. Each row starts with the administrator's default share permission (**Read** unless configured); an existing share shows its saved permission. When an administrator has set up automatic team sharing, the page lists those teams, for example "New artifacts are shared automatically with: Research Lab (Edit)." Verify access with the intended recipient's account; your own administrator account does not prove that recipient access works.

Owners and administrators can also manage shares with an API token or through MCP:

- `GET /api/artifacts/{id}/sharing` returns `{ userIds, teamIds, userPermissions, teamPermissions }`. It needs the `read` scope.
- `PUT /api/artifacts/{id}/sharing` replaces the whole share set, as the browser form does. `userIds` and `teamIds` are required; users and teams left out lose their share. A user or team without an entry in `userPermissions` or `teamPermissions` gets the default share permission.
- `PATCH /api/artifacts/{id}/sharing` adds or removes some shares and keeps the rest, in one transaction. Send `{ "add": { "users": [{ "id", "permission"? }], "teams": [...] }, "remove": { "userIds": [...], "teamIds": [...] } }`. An `add` entry sets that user or team to the permission you give, even when this lowers an existing grant. Without a permission, an existing share keeps its permission and a new share gets the default share permission. A user or team cannot be both added and removed.
- `PUT` and `PATCH` need the `write` scope and use the write rate limit. Other users cannot read or change the shares: they get 403, or 404 when they cannot read the artifact either. Newly added users and members of newly added teams receive a **Shared with me** notification, as with the form.
- MCP clients use `artifacty_get_sharing` and `artifacty_set_sharing`. `artifacty_set_sharing` merges like `PATCH`; pass `replace` instead of `add` and `remove` to set the complete share set.
- To make an artifact private in one step, send `PATCH /api/artifacts/{id}/sharing` with only `{ "makePrivate": true }`, or call `artifacty_set_sharing` with `makePrivate: true`. The response also contains `visibility`, `previousVisibility`, and `removed`.

Shares decide access in private mode. In public mode, visibility decides access.

#### Make private

The **Make private** section of the **Sharing** page removes every person and team share and sets the visibility to **Private** in one step. Use it, for example, when automatic team sharing shared a document that must stay private. Only the artifact owner or an administrator can use it.

1. Open the artifact and select **Sharing**.
2. In **Make private**, check the current shares and visibility that the section lists.
3. Select **I understand that every person and team share will be removed.** The button does not work without this confirmation.
4. Select **Make private**. The page reloads and shows "This artifact is already private and has no person or team shares."

Share links are not changed. When the artifact has active share links, the section says how many stay valid; revoke them under **Share links** if they must stop working. Artifacty records the change as one `artifact-make-private` audit entry with the previous visibility and the removed shares. Removed people and teams get no notification.

### Change visibility

![Artifact viewer showing a saved visibility selection](assets/screenshots/visibility-autosave.png)

An administrator changed the fictional artifact to **Public** and received **Visibility saved** without a separate submit button. Server access mode still applies.

In the artifact viewer, an owner or administrator can change **Visibility**. With JavaScript enabled, selecting a value saves it without leaving the page; the separate **Change visibility** button is hidden. Wait for **Visibility saved** before treating the change as complete. If the result cannot be confirmed, the dropdown returns to its previous selection and displays an error. This does not prove that the server rejected the change: the server may have saved it before the response was lost. Reload to check the saved value before trying again. Unsaved comment text remains in the form during this operation. Without JavaScript, choose the value and submit **Change visibility**.

Visibility remains subject to the server’s access mode and sharing policy. Selecting **Public** does not bypass a private server’s login or permission requirements. Verify access with the intended recipient’s account.

A share link provides read-only access to the selected version or the latest version. Choose an expiry and create the link. Copy it immediately: the complete token is shown only when the link is created. Revoke a link when it is no longer needed. Private servers disable share links by default unless an administrator allows them.

IP restrictions still apply unless an administrator enables the specific shared-link exception. That exception permits valid share links and their raw content; it does not open the dashboard, API, or MCP to the blocked IP range. See [network sharing](network-sharing.md).

![English comments and review status](assets/screenshots/comments-review-source.png)

The following comment controls are available in Artifacty 0.19.0 and later. The screenshot uses a fictional artifact with administrator access.

Comments support discussion about an artifact version. Enter a message and select **Add comment** below the form. A line number is optional for `text`, `code`, and `markdown` artifacts. Open **Source line numbers** to inspect the exact stored source for the version you are viewing, then select its line-number button to fill the optional line field. The rendered document’s visual lines can wrap or omit source syntax, so they do not define these line numbers. Other formats do not show this source panel or line field, including images, video, notebooks, SARIF, CSV, collections, and interactive explainers. Existing API row and path anchors are unchanged.

The source panel shows at most the first 5,000 lines, and its line field accepts numbers from 1 to 5,000. For longer source, read the truncation notice and follow the **Raw** version link to inspect the complete stored content. The limit affects this panel, not the artifact or its raw content.

A comment’s line link opens its recorded artifact version and identifies the source row when that row is within the displayed range. If you are reading an older version, the link stays with that version; it does not attach the comment to the latest content.

**Review status** records the workflow state: **No review**, **Pending review**, **Changes requested**, or **Approved**. With JavaScript enabled, the artifact owner or administrator changes the dropdown and waits for the save result; there is no separate **Change status** button. If the result cannot be confirmed, read the error and reload to check the saved status before trying again. A lost response can occur after the server has saved the change. Without JavaScript, select the status and submit **Change status**. Review status helps people find work that needs attention; it does not grant access or make content public. Confirm the saved status in the viewer or dashboard filter. Comment and review controls preserve the existing access permissions.

## Administration and preferences

The sidebar groups server controls under **Administration** for administrators. Use these pages for the corresponding task:

| Task | Where to start |
| --- | --- |
| Manage public/private mode, IP restrictions, and shared-link policy | Access settings; [network sharing](network-sharing.md) and the [README](../README.md) |
| Manage users, roles, and password resets | Users; [SMTP and password reset](smtp.md) |
| Check or update the server, inspect backups, or recover data | Update and Backup; [upgrade snapshots and recovery](upgrade-backups.md) |
| Set the store-wide browser display time zone | **Display settings** (`/admin/display`) |
| Choose enabled UI languages and the default language | [Language packs](language-packs.md) |
| Explore HTTP endpoints and examples | **API docs** in the sidebar |
| Connect a local agent through MCP | [Agent integrations](integrations.md) |

![English appearance controls and sidebar](assets/screenshots/appearance.png)

The theme control offers light, dark, and system modes. The interface remembers your choice in that browser. The sidebar can also collapse to leave more room for content.

### Display time zone

![Administrator display settings with Asia/Seoul saved](assets/screenshots/display-settings.png)

An administrator saved `Asia/Seoul` on the isolated example server. The result applies to new pages for everyone using that store.

Administrators open **Administration → Display settings** (`/admin/display`) and choose an IANA **Display time zone**, such as `Asia/Seoul` or `America/New_York`. The default is `UTC`.

With JavaScript enabled, the choice saves automatically. Wait for **Saved. New pages use this time zone.** If the result cannot be confirmed, the dropdown returns to its previous choice. Reload to check the saved value; a lost response does not mean that the server rolled back the change. Without JavaScript, select **Save display settings**. This is a store-wide administrator setting, not an individual browser preference. It applies to browser timestamps and day-based grouping when anyone opens a new page; already open pages do not update in place.

Stored timestamps, API and CLI output, and retention calculations remain in UTC. Changing the display time zone does not rewrite stored dates or alter retention deadlines. Open a new artifact or list page to verify the displayed time and day grouping.

### Import content

![Import content — English UI](assets/screenshots/import.png)

Open **Import** in the sidebar. Choose an agent format or automatic detection, paste the content, and submit the import. Check the resulting artifact title, format, and content. Import creates an artifact in the store; it is not only a preview. When automatic team sharing is configured, clear **Share with the default teams** before you submit if the imported artifact must not be shared with those teams.

### Access mode and IP restrictions

![Access mode and IP restrictions — English UI](assets/screenshots/access.png)

Open **Access**, select public or private mode, and use **Preview mode change** to inspect anonymous access. The preview does not save settings or simulate a particular user or team. Enter one address or CIDR per line for IP restrictions, including your current connection IP. After **Save network access**, confirm before the displayed deadline or the previous policy returns. Check both the saved policy and the intended recipient’s access.

### Defaults for new artifacts

![Defaults for new artifacts on the Access page, in private mode, with two teams shared automatically and the MCP confirmation setting — English UI](assets/screenshots/artifact-defaults.png)

The screenshot shows an administrator in private mode after saving: new artifacts are **Private**, they are shared automatically with Research Lab (**Edit**) and Design (**Comment**), the sharing page preselects **Comment**, and **Confirmation before MCP sharing** is set to **Ask first (recommended)**.

Only administrators can change these defaults. They apply only when the creator or sharer does not choose a value, in the browser, the HTTP API, the CLI, and MCP. Owners and administrators can still change each artifact afterwards. Saving does not change existing artifacts or shares.

1. Open **Access** and find **Defaults for new artifacts**.
2. Choose **Default visibility**. New artifacts get it when the creator does not choose a visibility, and the browser's new-artifact, import, and collection forms start with it. The explanation under the list depends on the current access mode. In private mode, a wider visibility does not widen access: only the owner, administrators, and shared people or teams can open the artifact. A new version of an existing artifact never changes its visibility.
3. Under **Automatic team sharing**, choose up to 10 teams and a permission for each. Artifacty adds these team shares in the same transaction that creates the artifact, unless the creator turns them off for that artifact: the **Share with the default teams** box in the browser, `autoShare: false` in the HTTP API and MCP, or `--no-auto-share` in the CLI. If a team no longer exists, Artifacty skips it. These shares do not send notifications, and the artifact's `create` audit entry lists them under `autoShares`. Sample manuals and interactive explanations are not shared automatically. Select **Add team** for another row and **Remove** to drop one. Without JavaScript, choose **No team** to drop a row; the form shows up to two empty rows after the saved ones. When there are no teams yet, the section links to **Teams**.
4. Choose **Default share permission**. The sharing page preselects it for each person and team, and API or MCP callers that omit a permission get it.
5. Under **Confirmation before MCP sharing**, choose what happens when an AI agent creates an artifact through MCP without saying whether to share it with the automatic teams, and its client cannot ask the person:
   - **Ask first (recommended)**, the default: Artifacty does not create the artifact. The agent must ask the person whether to share it with the listed teams, then create it again with that answer.
   - **Share and tell**: Artifacty creates the artifact with the automatic team shares and tells the agent to let the person know and offer to remove them.

   If the agent's client can show a question to the person (MCP elicitation), Artifacty always asks the person there first, whatever this setting says. See [Automatic team sharing and confirmation](mcp-public-api.md#automatic-team-sharing-and-confirmation).
6. Select **Save defaults**. The page reloads and shows **Defaults saved.** Check the result by creating a test artifact and opening its **Sharing** page.

Automatic team shares control access only in private mode. In public mode, visibility decides access. If the stored defaults cannot be read, Artifacty uses the built-in values (Team visibility, no automatic sharing, Read permission, and **Ask first** for MCP), shows a warning on this page, and keeps creating artifacts. Save the form to replace the stored value. Each change writes an `artifact-defaults-change` audit entry. Full backups include these defaults.

MCP's `artifacty_info` reports the effective values as `artifactDefaults`, with team IDs only.

### Teams and members

![Team card with staged member changes — English UI](assets/screenshots/team-members.png)

The example team has one staged addition (green, **Adding**), one staged removal (red and struck through, **Removing**), and three people selected under **Add members**. The membership does not change until the administrator selects **Save changes**.

Only administrators can manage teams. Open **Access**, enter a **Team name**, and select **Create team**. Each team appears as a card with its name and member count. When there are one or two teams, the cards start open; when there are more, they start collapsed. The browser remembers which cards you opened.

To change the members of a team:

1. Open the team card. **Members** lists the current members in name order and marks your own account with **(you)**. When the team has more than 10 members, use **Filter members** to narrow the list.
2. To add a person, type a name or email address in **Search by name or email** under **Add members**. Korean initial consonants also match; for example, `ㄱㅁㅅ` finds 김민수. Press Enter to add the first match, or select **Add** on a row. In the list, the arrow keys move between people and Enter adds the focused person.
3. To remove a member, select the remove button (×) on the member’s row. To keep the member, select **Undo**.
4. To change several people at once, select their checkboxes. **Select all shown** selects every row that the current search or filter shows. Space toggles the focused row, and Shift-click selects a range. Then select **Add selected (N)** or **Remove selected (N)**. These buttons stay disabled until at least one shown person is selected. **Select all shown** can also select your own account, so check the summary before you save.
5. Check the summary bar, for example **+2 added · 1 removed**. Added names appear in green and removed names in red. Select a name in the summary to undo that change, or select **Discard** to undo all changes in the card.
6. Select **Save changes**. The page reloads, confirms the save, and shows the updated member count.

The browser keeps changes only until you save. If you leave the page with unsaved changes, the browser asks you to confirm. **Save changes** submits the complete member list of that team only; unsaved changes in other team cards are not saved. Inactive accounts do not appear in the lists. If a team still contains an inactive account, the card shows a note, and saving the members removes that account from the team. Without JavaScript, the card shows a checkbox for each active user and a **Save members** button instead.

### Users and roles

![Users and roles — English UI](assets/screenshots/users.png)

Open **Users** to create a user or change an existing role. Select **Save** in the role row and check the updated list. At least one active administrator must remain. **Reset password** creates a temporary password and ends existing sessions. Copy the password when it appears and deliver it securely; the user must change it after signing in.

### Backup and recovery

![Backup and recovery — English UI](assets/screenshots/backup.png)

Open **Backup**, inspect integrity and the export scope, then select **Download backup JSON**. Confirm that the file downloaded. Restore replaces existing data; read the scope-specific warnings and confirmation controls before continuing. Verify recovery in an isolated store rather than testing on production. See [upgrade snapshots and recovery](upgrade-backups.md).

### Server updates

![Server updates — English UI](assets/screenshots/update.png)

Open **Server update**, inspect the installed version, and select **Check for updates**. A current installation shows the up-to-date message. Browser updates require a supported Linux systemd user service. When an update is available, confirm the backup and server restart before starting it. After completion, refresh and check the installed version and server response.

Right after a release, npm can list the new version a few minutes before its package can be downloaded. The check detects this and asks you to check again later instead of starting an update that would fail.

If an update fails, the page shows the step that failed, the error code, the npm error code when npm reported one (for example `E404` or `EACCES`), the backup ID, and what to do next. The full output, with credentials masked, is in the server journal. The page shows the exact `journalctl --user -u artifacty-update-<id>.service --no-pager` command for that run. The screenshot does not represent an update actually applied for this manual.

After an update, agents see new MCP tools only in a new session. Restart Claude Code, Codex, or Gemini CLI. Computers that connect to this server over HTTP or in bridge mode do not need their own update. See [After a server update](integrations.md#after-a-server-update).

### Retention

![Retention — English UI](assets/screenshots/retention.png)

Open **Retention**, set periods and exemption tags, and select **Save policy**. First select **Dry run (report only, no changes)** and **Run sweep** to inspect candidates. Permanent purge requires both the UI permission and `ARTIFACTY_RETENTION_ALLOW_PURGE=true` on the server. After an actual sweep, check the archived and purged counts in the report.

### UI languages

![UI languages — English UI](assets/screenshots/languages.png)

Open **Languages**, select enabled languages and the default, then select **Save language settings**. Newly imported packs start disabled; review a pack before enabling it. Check the sidebar language choices and default language. See [language packs](language-packs.md) for the format and fallback rules.

### Password reset email

![Password reset email — English UI](assets/screenshots/email.png)

Open **Email / SMTP**, select **Enable password reset emails**, enter the host, port, TLS mode, and sender, then select **Save email settings**. Saving does not send email. If you change the host, port, TLS mode, or username, enter the SMTP password again; a blank password keeps the saved one only when these settings do not change. The SMTP password is encrypted at rest, and the connection requires TLS with certificate verification. Verify actual reset email delivery separately: SMTP acceptance does not prove inbox delivery. See [SMTP guidance](smtp.md).

### Account and API tokens

![Account and API tokens — English UI](assets/screenshots/account.png)

Open **Account & API tokens**, enter a token name, and select the required scopes before creating it. The full token appears only at creation. Store it securely and check its name and scopes in the list. Revoke tokens you no longer need. A revoked token shows **Revoked** and the date and time of revocation in the **Status** column. Never include a token in a screenshot or public document.

![API tokens list with a revoked token — English UI](assets/screenshots/account-token-revoked.png)

The same page has a **Preferences** section. It sets whether dragging artifacts from one category to another moves or copies them. See [Choose the drag default](organizing-artifacts.md#choose-the-drag-default).

To change your own password, open **Password** (`/account/password`), enter the current and new passwords, and select **Change password**. The change signs out your other browser sessions; the browser you used stays signed in. Your personal API tokens remain valid. If you suspect that a token was exposed, revoke it on this page as well.

### Notifications

![Notifications — English UI](assets/screenshots/inbox.png)

Open **Inbox** for sharing, comment, new-version, review-request, and access-request notifications. Follow an artifact title to inspect the content, then select **Mark as read**. Use **Mark all as read** to handle the list together. Check that the unread count decreases.

### Webhooks

![Webhooks — English UI](assets/screenshots/webhooks.png)

Open **Webhooks**, specify the receiving URL and event types, and select **Create webhook**. Configure the generated signing secret securely in the receiving system. Check the active state and delivery results in the list, then verify signature checking and event receipt at the receiver. A settings screenshot alone does not prove external delivery.

### API documentation

![API documentation — English UI](assets/screenshots/api-docs.png)

Open **API docs** in the sidebar to inspect endpoints, authentication requirements, and request examples. Confirm the server and permissions before running examples against a test store. Compare the response status and content with the documentation. API docs follow the dashboard theme.

## Check your work

After a change, verify its result on the relevant page. Check the version number after an edit, the selected filters after a search, and recipient access after sharing. For access-policy changes, follow the confirmation and rollback instructions in the administrator UI. Keep destructive maintenance and recovery separate from routine browsing.

Documentation contributors must follow the [writing style and verification rules](writing-style.md). Screenshots illustrate the interface; they do not replace permission checks or execution evidence.
