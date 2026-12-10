# Security policy

## Reporting a vulnerability

Please report security issues privately, not in a public issue: open this repository's **Security** tab → **Report a vulnerability**. Include what you found, how to reproduce it, and the impact you expect. I'll reply as soon as I can and keep you posted until it's fixed.

## Supported versions

Only the latest release on `main` gets security fixes. Self-hosted deployments should redeploy from the latest `main` (or the latest release) to pick them up.

## How this server is meant to be run

Each person runs their own deployment, on their own Vercel account, with their own keys. The project has no shared server and stores no data.

- `SPLITWISE_API_KEY` (🔒 confidential) acts as your whole Splitwise account. Keep it only in Vercel env vars, marked Sensitive.
- `MCP_ACCESS_KEY` (🔒 confidential) must be at least 32 random characters. The connector URL contains it, so treat that URL like a password.
- `SPLITWISE_ALLOW_WRITES` (⚙️ config) defaults to off. With writes on, set the write tools to "Ask before use" in your AI client, because text other people write in Splitwise (expense descriptions, notes) reaches the model.

See the README's Security section for more.
