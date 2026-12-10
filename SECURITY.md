# Security Policy

This server holds a Splitwise API key, and with writes turned on it can add, edit and delete expenses in a real Splitwise account. Please report security problems privately.

## Supported Versions

Only the latest commit on `main` is supported. Deployments update when their owner re-deploys from `main`.

## Reporting a Vulnerability

Please **do not** open a public issue, pull request or discussion for a security problem.

Instead, use one of these:

- **GitHub Private Vulnerability Reporting** (preferred): the [Report a vulnerability](https://github.com/FrancesCoronel/splitwise-mcp/security/advisories/new) button on the Security tab
- **Email**: [frances@francescoronel.com](mailto:frances@francescoronel.com)

Please include:

- A description of the vulnerability
- Steps to reproduce
- Potential impact
- Any suggested fix (optional)

Never include a real `SPLITWISE_API_KEY`, `MCP_ACCESS_KEY` or connector URL in a report. If you think one of yours leaked, rotate it first: get a new API key at [secure.splitwise.com/apps](https://secure.splitwise.com/apps), and re-run `npm run setup` without `MCP_ACCESS_KEY` set to get a new access key and connector URL.

I aim to respond within **72 hours** and will keep you updated while the issue is investigated and fixed.

## Scope

In scope:

- Getting past the endpoint's access key check in `api/mcp.ts`
- Reaching a write tool while `SPLITWISE_ALLOW_WRITES` is off
- Anything that leaks `SPLITWISE_API_KEY`, `MCP_ACCESS_KEY` or the connector URL, including through logs, errors or `scripts/setup.mjs` output
- Tool inputs that make the server send a Splitwise request the user didn't ask for

Out of scope:

- Splitwise's own API and accounts, which should be reported to Splitwise
- Vercel's platform, which should be reported to Vercel
- A connector URL the owner shared themselves. Treat it like a password
