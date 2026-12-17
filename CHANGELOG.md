# Changelog

All notable changes to this project. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [1.4.0] - 2026-12-17

### Added
- More group and friend management (opt-in writes): `delete_group`, `restore_group`, `add_friends` (up to 20 at once) and `remove_friend`. ([#33](https://github.com/FrancesCoronel/splitwise-mcp/pull/33))

## [1.3.0] - 2026-12-10

### Added
- Group and friend management (opt-in writes): `create_group`, `add_to_group`, `remove_from_group` and `add_friend`. Adding someone by email sends a Splitwise invite. ([#15](https://github.com/FrancesCoronel/splitwise-mcp/pull/15))
- `find_person`: look up a friend's `user_id` and balance by name or email. ([#14](https://github.com/FrancesCoronel/splitwise-mcp/pull/14))
- Repeating expenses: `create_expense` and `update_expense` take an optional `repeat_interval` (`weekly`, `fortnightly`, `monthly`, `yearly`, or `never` to stop). Repeating expenses come back with `repeat_interval` and `next_repeat`. ([#6](https://github.com/FrancesCoronel/splitwise-mcp/pull/6))

### Changed
- `list_groups` names people in non-group debts (from the friends list) and returns their `user_id`, lists groups with money owed first, and takes `active_only`. ([#9](https://github.com/FrancesCoronel/splitwise-mcp/pull/9))
- README redesign: banner, architecture and settle-up illustrations, setup-first layout, real-life examples, Splitwise Pro requirement, unofficial-project disclaimer. ([#5](https://github.com/FrancesCoronel/splitwise-mcp/pull/5))
- CI runs the typecheck and tests on every push and pull request. ([#5](https://github.com/FrancesCoronel/splitwise-mcp/pull/5))
- Docs: set up and verify from a phone with the Vercel MCP server. ([#10](https://github.com/FrancesCoronel/splitwise-mcp/pull/10))
- Versioned releases with a CHANGELOG. ([#8](https://github.com/FrancesCoronel/splitwise-mcp/pull/8))

### Security
- Every write attempt logs one audit line in Vercel's logs (`splitwise_write`), with ids only: no amounts, descriptions, names, emails or keys. ([#12](https://github.com/FrancesCoronel/splitwise-mcp/pull/12), [#15](https://github.com/FrancesCoronel/splitwise-mcp/pull/15))
- `SECURITY.md` with private vulnerability reporting, and Dependabot for npm and GitHub Actions. ([#13](https://github.com/FrancesCoronel/splitwise-mcp/pull/13))

## [1.2.0] - 2026-12-10

### Added
- Write tools: `create_expense`, `create_payment` (settle up), `update_expense` and `delete_expense`, with MCP annotations, share validation to the cent, and Splitwise's "HTTP 200 with errors" reported as tool errors. ([#2](https://github.com/FrancesCoronel/splitwise-mcp/pull/2))
- `npm run setup`: one-command deploy to Vercel, with `--json` and `--dry-run` for agents. `AGENTS.md` for coding agents. Deploy with Vercel button.

### Security
- The endpoint refuses every request unless `MCP_ACCESS_KEY` (confidential) is at least 32 characters.
- Write tools are off unless `SPLITWISE_ALLOW_WRITES` (config) is `true`. `whoami` reports `writes_enabled`.
- Dependencies upgraded until `npm audit` reports no vulnerabilities.

## [1.0.0] - 2026-11-23

### Added
- Read-only remote MCP server on Vercel: `get_balances`, `list_groups`, `list_expenses`, `get_expense` and `whoami`.

[1.4.0]: https://github.com/FrancesCoronel/splitwise-mcp/releases/tag/v1.4.0
[1.3.0]: https://github.com/FrancesCoronel/splitwise-mcp/releases/tag/v1.3.0
[1.2.0]: https://github.com/FrancesCoronel/splitwise-mcp/releases/tag/v1.2.0
[1.0.0]: https://github.com/FrancesCoronel/splitwise-mcp/releases/tag/v1.0.0
