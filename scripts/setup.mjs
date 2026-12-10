#!/usr/bin/env node
// One-command deploy of this MCP server to Vercel, built to be run by a person or a coding agent.
//
//   SPLITWISE_API_KEY=... npm run setup                # read-only server
//   SPLITWISE_API_KEY=... npm run setup -- --writes    # also enable the write tools
//
// What it does: checks the Splitwise key, generates MCP_ACCESS_KEY (unless you pass one), links the
// Vercel project, sets the env vars for Production, deploys, finds the production URL, calls the
// endpoint to confirm it works, and prints the connector URL plus how to add it to each AI client.
//
// Options (flags or env vars):
//   --writes                 SPLITWISE_ALLOW_WRITES=true on the server (default: read-only)
//   --project <name>         Vercel project name (default: the folder name, or the linked project)
//   --scope <team>           Vercel team slug (or VERCEL_SCOPE)
//   --token <token>          Vercel token for non-interactive use (or VERCEL_TOKEN)
//   --json                   print one JSON object at the end instead of human instructions
//   --skip-checks            don't call Splitwise or the deployed endpoint (offline / CI)
//   --dry-run                print the vercel commands without running anything
//   env SPLITWISE_API_KEY    [confidential] required: from https://secure.splitwise.com/apps (needs Splitwise Pro)
//   env MCP_ACCESS_KEY       [confidential] optional: reuse an existing access key (32+ chars); otherwise one is generated
//
// Confidential vars are stored as Vercel's default type for Production, which is Sensitive;
// SPLITWISE_ALLOW_WRITES is config and is stored as plain (--no-sensitive).
//   env VERCEL_BIN           optional: path to the vercel CLI (default: `vercel` on PATH, else `npx vercel@latest`)

import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { realpathSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";

export const MIN_ACCESS_KEY_LENGTH = 32;

export function parseArgs(argv, env = process.env) {
  const opts = {
    writes: /^(1|true|yes)$/i.test(env.SPLITWISE_ALLOW_WRITES ?? ""),
    project: undefined, scope: env.VERCEL_SCOPE, token: env.VERCEL_TOKEN,
    json: false, skipChecks: false, dryRun: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      const v = argv[++i];
      if (!v || v.startsWith("--")) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === "--writes") opts.writes = true;
    else if (a === "--read-only") opts.writes = false;
    else if (a === "--project") opts.project = value();
    else if (a === "--scope") opts.scope = value();
    else if (a === "--token") opts.token = value();
    else if (a === "--json") opts.json = true;
    else if (a === "--skip-checks") opts.skipChecks = true;
    else if (a === "--dry-run") opts.dryRun = true;
    else if (a === "--help" || a === "-h") opts.help = true;
    else throw new Error(`Unknown option ${a} (see --help)`);
  }
  return opts;
}

/** Every *.vercel.app host mentioned in some CLI output (plain text or JSON, with or without https://). */
export function vercelHosts(text) {
  return [...new Set((String(text).match(/\b[a-z0-9][a-z0-9-]*\.vercel\.app\b/g) ?? []))];
}

/** The deployment URL from `vercel deploy` output, which is JSON when run non-interactively and a bare URL otherwise. */
export function pickDeploymentUrl(stdout) {
  const text = String(stdout);
  try {
    const j = JSON.parse(text);
    const u = j?.deployment?.url ?? j?.url;
    if (typeof u === "string") return u.startsWith("http") ? u : `https://${u}`;
  } catch { /* not JSON */ }
  const urls = text.match(/https:\/\/[^\s"']+/g);
  if (urls) return urls[urls.length - 1];
  const hosts = vercelHosts(text);
  if (hosts.length) return `https://${hosts[hosts.length - 1]}`;
  throw new Error(`Couldn't find a deployment URL in the vercel output:\n${text}`);
}

/** The production domain: the shortest *.vercel.app host seen (aliases are shorter than the hashed deployment URL). */
export function pickProductionUrl(text, fallback) {
  const host = vercelHosts(text).sort((a, b) => a.length - b.length)[0];
  return host ? `https://${host}` : fallback;
}

export const connectorUrl = (base, key) => `${base.replace(/\/+$/, "")}/api/mcp?key=${encodeURIComponent(key)}`;

export function clientInstructions(url) {
  return [
    "Claude (web, desktop, mobile): Settings → Connectors → Add custom connector → paste the URL.",
    `Claude Code:   claude mcp add --transport http splitwise "${url}"`,
    "ChatGPT:       chatgpt.com/plugins → + → Add custom MCP server → Server URL = the URL, Authentication = No authentication.",
    `Gemini CLI:    gemini mcp add --transport http -s user splitwise "${url}"`,
  ];
}

function vercelCommand(env) {
  if (env.VERCEL_BIN) return [env.VERCEL_BIN, []];
  const found = spawnSync(process.platform === "win32" ? "where" : "which", ["vercel"], { encoding: "utf8" });
  return found.status === 0 ? ["vercel", []] : ["npx", ["-y", "vercel@latest"]];
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    const src = (await import("node:fs")).readFileSync(fileURLToPath(import.meta.url), "utf8");
    console.log(src.split("\n").slice(1).filter((l) => l.startsWith("//")).map((l) => l.slice(3)).join("\n"));
    return;
  }
  const log = (...m) => { if (!opts.json) console.error(...m); };
  const [bin, prefix] = vercelCommand(process.env);
  const global = [...(opts.token ? ["--token", opts.token] : []), ...(opts.scope ? ["--scope", opts.scope] : [])];
  const show = (args) => [bin, ...prefix, ...args].map((a) => (a === opts.token ? "<token>" : a)).join(" ");
  const vercel = (args, { input, allowFail = false } = {}) => {
    const full = [...args, ...global];
    if (opts.dryRun) { console.log(show(full)); return ""; }
    const r = spawnSync(bin, [...prefix, ...full], { input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
    if (r.status !== 0 && !allowFail) throw new Error(`\`${show(full)}\` failed:\n${(r.stderr || r.stdout || "").trim()}`);
    return `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
  };
  const stdoutOf = (args) => {
    if (opts.dryRun) { console.log(show([...args, ...global])); return "https://example-dry-run.vercel.app"; }
    return execFileSync(bin, [...prefix, ...args, ...global], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  };

  // 1. Splitwise key
  let swKey = process.env.SPLITWISE_API_KEY?.trim();
  if (!swKey && process.stdin.isTTY && !opts.dryRun) {
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    swKey = (await rl.question("Splitwise API key (from https://secure.splitwise.com/apps, which needs a Splitwise Pro subscription): ")).trim();
    rl.close();
  }
  if (!swKey && opts.dryRun) swKey = "<SPLITWISE_API_KEY>";
  if (!swKey) throw new Error("Set SPLITWISE_API_KEY. Getting one needs a paid Splitwise Pro subscription: with Pro, register an app at https://secure.splitwise.com/apps and copy its API key.");
  if (!opts.skipChecks && !opts.dryRun) {
    const res = await fetch("https://secure.splitwise.com/api/v3.0/get_current_user", { headers: { Authorization: `Bearer ${swKey}` } });
    if (!res.ok) throw new Error(`Splitwise rejected the API key (HTTP ${res.status}). Copy it again from https://secure.splitwise.com/apps, and check that your Splitwise Pro subscription is active (API keys need Pro).`);
    const { user } = await res.json();
    log(`✓ Splitwise key works for ${[user.first_name, user.last_name].filter(Boolean).join(" ")} (user ${user.id})`);
  }

  // 2. Access key
  let accessKey = process.env.MCP_ACCESS_KEY?.trim();
  if (accessKey && accessKey.length < MIN_ACCESS_KEY_LENGTH) throw new Error(`MCP_ACCESS_KEY must be at least ${MIN_ACCESS_KEY_LENGTH} characters.`);
  if (!accessKey) { accessKey = randomBytes(32).toString("hex"); log("✓ Generated a new MCP_ACCESS_KEY"); }

  // 3. Vercel: logged in, linked, env vars, deploy
  if (!opts.dryRun && !opts.token) {
    const who = spawnSync(bin, [...prefix, "whoami", ...global], { encoding: "utf8" });
    if (who.status !== 0) throw new Error("Not logged in to Vercel. Run `npx vercel login`, or pass --token / set VERCEL_TOKEN (create one at https://vercel.com/account/tokens).");
  }
  vercel(["link", "--yes", ...(opts.project ? ["--project", opts.project] : [])]);
  log("✓ Linked Vercel project");
  const envVars = [
    { name: "SPLITWISE_API_KEY", value: swKey, confidential: true },
    { name: "MCP_ACCESS_KEY", value: accessKey, confidential: true },
    { name: "SPLITWISE_ALLOW_WRITES", value: opts.writes ? "true" : "false", confidential: false },
  ];
  for (const { name, value, confidential } of envVars) {
    // Value goes in on stdin, so secrets never appear in argv / the process list.
    vercel(["env", "add", name, "--environment", "production", "--force", ...(confidential ? [] : ["--no-sensitive"])], { input: value });
    log(`✓ Set ${name} for Production (${confidential ? "confidential, Sensitive" : `config: ${value}`})`);
  }
  log(`✓ Writes ${opts.writes ? "enabled" : "disabled"}`);
  log("… Deploying to production (about a minute)");
  const deployOut = stdoutOf(["deploy", "--prod", "--yes"]);
  const deployment = pickDeploymentUrl(deployOut);
  const base = opts.dryRun ? deployment : pickProductionUrl(`${deployOut}\n${vercel(["inspect", deployment], { allowFail: true })}`, deployment);
  const url = connectorUrl(base, accessKey);
  log(`✓ Deployed: ${base}`);

  // 4. Check the live endpoint
  let tools;
  if (!opts.skipChecks && !opts.dryRun) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    if (!res.ok) {
      const hint = res.status === 401 && !(await res.clone().text()).startsWith("Unauthorized")
        ? " Vercel Deployment Protection may be blocking it: turn it off for Production under Project → Settings → Deployment Protection."
        : "";
      throw new Error(`The deployed endpoint answered HTTP ${res.status}: ${(await res.text()).slice(0, 200)}${hint}`);
    }
    tools = (await res.json()).result.tools.map((t) => t.name);
    log(`✓ Endpoint answers with ${tools.length} tools: ${tools.join(", ")}`);
  }

  if (opts.json) {
    console.log(JSON.stringify({ connector_url: url, base_url: base, writes_enabled: opts.writes, tools: tools ?? null }, null, 2));
  } else if (!opts.dryRun) {
    console.log(`\nConnector URL (treat it like a password):\n\n  ${url}\n\nAdd it to your AI client:\n`);
    for (const line of clientInstructions(url)) console.log(`  • ${line}`);
    console.log("");
  }
}

const invokedDirectly = process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
if (invokedDirectly) {
  main().catch((e) => {
    console.error(`✗ ${e.message}`);
    process.exit(1);
  });
}
