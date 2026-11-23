# Splitwise MCP (read-only)

A small remote MCP server that lets Claude read your Splitwise balances, groups and expenses. Runs as one Vercel Function at `/api/mcp`.

## Tools

| Tool | What it does |
| --- | --- |
| `get_balances` | Who owes you and who you owe, per person, per group, with totals |
| `list_groups` | Each group with your net balance and the debts involving you |
| `list_expenses` | Expense history, filterable by date, friend or group |
| `get_expense` | Full detail for one expense (shares, notes, receipt) |
| `whoami` | The Splitwise account in use |

Everything is read-only. Nothing can add, edit or delete in Splitwise.

## Setup

1. **Splitwise API key:** go to https://secure.splitwise.com/apps, register an app (any name, any URL), and copy the **API key**.
2. **Deploy:** import this repo into Vercel (Framework preset: Other). Add two environment variables:
   - `SPLITWISE_API_KEY`: the key from step 1
   - `MCP_ACCESS_KEY`: a long random string (this guards the endpoint)
3. **Connect in Claude:** Settings → Connectors → Add custom connector, with URL
   `https://<your-project>.vercel.app/api/mcp?key=<MCP_ACCESS_KEY>`

## Security notes

- Treat the connector URL like a password: the `key` in it is what keeps other people out.
- The Splitwise API key acts as your account. It only lives in Vercel env vars.
- To revoke access, rotate `MCP_ACCESS_KEY` in Vercel, or delete the app at secure.splitwise.com/apps.
