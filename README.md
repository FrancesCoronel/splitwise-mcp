<p align="center">
  <img src="docs/assets/hero.png" alt="Splitwise MCP: your Splitwise inside Claude, ChatGPT and Gemini. A chat asks to split a $90 dinner at Nopa three ways, and the expense is logged with Ana and Ben each owing $30." width="100%">
</p>

<p align="center">
  <a href="https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FFrancesCoronel%2Fsplitwise-mcp&env=SPLITWISE_API_KEY,MCP_ACCESS_KEY,SPLITWISE_ALLOW_WRITES&envDescription=SPLITWISE_API_KEY%20(confidential)%3A%20from%20secure.splitwise.com%2Fapps%2C%20which%20needs%20a%20Splitwise%20Pro%20subscription.%20MCP_ACCESS_KEY%20(confidential)%3A%2032%2B%20random%20letters%2Fnumbers%20(openssl%20rand%20-hex%2032).%20SPLITWISE_ALLOW_WRITES%20(config)%3A%20true%20to%20allow%20adding%2Fediting%2Fdeleting%2C%20false%20for%20read-only.&envLink=https%3A%2F%2Fgithub.com%2FFrancesCoronel%2Fsplitwise-mcp%23environment-variables&project-name=splitwise-mcp&repository-name=splitwise-mcp"><img src="https://vercel.com/button" alt="Deploy with Vercel" height="32"></a>
</p>

<p align="center">
  <a href="https://github.com/FrancesCoronel/splitwise-mcp/actions/workflows/pr.yml"><img src="https://github.com/FrancesCoronel/splitwise-mcp/actions/workflows/pr.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-ca2e55" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/MCP-Streamable%20HTTP-253137" alt="MCP Streamable HTTP">
  <img src="https://img.shields.io/badge/runs%20on-Vercel-000000?logo=vercel" alt="Runs on Vercel">
  <img src="https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white" alt="TypeScript">
</p>

<p align="center">
  <b>Ask your AI to check balances, log expenses and settle up in Splitwise, from any device.</b><br>
  <a href="#set-it-up-in-2-minutes">Set up</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#tools">Tools</a> ·
  <a href="#connect-your-ai-client">Connect a client</a> ·
  <a href="#security">Security</a> ·
  <a href="https://splitwise-mcp.mintlify.site"><b>Docs</b></a>
</p>

# Splitwise MCP

<sub>Unofficial · not affiliated with or endorsed by Splitwise, Inc.</sub>

A small remote [MCP](https://modelcontextprotocol.io) server that connects Splitwise to Claude, ChatGPT and Gemini. It runs as one Vercel Function, with no database and nothing to keep running, and hosting is free on Vercel's Hobby plan. You can deploy it in one click, with one command, or by asking your coding agent to do it.

> [!IMPORTANT]
> **You need a paid Splitwise Pro subscription.** Splitwise only lets Pro members register an app at [secure.splitwise.com/apps](https://secure.splitwise.com/apps), and that's the only way to get the API key this server runs on. Without Pro you can't create the key, so check your plan before you start. The Vercel side is free on the Hobby plan.

### Try asking

> 💬 *"Who owes me money right now?"*
>
> 💬 *"Add this month's rent, $3,200, split evenly in our apartment group."*
>
> 💬 *"I paid Maya $120 for this week's dog walks, so record it."*
>
> 💬 *"Has everyone paid their share of November rent?"*
>
> 💬 *"Split last night's $90 dinner at Nopa with Ana and Ben. I paid."*

### See it work

Logging lunch by voice in Claude takes about 15 seconds:

<p align="center">
  <img src="docs/assets/voice-example.png" width="620" alt="A Claude chat. The request, dictated by voice: Can you add a 4194 Splitwise for Chick-fil-A between Andrew and I, please? Claude reads 4194 as $41.94, says it was paid by you and split evenly, adds the expense with the Splitwise connector, and confirms that Andrew owes you $20.97.">
</p>

Voice mode heard "4194", and Claude logged it as $41.94. Behind the scenes, `find_person` looked up Andrew, `whoami` got the payer's user id, and `create_expense` added the even split. Logging expenses needs [writes turned on](#environment-variables).

## Set it up in 2 minutes

You need a Splitwise API key, and **getting one requires a paid Splitwise Pro subscription** (see the note above). With Pro: go to https://secure.splitwise.com/apps, register an app (any name and URL), and copy its **API key** (`SPLITWISE_API_KEY`, 🔒 confidential). It acts as your whole Splitwise account, with read and write access. Splitwise has no scopes or read-only keys, which is why this server has its own write switch.

Then pick one of the following.

### Option 1: Deploy button

1. Click **Deploy with Vercel** above.
2. Fill in the three [environment variables](#environment-variables): `SPLITWISE_API_KEY` (🔒 confidential), `MCP_ACCESS_KEY` (🔒 confidential: generate it with `openssl rand -hex 32` or a password manager, 32+ letters and numbers) and `SPLITWISE_ALLOW_WRITES` (⚙️ config: `true` or `false`). Afterwards, mark the two confidential ones as **Sensitive** under Project → Settings → Environment Variables.
3. When it finishes, your connector URL is `https://<your-project>.vercel.app/api/mcp?key=<MCP_ACCESS_KEY>`.
4. [Add it to your AI client](#connect-your-ai-client).

### Option 2: One command

```sh
git clone https://github.com/FrancesCoronel/splitwise-mcp && cd splitwise-mcp && npm install
SPLITWISE_API_KEY=<your key> npm run setup            # read-only
SPLITWISE_API_KEY=<your key> npm run setup -- --writes  # read + write
```

The script:
1. Checks the Splitwise key.
2. Generates `MCP_ACCESS_KEY`.
3. Creates and links the Vercel project.
4. Sets the env vars (values go in on stdin, never on the command line).
5. Deploys to production and finds the production URL.
6. Calls the endpoint to confirm it works.
7. Prints the connector URL with instructions for each client.

You need to be logged in to Vercel (`npx vercel login`), or pass `--token`. Run `npm run setup -- --help` for all options, including `--json` for machine-readable output and `--dry-run`.

### Option 3: Set up with an agent

Paste this into Claude Code, Codex, Gemini CLI or another coding agent that can run commands:

> Set up https://github.com/FrancesCoronel/splitwise-mcp for me: clone it, follow its AGENTS.md to deploy it to my Vercel account, and connect it to this assistant. Ask me before enabling write access.

The agent follows [`AGENTS.md`](AGENTS.md). It asks for your Splitwise key, runs the setup script and checks the endpoint. Where it can (Claude Code, Gemini CLI), it also adds the connector for you.

### Option 4: From your phone, with the Vercel MCP

No terminal needed. Use the [Deploy button](#option-1-deploy-button) in your phone's browser, then connect Vercel's official MCP server (`https://mcp.vercel.com`, signs in with OAuth) to Claude or ChatGPT and ask:

> Check my splitwise-mcp Vercel project: is the latest production deployment ready, which env vars are set, and are there any runtime errors?

With the Vercel MCP your AI can check deployments, read logs, and set the config variable `SPLITWISE_ALLOW_WRITES` (⚙️ config). Enter the two confidential variables yourself in the Deploy form or the Vercel dashboard, not through chat, so they never pass through the conversation. See [Vercel MCP docs](https://vercel.com/docs/agent-resources/vercel-mcp).

## Connect your AI client

Use the connector URL `https://<your-project>.vercel.app/api/mcp?key=<MCP_ACCESS_KEY>`.

| Client | How |
| --- | --- |
| Claude (web, desktop, mobile) | Settings → Connectors → **Add custom connector**, then paste the URL. Connectors sync across your devices. |
| Claude Code | `claude mcp add --transport http splitwise "<connector URL>"` (keep the quotes; the URL contains `?`) |
| ChatGPT | Go to [chatgpt.com/plugins](https://chatgpt.com/plugins), click **+**, then **Add custom MCP server**. Set **Server URL** to the connector URL and **Authentication** to **No authentication**. ([OpenAI docs](https://developers.openai.com/api/docs/guides/developer-mode)) |
| Gemini CLI | `gemini mcp add --transport http -s user splitwise "<connector URL>"`, or add `"splitwise": { "httpUrl": "<connector URL>" }` under `mcpServers` in `~/.gemini/settings.json` |
| Other MCP clients | Any client that supports Streamable HTTP. If it can send headers, you can use `https://<your-project>.vercel.app/api/mcp` with `Authorization: Bearer <MCP_ACCESS_KEY>` instead of `?key=`. |

We haven't checked whether the Gemini app (gemini.google.com) accepts custom MCP servers.

## How it works

<p align="center">
  <img src="docs/assets/architecture.png" width="620" alt="Architecture. Your AI client (Claude, ChatGPT, Claude Code or Gemini CLI) calls one HTTPS endpoint with an access key in the URL or a Bearer header. Inside your Vercel project on the free Hobby plan, the /api/mcp function checks the access key (32+ characters, timing-safe; a bad key gets 401 or 500 and stops there), runs the MCP tools (read tools always on, write tools opt-in) and validates amounts in cents with shares equal to the cost. Environment variables: SPLITWISE_API_KEY and MCP_ACCESS_KEY are confidential, SPLITWISE_ALLOW_WRITES is config. The function then calls the Splitwise API v3.0 with your API key, which needs Splitwise Pro; errors sent with HTTP 200 come back as errors.">
</p>

1. **Your AI client** calls one HTTPS endpoint on your own Vercel project. Claude and ChatGPT connectors pass the access key in the URL; clients that can send headers use `Authorization: Bearer`.
2. **The function checks the access key** (🔒 confidential, 32+ characters) with a timing-safe comparison. If the key is missing, too short or wrong, the request stops there.
3. **Tools validate input before calling Splitwise.** Amounts are handled in cents, and paid and owed shares must each add up to the cost. Write tools only exist when `SPLITWISE_ALLOW_WRITES` (⚙️ config) is `true`.
4. **Splitwise is called with your API key** (🔒 confidential), which never leaves Vercel. Splitwise sometimes reports failures as HTTP 200 with an `errors` object; those come back to the model as errors, not successes.

The function is stateless: each request gets a fresh server, so it scales to zero and costs nothing while idle.

### What a request looks like

<p align="center">
  <img src="docs/assets/settle-up-flow.png" width="620" alt="Settling up, step by step. 1: You tell your AI you paid Ana back $40 on Venmo. 2: Your AI calls create_payment with to_user_id Ana and amount 40. 3: The server checks the access key, turns 40 into 40.00, defaults the payer to you, and posts to Splitwise's create_expense with payment=true, you paid 40.00, Ana owes 40.00. 4: If Splitwise returns no errors, the payment comes back in the same shape as list_expenses; if it returns errors, even with HTTP 200, your AI gets a tool error with Splitwise's message. 5: Your AI confirms: Recorded, you paid Ana $40, you're settled up.">
</p>

## Why this one

There are several open-source Splitwise MCP servers. Most of them run locally over stdio, so they only work in desktop apps on the machine where they're installed. This one aims to be the easiest to get running anywhere:

- **Works in web and mobile apps.** It's a remote Streamable HTTP endpoint, so you add it as a custom connector in claude.ai or ChatGPT and use it from your phone. There's nothing to install locally.
- **Easy to deploy.** Use the Vercel button, run `npm run setup`, or paste one prompt into Claude Code, Codex or Gemini CLI (see [Set up with an agent](#option-3-set-up-with-an-agent)). [`AGENTS.md`](AGENTS.md) gives agents exact, checkable steps.
- **Locked down by default.** The endpoint refuses every request unless it has an access key of at least 32 characters. The write tools are off until you turn them on.
- **Covers what people actually do.** Balances and history, plus adding expenses with even or exact splits, settling up, editing and deleting. Shares are checked to the cent before anything reaches Splitwise. Splitwise's "HTTP 200 with errors" responses are reported as failures, not successes.
- **Small and tested.** About 500 lines of server code you can read in one sitting, plus 60+ tests with all HTTP mocked.

Other projects make different trade-offs. The table reflects their READMEs as of December 2026:

| | This repo | [trustxai/splitwise-mcp](https://github.com/trustxai/splitwise-mcp) | [bhvkmuni/splitwise-mcp](https://github.com/bhvkmuni/splitwise-mcp) | [tarunn2799/splitwise-mcp](https://github.com/tarunn2799/splitwise-mcp) | [vishnujayvel/splitwise-mcp](https://github.com/vishnujayvel/splitwise-mcp) |
| --- | --- | --- | --- | --- | --- |
| Remote endpoint | Yes (Vercel) | Yes (Docker, self-hosted) | Yes (VPS) | Local (stdio) | Local (stdio) |
| Endpoint auth | 32+ char key, URL or bearer | 32+ char bearer header | None | n/a | n/a |
| Works as a claude.ai / ChatGPT connector | Yes (key in URL) | Needs a client that sends custom headers | Yes, but open to anyone | No | No |
| Writes | Opt-in; expenses, payments, groups, friends | Opt-in; expenses, groups, friends | Always on | Yes | Yes |
| Settle-up payments | Yes | No | Yes | No | No |
| Hosting effort | Click a button | Docker + TLS proxy | VPS + systemd | Local Python | Local Python |

If you want Splitwise OAuth, look at trustxai or tarunn2799.

## Tools

### Read (always on)

| Tool | What it does |
| --- | --- |
| `get_balances` | Who owes you and who you owe, per person, per group, with totals |
| `list_groups` | Each group with your net balance and the debts involving you |
| `list_expenses` | Expense history, filterable by date, friend or group |
| `find_person` | Find a friend or group member by name or email: their user id, your balance with them, shared groups |
| `get_expense` | Full detail for one expense (shares, notes, receipt) |
| `whoami` | The Splitwise account in use, and whether writes are enabled |

### Write (only when `SPLITWISE_ALLOW_WRITES=true`)

| Tool | What it does | Annotations |
| --- | --- | --- |
| `create_expense` | Add a new shared cost, split equally in a group or with explicit shares | not read-only, not idempotent |
| `create_payment` | Record a settle-up payment from one person to another | not read-only, not idempotent |
| `update_expense` | Change fields on an existing expense or payment (only the ones you pass) | not read-only, destructive |
| `delete_expense` | Delete an expense or payment | not read-only, destructive |
| `create_group` | Create a group (apartment, trip, household) and add people by user id or email | not read-only, not idempotent |
| `add_to_group` | Add someone to a group, by user id or email | not read-only |
| `remove_from_group` | Remove someone from a group (Splitwise refuses if they still owe or are owed) | not read-only, destructive |
| `delete_group` | Delete a group for every member (Splitwise says this destroys its expenses) | not read-only, destructive |
| `restore_group` | Try to bring back a deleted group | not read-only |
| `add_friend` | Add a friend by email | not read-only, not idempotent |
| `add_friends` | Add up to 20 friends by email in one call | not read-only, not idempotent |
| `remove_friend` | Remove someone from your friends list (shared groups and expenses stay) | not read-only, destructive |

Adding someone by email (`create_group`, `add_to_group`, `add_friend`, `add_friends`) makes Splitwise email them an invite, so your AI should confirm with you first.

The write tools return the expense in the same shape `list_expenses` uses:
`id, date, description, cost, currency, payment, category, group_id, paid_by, my_share, i_paid, net_for_me, people`.

Before calling Splitwise, the server checks that amounts have at most 2 decimals and that paid shares and owed shares each add up to the cost exactly (compared in cents). Splitwise often answers HTTP 200 with an `errors` object when a write fails. The server reports that as a tool error, not a success.

Get user ids from `whoami` (you), `get_balances` (`friend_id`) or `list_groups`.

<details>
<summary>Examples for each write tool</summary>

#### `create_expense`: split equally in a group

```json
{ "cost": "84.00", "description": "Groceries", "group_id": 123456, "split_equally": true }
```

You are recorded as the payer, and the cost is split evenly across all members of the group.

#### `create_expense`: explicit shares

I paid $90 for dinner; I owe 30, Ana owes 30 and Ben owes 30:

```json
{
  "cost": "90.00",
  "description": "Dinner at Nopa",
  "date": "2026-12-05",
  "details": "Ana's birthday",
  "users": [
    { "user_id": 1001, "paid_share": "90.00", "owed_share": "30.00" },
    { "user_id": 2002, "paid_share": "0.00",  "owed_share": "30.00" },
    { "user_id": 3003, "paid_share": "0.00",  "owed_share": "30.00" }
  ]
}
```

Optional fields: `currency_code` (default `USD`), `group_id` (default `0`, a non-group expense), `category_id`, `date`, `details` and `repeat_interval`. The `users` array is sent to Splitwise as flat form params (`users__0__user_id`, `users__0__paid_share`, `users__0__owed_share`, `users__1__user_id`, and so on). A split can list at most 100 people.

#### `create_expense`: a repeating bill

Rent that Splitwise re-adds every month, split with a roommate:

```json
{
  "cost": "3200.00",
  "description": "Rent",
  "group_id": 123456,
  "repeat_interval": "monthly",
  "users": [
    { "user_id": 1001, "paid_share": "3200.00", "owed_share": "1600.00" },
    { "user_id": 2002, "paid_share": "0.00",    "owed_share": "1600.00" }
  ]
}
```

`repeat_interval` is `weekly`, `fortnightly` (every two weeks), `monthly` or `yearly`. Leave it out, or pass `never`, for a one-off expense. Repeating expenses come back with `repeat_interval` and `next_repeat` (the date Splitwise adds the next one). To change the schedule later, or stop it, call `update_expense` with a new `repeat_interval`, or `never`.

#### `create_payment`: settle up

I sent Ana $40:

```json
{ "to_user_id": 2002, "amount": "40.00" }
```

Ana paid me back $25 in our trip group:

```json
{ "from_user_id": 2002, "to_user_id": 1001, "amount": "25.00", "group_id": 123456, "description": "Venmo" }
```

`from_user_id` defaults to you. The payer gets `paid_share = amount, owed_share = 0`, and the recipient gets `paid_share = 0, owed_share = amount`. Optional fields: `date`, `currency_code` (default `USD`), `description` (default `Payment`) and `group_id` (default `0`).

#### `update_expense`

```json
{ "id": 3456789012, "description": "Dinner at Nopa (incl. tip)", "cost": "99.00", "users": [
  { "user_id": 1001, "paid_share": "99.00", "owed_share": "33.00" },
  { "user_id": 2002, "paid_share": "0.00",  "owed_share": "33.00" },
  { "user_id": 3003, "paid_share": "0.00",  "owed_share": "33.00" }
] }
```

Only the fields you pass are sent. Passing `users` replaces the whole split, so list everyone. If you pass `users` without `cost`, the shares are checked against the expense's current cost.

#### `delete_expense`

```json
{ "id": 3456789012 }
```

Returns `{ "id": 3456789012, "deleted": true }`. Splitwise keeps deleted expenses, and you can restore them from the Splitwise website.

</details>

## Environment variables

Copy [`.env.example`](.env.example) for local use.

Each variable is either **🔒 confidential** (a secret: in Vercel, turn on **Sensitive** so the value can never be read back, and never commit it, paste it in chats or log it) or **⚙️ config** (a plain setting that is safe to view and share).

| Variable | Kind | Required | Description |
| --- | --- | --- | --- |
| `SPLITWISE_API_KEY` | 🔒 confidential | yes | From https://secure.splitwise.com/apps (**needs a Splitwise Pro subscription**). Acts as your Splitwise account. |
| `MCP_ACCESS_KEY` | 🔒 confidential | yes | Random string of **at least 32 characters**, letters and numbers only (symbols like `&`, `#` or `+` break the connector URL). It guards the endpoint. If it's missing or shorter, the server refuses every request with HTTP 500. |
| `SPLITWISE_ALLOW_WRITES` | ⚙️ config | no | `true` registers the four write tools. Anything else, or unset, means read-only. |

A Sensitive variable's value can't be revealed later, even by you. Keep your own copy of `MCP_ACCESS_KEY` in a password manager, because it is part of your connector URL. `npm run setup` stores the two confidential variables as Sensitive and the config one as plain.

After changing an env var in Vercel, redeploy for it to take effect: Deployments → ⋯ → Redeploy, or `npx vercel deploy --prod`.

## Security

- **The connector URL is a password.** Anyone with it can use every enabled tool on your Splitwise account. Don't paste it in shared chats or commit it.
- **The key appears in request logs.** Claude.ai and ChatGPT connectors can't send custom headers, so the key travels in the query string. Your Vercel request logs can show it to anyone with access to your Vercel project. Clients that can send headers should use `Authorization: Bearer` instead.
- **Prompt injection.** Expense descriptions and notes are written by whoever adds them, including friends, and they are passed to the model. Someone could write instructions into a description. With writes enabled, set the write tools to **Ask before use** (or "always ask") in your client, so you approve every change. Use a read-only server if you only need balances.
- **Audit log.** Every write attempt (create, payment, update, delete) logs one line in your Vercel logs, tagged `"audit":"splitwise_write"`, with the tool, whether it worked, the expense id and, for updates, which fields changed. It leaves out amounts, descriptions, names and keys. Search your Vercel project's Logs for `splitwise_write` to see what your AI changed.
- **The Splitwise API key** only lives in Vercel env vars, and the server never sends it back to clients.
- **To revoke access**, change `MCP_ACCESS_KEY` in Vercel and redeploy, or delete the app at https://secure.splitwise.com/apps to kill the Splitwise key itself.

Found a vulnerability? See [SECURITY.md](SECURITY.md): please report it privately (Security → Report a vulnerability), not in a public issue.

## Development

```sh
npm install
npm test           # all HTTP is mocked; nothing touches Splitwise or Vercel
npm run typecheck  # tsc over api/, lib/ and test/
```

| Path | What's there |
| --- | --- |
| `api/mcp.ts` | The Vercel Function: endpoint auth and tool registration |
| `lib/splitwise.ts` | Splitwise client, validation and normalization helpers (outside `api/` so Vercel doesn't deploy it as its own function) |
| `scripts/setup.mjs` | The one-command deploy |
| `docs/` | The [docs site](https://splitwise-mcp.mintlify.site), hosted on [Mintlify](https://mintlify.com) and published on every push to `main`: `docs.json` (navigation and theme) and one `.mdx` file per page. Preview it with `npx mint dev` from `docs/` |
| `public/` | The connector icon: `favicon.ico`, `icon.svg` and `icon.png`, served without the access key. Clients that read MCP `serverInfo.icons` can show it. Claude currently [ignores that and uses the favicon of the URL's root domain](https://github.com/anthropics/claude-ai-mcp/issues/152), so a `*.vercel.app` URL won't show it there; a custom domain whose root site has a favicon should. Never put private files here. |
| `docs/assets/` | `hero.png` (README banner, 2560×1280), `architecture.png` and `settle-up-flow.png` (README diagrams), `voice-example.png` (a real Claude chat screenshot), and `social-preview.png` (upload under GitHub → Settings → General → Social preview). All except the screenshot use the Frances Coronel design system, with [Lucide](https://lucide.dev) icons: Latina Essential, dark teal `#253137`, raspberry `#ca2e55`. The font is licensed, so it's baked into the images and not committed. |
| `.github/workflows/` | `pr.yml` runs the typecheck, tests, dependency audit and security checks on every push and PR, from the shared [FrancesCoronel/workflows](https://github.com/FrancesCoronel/workflows); `codeql.yml` and `community.yml` come from there too |
| `SECURITY.md` | How to report a vulnerability privately |
| `test/` | Vitest suites for the helpers, the tools (through a real MCP client), the HTTP handler and the setup script |

Don't add a `build` script to `package.json`. On Vercel's "Other" preset, a `build` script makes Vercel look for a static `public/` folder, and the deploy fails.

## License

[MIT](LICENSE)

*Unofficial. Not affiliated with or endorsed by Splitwise, Inc. Splitwise is a trademark of Splitwise, Inc.*
