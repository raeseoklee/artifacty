# Release Checklist

English | [한국어](ko/release-checklist.md)

Use this checklist before publishing or distributing Artifacty.

## Manual CI and publication

Ordinary pushes, releases, and weekly schedules do not start these workflows. A pull request runs only **Pull request checks** (`pull-request.yml`): lint, tests, and the documentation check on Ubuntu with Node 24. It does not replace the release matrix. Run local checks during development. When a release candidate is ready:

1. Run the **Release candidate** workflow (`verify.yml`) manually on `main`. Publish rejects verification from any other branch, because a branch can carry a reduced `verify.yml`. This runs the Linux, macOS, and Windows matrix, CodeQL, and Scorecard. It does not publish to npm.
2. Wait for the entire run to succeed. The final job saves the npm tarball and checksum for 14 days. Record the run ID and commit SHA from its summary.
3. Run **Publish** (`publish.yml`) separately on `main` while it still points to that commit. The publish job uses the `npm-publish` environment, whose deployment policy admits only `main`. Set `verification_run_id` to the successful candidate run ID.
4. Publish checks the workflow identity, repository, result, and exact commit. It downloads the package from that successful attempt and publishes it without rebuilding or running package lifecycle scripts. OIDC Trusted Publishing remains in use.

If the selected commit has changed, run candidate verification again. If the artifact expired or was deleted, verify again before publishing. A GitHub Release alone no longer publishes a package. **Security** can also be run manually without a release; its weekly schedule is disabled, and candidate verification calls it automatically. This check stores Scorecard results in GitHub code scanning only.

To refresh the public badge after verification, run **Publish OpenSSF Scorecard** manually on `main`. Check that the [public report](https://scorecard.dev/viewer/?uri=github.com/raeseoklee/artifacty) identifies the commit you checked. This workflow does not publish an npm package.

The workflow files must first be committed and available on the default branch for manual dispatch. If branch protection currently requires checks on every PR, review that policy to fit this manual verification process. Repository rules are not changed by these workflow files. GitHub Actions usage limits can still prevent a manually requested run; local success does not bypass the publication gate.

## Required Verification

```bash
npm run release:check
```

This command runs syntax checks, the full Node test suite, documentation and package checks, a dependency vulnerability audit, and a local smoke test. The audit blocks high or critical advisories. The smoke test verifies that Artifacty can:

- Start the HTTP server with token authentication.
- Create an artifact.
- Block detected secrets.
- Read audit logs.
- Write a backup.
- Discover MCP tools, resources, and prompts.

Run the local diagnostics pass:

```bash
artifacty doctor
```

- Verify recovery commands against temporary stores only. See [upgrade snapshots and recovery](upgrade-backups.md).
- Confirm mandatory schema snapshots complete before migrations change the store.
- Check the Node.js 22.16.0 minimum. The Release candidate matrix runs it. The optional Babel 8 renderer requires Node `^22.18.0 || >=24.11.0`.
- Check Mermaid 12.4.1 in an ES2024-capable browser. `package.json` pins this exact version, because the published package has no lockfile and a range would install a version CI never tested. Change the pin only as a reviewed update. Preserve its `classic` look, `dagre` layout, and `default` theme.

## Packaging

- Review resolved dependency licenses and preserve [third-party notices](../THIRD_PARTY_NOTICES.md) and their license files.
- Confirm the release commit passes every supported CI platform. Local checks do not replace the CI matrix.

- Confirm that `version` and `files` in `package.json` have the intended values.
- Run `npm pack --dry-run`.
- Inspect the paths in the package output.
- Review the package size with renderer dependencies included. Mermaid is a default dependency.
  React, ReactDOM, and Babel standalone are optional dependencies for the gated React renderer.
- After installation, verify that the shell can find the global commands `artifacty` and `artifacty-mcp`.

## Security

- Keep the default HTTP bind address at `127.0.0.1`.
- Require `ARTIFACTY_API_TOKEN` and `ARTIFACTY_SHARE_MODE=lan` or `team` before binding to `0.0.0.0`.
- Confirm non-loopback startup output includes the LAN/team warning.
- Confirm `artifacty serve` starts a managed background server and returns JSON.
- Use `artifacty serve --foreground` to check attached logs.
- Confirm `artifacty service plist|unit|task --dry-run` renders macOS, Linux, and Windows service definitions.
- Prefer `x-artifacty-token` or `Authorization: Bearer <token>` over query tokens in scripts.
- Review each secret-scan bypass. Use `--allow-secrets` and `ARTIFACTY_ALLOW_SECRETS=true` only for deliberate, temporary exceptions.
- Review [../SECURITY.md](../SECURITY.md) and [threat-model.md](threat-model.md) when changing auth, rendering, MCP, or network-sharing behavior.
- Treat artifact HTML and imported agent payloads as untrusted content.
- Confirm scripted artifact iframes never include `allow-same-origin`.
- Confirm `/assets/*` and `/vendor/npm/*` JavaScript responses return
  `Access-Control-Allow-Origin: null` only for `Origin: null` requests, so
  opaque-origin sandbox iframes can import local ESM without weakening sandbox
  flags or using a wildcard CORS policy.
- Confirm the SVG viewer frame carries `script-src 'none'` and that its output neutralizes `<script>` elements, `on*` attributes, and `javascript:` links.
- Confirm `/raw` preserves the original source, carries the `sandbox` Content Security Policy, and returns HTML as `text/plain`.
- Confirm requests with an unexpected `Host` header fail with `HOST_NOT_ALLOWED`, and browser writes from another local port fail with `NON_LOCAL_ORIGIN`.
- Test each renderer that executes client code in a browser. Confirm the rendered output.
  A successful HTTP response does not prove that Mermaid or React rendered inside the iframe.
- Keep `ARTIFACTY_ENABLE_REACT_RENDERER` disabled by default. Enable it only when the operator accepts arbitrary component execution risk.
- Confirm the parent app CSP excludes `unsafe-eval`.
- Confirm only the React frame response CSP permits `unsafe-eval`.
- Confirm CodeQL, Scorecard, and Dependabot configuration changes are intentional.
- Confirm npm publish still uses OIDC Trusted Publishing rather than a long-lived npm token.
- In the npm trusted publisher settings for this package, require the `npm-publish` environment. Without it, a workflow edited on another branch can still request a publish token.
- Consider branch protection for `main`. Without it, anyone with write access can change the workflows that publication relies on.

## Operations

- Before an upgrade or server move, export a backup. Use `artifacty backup` for artifacts only. Use `artifacty backup --full` to also include users, tokens, audit logs, relations, and webhooks.
- Confirm `artifacty audit --limit 20` shows recent create/update/read/archive events.
- Confirm `artifacty doctor` reports no failures. A stopped server warning is acceptable when intentionally checking an offline store.
- Before installing a background service, run `artifacty service install --dry-run`.
- To review a definition for another operating system, use `--platform macos|linux|windows`.

## Public project website

Run `npm run site:build` and `node --test test/project-site.test.js`. To preview the English and Korean pages, run `python3 -m http.server 8080 --bind 127.0.0.1 --directory .omx/pages` and open `http://127.0.0.1:8080/artifacty/`. Check the examples against the release and review the sample screenshots for sensitive data.

Select **GitHub Actions** as the GitHub Pages source before the first publication. Run **Project website** (`pages.yml`) manually on `main`. This publishes the static project pages separately from npm. Check `/artifacty/llms.txt` and `/artifacty/sitemap.xml` on the published site. The build adds the website links to the repository's `llms.txt` and reads no running server or artifact store.

## MCP Registry

Before verification, match both version fields in `server.json` to the npm package version. Keep `mcpName` equal to the Registry name. Run `mcp-publisher validate --offline` and `node --test test/registry.test.js`. The npm entry starts the local server with `artifacty mcp`.

After npm publication, **Publish** waits for the package and registers it using GitHub OIDC. If only registration fails, check the published versions first. Retry **Publish MCP Registry entry** on the same `main` commit only if that Registry version is absent. Do not republish the npm package.
