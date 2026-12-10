<!-- Thanks for contributing! 🙏🏽 This server can write to real Splitwise accounts, so small, focused changes are the easiest to review. -->

## What does this PR change?

<!-- One or two sentences. Link the issue if there is one, like "Closes #123". -->

## Checklist

- [ ] `npm test` and `npm run typecheck` pass (CI runs them too)
- [ ] Tests mock every HTTP call; nothing reaches Splitwise or Vercel
- [ ] New write tools are registered after the `writesEnabled()` check, set `annotations`, and validate inputs before any request
- [ ] No secrets in code, tests, logs or this description
- [ ] New env vars are labelled confidential or config in the README table, `.env.example` and `AGENTS.md`
