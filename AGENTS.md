# AGENTS.md

Instructions for coding agents (Claude Code, Codex, Gemini CLI, Cursor, ...) working in this repo. There are two jobs:
**A. Deploy it for a user** and **B. Change the code**.

## Env vars: always say whether each one is confidential or config

Whenever you mention, set or ask for an env var (to the user, in docs, in scripts), label it:

| Variable | Kind | In Vercel |
| --- | --- | --- |
| `SPLITWISE_API_KEY` | 🔒 confidential | Sensitive |
| `MCP_ACCESS_KEY` | 🔒 confidential | Sensitive |
| `SPLITWISE_ALLOW_WRITES` | ⚙️ config | plain (not sensitive) |

- Confidential values are never echoed, logged, committed, or put in argv or URLs you print. The connector URL is the one exception, and you must label it as secret.
- New env vars get a label in the README table, `.env.example` and this table.

## A. Deploy this server for a user

Goal: a production Vercel deployment, its connector URL verified, and the connector added to the user's AI client.

### 1. Gather inputs (ask the user)

- **Splitwise Pro first.** Before anything else, ask whether the user has a paid **Splitwise Pro** subscription. Registering an app (the only way to get an API key) requires Pro. If they don't have it, stop and tell them; nothing else here works without the key.
- **Splitwise API key** (`SPLITWISE_API_KEY`, 🔒 confidential). The user gets it at https://secure.splitwise.com/apps → register an app (any name and URL) → copy the **API key**.
  - Ask them to paste it into a terminal prompt or an env var. Don't ask them to paste it into chat if your client offers a safer route.
  - Never write it to a file inside the repo, and never echo it back.
- **Read-only or read + write?** Default to read-only. Only enable writes if the user explicitly says so. Write tools can add, edit and delete expenses in their real Splitwise account.
- **Vercel access.** Either they're logged in (`npx vercel whoami` succeeds) or they give you a token from https://vercel.com/account/tokens, passed as `VERCEL_TOKEN`.
  - If they belong to several Vercel teams, ask which one and pass `--scope <team-slug>`.

### 2. Deploy

From the repo root:

```sh
npm install
SPLITWISE_API_KEY='<key>' npm run setup -- --json            # read-only
SPLITWISE_API_KEY='<key>' npm run setup -- --writes --json   # only if the user asked for writes
```

Optional flags: `--project <name>`, `--scope <team>`, `--token <token>`. To re-deploy with an existing access key, set `MCP_ACCESS_KEY` (🔒 confidential, 32+ letters and numbers). The script stores both confidential variables as Sensitive and `SPLITWISE_ALLOW_WRITES` (⚙️ config) as plain.

On success, stdout is one JSON object:

```json
{ "connector_url": "https://<project>.vercel.app/api/mcp?key=<64 hex chars>", "base_url": "...", "writes_enabled": false, "tools": ["whoami", "..."] }
```

Progress and errors go to stderr. A non-zero exit means it failed; the last stderr line starting with `✗` says why.

| Error | Fix |
| --- | --- |
| `Splitwise rejected the API key` | The key was copied wrong, or the account's Splitwise Pro subscription lapsed. Ask the user to check both. |
| `Not logged in to Vercel` | Run `npx vercel login` (interactive, needs the user) or get a token. |
| `answered HTTP 401` plus a Deployment Protection hint | The user must turn off Vercel Authentication for Production: Project → Settings → Deployment Protection. Then re-run. |
| `answered HTTP 500 ... MCP_ACCESS_KEY` | The env var didn't apply. Re-run the setup. |

### 2b. If you have the Vercel MCP server instead of a shell

Vercel's official MCP server (`https://mcp.vercel.com`, OAuth) works where there's no terminal, e.g. Claude or ChatGPT on a phone. Use it for what it's good at:

- **Create the project:** have the user click the README's Deploy with Vercel button, which forks the repo and prompts for the env vars. Don't recreate that flow by hand.
- **Config only:** you may set or change `SPLITWISE_ALLOW_WRITES` (⚙️ config) with its env-var tools as a plain (non-sensitive) variable, then trigger a production redeploy.
- **Never handle confidential values through MCP.** `SPLITWISE_API_KEY` and `MCP_ACCESS_KEY` (🔒 confidential) would pass through the conversation. The user enters them in the Deploy form or the Vercel dashboard (Sensitive on).
- **Verify and debug:** list deployments to confirm the latest production one is Ready, list env var names (not values) to confirm all three exist, and read runtime logs or errors if the endpoint misbehaves.
- **Permissions:** a Vercel MCP connection can be refused (403) on a team project's env vars or firewall. Then tell the user what to click in the dashboard instead of retrying.

### 3. Verify

Do this yourself, then tell the user the result. The script already checked `tools/list`; confirm the write tools match what the user asked for:

- Read-only: `tools` has exactly `whoami, get_balances, list_groups, list_expenses, find_person, get_expense`.
- Writes enabled: those six plus `create_expense, create_payment, update_expense, delete_expense, create_group, add_to_group, remove_from_group, delete_group, restore_group, add_friend, add_friends, remove_friend`.

If you have MCP access afterwards, call `whoami`. It returns the Splitwise account name and `writes_enabled`.

**Never create, update or delete a real expense to "test" the deployment**, unless the user explicitly asks you to.

### 4. Connect the client

- **Claude Code:** `claude mcp add --transport http splitwise "<connector_url>"` (quote it; it contains `?`). Add `--scope user` to make it available in every project.
- **Gemini CLI:** `gemini mcp add --transport http -s user splitwise "<connector_url>"`
- **Claude (claude.ai, desktop, mobile):** the user does this: Settings → Connectors → Add custom connector → paste the URL.
- **ChatGPT:** the user does this: https://chatgpt.com/plugins → **+** → **Add custom MCP server** → Server URL = connector URL, Authentication = **No authentication**.
- **If writes are enabled,** tell the user to set the write tools to "Ask before use" in their client.

### 5. Hand-off message

Give the user:
- the connector URL, labelled as secret;
- read-only vs write;
- the Vercel project URL;
- the next step they must do by hand, if any.

Don't paste the Splitwise API key back.

## B. Change the code

- `api/mcp.ts` is the Vercel Function: endpoint auth (`MCP_ACCESS_KEY` of 32+ chars, `?key=` or bearer) and tool registration. Write tools are registered only when `writesEnabled()`.
- `lib/splitwise.ts` holds the Splitwise HTTP client (`sw` for GET, `swPost` for form POST) and pure helpers (money in cents, share validation, `users__N__` flattening, `normalizeExpense`). Keep it outside `api/`: every file in `api/` becomes a function.
- `scripts/setup.mjs` is the deploy script: plain Node ESM with no dependencies. Its helpers are exported for tests.
- `docs/` is the Mintlify docs site. When a tool, parameter, env var or setup step changes, update its page there as well as the README. New pages go in the `navigation` in `docs/docs.json`. Check with `npx mint validate` and `npx mint broken-links --check-anchors` from `docs/`.
- `test/` uses Vitest. Mock `fetch` with `vi.stubGlobal`. Tests must never reach Splitwise or Vercel; the mocks throw on unexpected URLs.

Rules:
- Keep PRs modular: one feature or change per PR. A docs tweak, a new tool and a dependency bump are three PRs, not one.
- Never use the Splitwise logo or brand art. The name in plain text is fine; keep the "not affiliated" note in the README.
- Run `npm test` and `npm run typecheck` before you commit. Both must pass.
- New write tools: set `annotations` (`readOnlyHint: false`, plus `destructiveHint` / `idempotentHint` as appropriate). Register them after the `writesEnabled()` check. Validate inputs before any HTTP call. Return `normalizeExpense` output for expenses. Throw errors (the `fail()` wrapper turns them into MCP tool errors).
- Splitwise writes can fail with HTTP 200 and a non-empty `errors` object. Always go through `swPost`, which handles that.
- Don't add a `build` script to `package.json`. Vercel's "Other" preset would then expect a `public/` folder and fail.
- Never commit secrets. `.env*` is gitignored except `.env.example`, which must only hold placeholders.

## C. Release a version

1. In one PR, bump `version` in `package.json` and `api/mcp.ts` (a test checks they match), run `npm install --package-lock-only`, and add a `## [x.y.z] - YYYY-MM-DD` section at the top of `CHANGELOG.md` (plus its link at the bottom). Use semver: a new tool or option is a minor bump, a fix is a patch.
2. After it merges, publish the release. With the GitHub CLI logged in as the repo owner, do it yourself: `gh workflow run release.yml --repo FrancesCoronel/splitwise-mcp --ref main`, then `gh run watch` to follow it. It releases the version in `package.json` and refuses if that version is already released. Without a terminal, the owner can tap GitHub → **Actions** → **Release** → **Run workflow** on `main`, which also works in the GitHub mobile app.
3. `.github/workflows/release.yml` runs the checks, confirms the tag matches `package.json`, and sets the release notes to that version's CHANGELOG section.

## D. One-time repo setup

An agent with a normal `gh` login (a terminal on the owner's computer, Claude Code or Codex running locally, or a CI job with an admin token) can do all of this:

```sh
R=FrancesCoronel/splitwise-mcp
gh repo edit $R \
  --description "Remote MCP server for Splitwise: check balances, log expenses and settle up from Claude, ChatGPT or Gemini. One-click deploy to Vercel." \
  --add-topic mcp,mcp-server,model-context-protocol,splitwise,claude,chatgpt,gemini,vercel,typescript,personal-finance,expense-tracker
gh api -X PUT repos/$R/private-vulnerability-reporting
gh api -X PUT repos/$R/vulnerability-alerts
gh api -X PUT repos/$R/automated-security-fixes
gh repo edit $R --enable-secret-scanning --enable-secret-scanning-push-protection
```

Only the social preview image has no API. Upload `docs/assets/social-preview.png` under Settings → General → Social preview.

**Sandboxed sessions are the exception.** Some hosted agent sessions reach GitHub through a proxy that allows code and pull requests but blocks releases, tags, workflow runs and repo settings. You'll see HTTP 403 "not permitted through this proxy" or a dropped connection. That limit comes from the session, not the repo or `gh`. Don't work around it. Give the owner the exact command or tap path above instead.

