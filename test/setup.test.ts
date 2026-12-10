// The deploy script, run against a fake `vercel` CLI that records its calls. No network, no real Vercel.
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { connectorUrl, parseArgs, pickDeploymentUrl, pickProductionUrl } from "../scripts/setup.mjs";

const SCRIPT = join(import.meta.dirname, "..", "scripts", "setup.mjs");

function fakeVercel() {
  const dir = mkdtempSync(join(tmpdir(), "fake-vercel-"));
  const log = join(dir, "calls.jsonl");
  const bin = join(dir, "vercel");
  writeFileSync(bin, `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
let stdin = "";
try { stdin = fs.readFileSync(0, "utf8"); } catch {}
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, stdin }) + "\\n");
if (args[0] === "deploy") console.log(JSON.stringify({ deployment: { url: "splitwise-mcp-a1b2c3d4e-team.vercel.app" } }));
if (args[0] === "inspect") console.error("Aliases\\n  ╶ https://splitwise-mcp.vercel.app\\n  ╶ https://splitwise-mcp-team.vercel.app");
`);
  chmodSync(bin, 0o755);
  const calls = () => readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { args: string[]; stdin: string });
  return { bin, calls };
}

function run(args: string[], env: Record<string, string>) {
  return execFileSync(process.execPath, [SCRIPT, ...args], {
    encoding: "utf8",
    env: { PATH: process.env.PATH ?? "", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

describe("setup script", () => {
  it("links, sets env vars over stdin, deploys and prints the production connector URL", () => {
    const v = fakeVercel();
    const out = run(["--writes", "--project", "my-sw", "--token", "tok", "--skip-checks", "--json"], {
      VERCEL_BIN: v.bin, SPLITWISE_API_KEY: "sw-key", MCP_ACCESS_KEY: "a".repeat(40),
    });
    const result = JSON.parse(out);
    expect(result).toEqual({
      connector_url: `https://splitwise-mcp.vercel.app/api/mcp?key=${"a".repeat(40)}`,
      base_url: "https://splitwise-mcp.vercel.app",
      writes_enabled: true,
      tools: null,
    });
    const calls = v.calls();
    expect(calls.map((c) => c.args)).toEqual([
      ["link", "--yes", "--project", "my-sw", "--token", "tok"],
      ["env", "add", "SPLITWISE_API_KEY", "--environment", "production", "--force", "--token", "tok"],
      ["env", "add", "MCP_ACCESS_KEY", "--environment", "production", "--force", "--token", "tok"],
      ["env", "add", "SPLITWISE_ALLOW_WRITES", "--environment", "production", "--force", "--no-sensitive", "--token", "tok"],
      ["deploy", "--prod", "--yes", "--token", "tok"],
      ["inspect", "https://splitwise-mcp-a1b2c3d4e-team.vercel.app", "--token", "tok"],
    ]);
    expect(calls.slice(1, 4).map((c) => c.stdin)).toEqual(["sw-key", "a".repeat(40), "true"]);
    // Secrets never go on the command line.
    for (const c of calls) expect(c.args.join(" ")).not.toMatch(/sw-key|aaaa/);
  });

  it("generates a 64-character access key and defaults to read-only", () => {
    const v = fakeVercel();
    const result = JSON.parse(run(["--token", "t", "--skip-checks", "--json"], { VERCEL_BIN: v.bin, SPLITWISE_API_KEY: "sw" }));
    const key = new URL(result.connector_url).searchParams.get("key");
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(result.writes_enabled).toBe(false);
    expect(v.calls().find((c) => c.args[2] === "MCP_ACCESS_KEY")?.stdin).toBe(key);
    expect(v.calls().find((c) => c.args[2] === "SPLITWISE_ALLOW_WRITES")?.stdin).toBe("false");
  });

  it("fails clearly without a Splitwise key or with a short access key", () => {
    const v = fakeVercel;
    expect(() => run(["--skip-checks"], { VERCEL_BIN: v().bin })).toThrow(/Set SPLITWISE_API_KEY.*Splitwise Pro/);
    expect(() => run(["--skip-checks"], { VERCEL_BIN: v().bin, SPLITWISE_API_KEY: "x", MCP_ACCESS_KEY: "short" })).toThrow(/at least 32/);
  });
});

describe("setup helpers", () => {
  it("parses deployment URLs from JSON or plain output", () => {
    expect(pickDeploymentUrl('{"deployment":{"url":"a-123.vercel.app"}}')).toBe("https://a-123.vercel.app");
    expect(pickDeploymentUrl('{"url":"https://b.vercel.app"}')).toBe("https://b.vercel.app");
    expect(pickDeploymentUrl("Vercel CLI 50\nhttps://c-xyz.vercel.app\n")).toBe("https://c-xyz.vercel.app");
    expect(() => pickDeploymentUrl("nothing here")).toThrow(/Couldn't find/);
  });

  it("prefers the shortest vercel.app alias as the production domain", () => {
    expect(pickProductionUrl("https://p-abc123-team.vercel.app https://p.vercel.app p-team.vercel.app", "x")).toBe("https://p.vercel.app");
    expect(pickProductionUrl("no hosts", "https://fallback.vercel.app")).toBe("https://fallback.vercel.app");
  });

  it("builds the connector URL and parses flags", () => {
    expect(connectorUrl("https://p.vercel.app/", "k&y")).toBe("https://p.vercel.app/api/mcp?key=k%26y");
    expect(parseArgs(["--writes", "--project", "p"], {})).toMatchObject({ writes: true, project: "p" });
    expect(parseArgs([], { SPLITWISE_ALLOW_WRITES: "true", VERCEL_TOKEN: "t" })).toMatchObject({ writes: true, token: "t" });
    expect(() => parseArgs(["--project"], {})).toThrow(/needs a value/);
    expect(() => parseArgs(["--nope"], {})).toThrow(/Unknown option/);
  });
});
