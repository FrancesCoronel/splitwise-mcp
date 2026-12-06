# Splitwise MCP

A small remote MCP server that lets Claude read your Splitwise balances, groups and expenses, and log expenses and settle-up payments. Runs as one Vercel Function at `/api/mcp`.

## Tools

### Read

| Tool | What it does |
| --- | --- |
| `get_balances` | Who owes you and who you owe, per person, per group, with totals |
| `list_groups` | Each group with your net balance and the debts involving you |
| `list_expenses` | Expense history, filterable by date, friend or group |
| `get_expense` | Full detail for one expense (shares, notes, receipt) |
| `whoami` | The Splitwise account in use |

### Write

| Tool | What it does | Annotations |
| --- | --- | --- |
| `create_expense` | Add a new shared cost, split equally in a group or with explicit shares | not read-only, not idempotent |
| `create_payment` | Record a settle-up payment from one person to another | not read-only, not idempotent |
| `update_expense` | Change fields on an existing expense or payment (only the ones you pass) | not read-only, destructive |
| `delete_expense` | Delete an expense or payment | not read-only, destructive |

The write tools return the expense in the same shape `list_expenses` uses:
`id, date, description, cost, currency, payment, category, group_id, paid_by, my_share, i_paid, net_for_me, people`.

Before it calls Splitwise, the server checks that amounts have at most 2 decimals and that paid shares and owed shares each add up to the cost exactly (compared in cents). Splitwise often answers HTTP 200 with an `errors` object when a write fails. The server treats that as a tool error, not a success.

Get user ids from `whoami` (you), `get_balances` (`friend_id`) or `list_groups`.

#### `create_expense`: split equally in a group

```json
{
  "cost": "84.00",
  "description": "Groceries",
  "group_id": 123456,
  "split_equally": true
}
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

Optional fields: `currency_code` (default `USD`), `group_id` (default `0`, a non-group expense), `category_id`, `date`, `details`. The `users` array is sent to Splitwise as flat form params: `users__0__user_id`, `users__0__paid_share`, `users__0__owed_share`, `users__1__user_id`, and so on.

#### `create_payment`: settle up

I sent Ana $40:

```json
{ "to_user_id": 2002, "amount": "40.00" }
```

Ana paid me back $25 in our trip group:

```json
{ "from_user_id": 2002, "to_user_id": 1001, "amount": "25.00", "group_id": 123456, "description": "Venmo" }
```

`from_user_id` defaults to you. The payer gets `paid_share = amount, owed_share = 0`; the recipient gets `paid_share = 0, owed_share = amount`. Optional fields: `date`, `currency_code` (default `USD`), `description` (default `Payment`), `group_id` (default `0`).

#### `update_expense`

Fix the description and cost:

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

## Setup

1. **Splitwise API key:** go to https://secure.splitwise.com/apps, register an app (any name, any URL), and copy the **API key**. It authenticates as you, so the same key that reads your data can also write. Splitwise's API docs list no scopes or read-only key type, so nothing needs to change on an existing key.
2. **Deploy:** import this repo into Vercel (Framework preset: Other). Add two environment variables:
   - `SPLITWISE_API_KEY`: the key from step 1
   - `MCP_ACCESS_KEY`: a long random string (this guards the endpoint)
3. **Connect in Claude:** Settings → Connectors → Add custom connector, with URL
   `https://<your-project>.vercel.app/api/mcp?key=<MCP_ACCESS_KEY>`

## Development

```sh
npm install
npm test           # unit + tool tests; all Splitwise HTTP calls are mocked
npm run typecheck  # tsc over api/, lib/ and test/
```

`api/mcp.ts` registers the tools. `lib/splitwise.ts` holds the Splitwise client and the validation and normalization helpers. It sits outside `api/`, so Vercel doesn't deploy it as a function of its own.

## Security notes

- Treat the connector URL like a password: the `key` in it is what keeps other people out. With the write tools, anyone who has it can add, change and delete expenses in your account.
- The Splitwise API key acts as your account. It only lives in Vercel env vars.
- To revoke access, rotate `MCP_ACCESS_KEY` in Vercel, or delete the app at secure.splitwise.com/apps.
- In Claude, you can set the write tools to "Ask before use" under the connector's tool permissions.
