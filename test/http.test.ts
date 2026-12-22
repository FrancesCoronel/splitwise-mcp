// The HTTP handler: access-key checks, and the SPLITWISE_ALLOW_WRITES switch. fetch is mocked.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../api/mcp.js";

const KEY = "k".repeat(40);
const WRITE_TOOLS = ["create_expense", "create_payment", "update_expense", "delete_expense"];

function rpc(method: string, params: unknown = {}, key: string | null = KEY, viaHeader = false) {
  const url = new URL("https://example.vercel.app/api/mcp");
  const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json, text/event-stream" };
  if (key !== null) viaHeader ? (headers.authorization = `Bearer ${key}`) : url.searchParams.set("key", key);
  return POST(new Request(url, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }));
}

const toolNames = async (res: Response) => ((await res.json()).result.tools as { name: string }[]).map((t) => t.name);

beforeEach(() => {
  process.env.MCP_ACCESS_KEY = KEY;
  process.env.SPLITWISE_API_KEY = "test-key";
  delete process.env.SPLITWISE_ALLOW_WRITES;
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL) => {
    if (String(u).endsWith("/get_current_user")) return new Response(JSON.stringify({ user: { id: 1, first_name: "Me" } }));
    throw new Error(`Unexpected request in test: ${u}`);
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe("access key", () => {
  it("refuses every request when MCP_ACCESS_KEY is missing or shorter than 32 characters", async () => {
    for (const bad of [undefined, "", "short", "x".repeat(31), `   ${"x".repeat(20)}   `]) {
      if (bad === undefined) delete process.env.MCP_ACCESS_KEY; else process.env.MCP_ACCESS_KEY = bad;
      const res = await rpc("tools/list", {}, bad ?? "");
      expect(res.status, String(bad)).toBe(500);
      expect(await res.text()).toMatch(/at least 32 characters/);
    }
  });

  it("returns 401 for a missing or wrong key", async () => {
    expect((await rpc("tools/list", {}, null)).status).toBe(401);
    expect((await rpc("tools/list", {}, "k".repeat(39))).status).toBe(401);
    expect((await rpc("tools/list", {}, "j".repeat(40))).status).toBe(401);
  });

  it("accepts the key as ?key= or as a bearer header", async () => {
    expect((await rpc("tools/list")).status).toBe(200);
    expect((await rpc("tools/list", {}, KEY, true)).status).toBe(200);
  });

  it("ignores stray whitespace around the configured key (e.g. a trailing newline)", async () => {
    process.env.MCP_ACCESS_KEY = `${KEY}\n`;
    expect((await rpc("tools/list")).status).toBe(200);
  });
});

describe("SPLITWISE_ALLOW_WRITES", () => {
  it("hides the write tools by default", async () => {
    const names = await toolNames(await rpc("tools/list"));
    expect(names).toEqual(["whoami", "get_balances", "list_groups", "list_expenses", "find_person", "get_expense"]);
  });

  it.each(["true", "1", "yes", "TRUE"])("enables the write tools when set to %s", async (v) => {
    process.env.SPLITWISE_ALLOW_WRITES = v;
    expect(await toolNames(await rpc("tools/list"))).toEqual(expect.arrayContaining(WRITE_TOOLS));
  });

  it.each(["false", "0", "", "no"])("keeps them hidden when set to %j", async (v) => {
    process.env.SPLITWISE_ALLOW_WRITES = v;
    const names = await toolNames(await rpc("tools/list"));
    for (const t of WRITE_TOOLS) expect(names).not.toContain(t);
  });

  it("reports the setting in whoami", async () => {
    const read = async () => JSON.parse((await (await rpc("tools/call", { name: "whoami", arguments: {} })).json()).result.content[0].text);
    expect(await read()).toMatchObject({ id: 1, writes_enabled: false });
    process.env.SPLITWISE_ALLOW_WRITES = "true";
    expect(await read()).toMatchObject({ writes_enabled: true });
  });
});

describe("icons", () => {
  it("advertises icons on the server's own origin, without the access key, and each file exists", async () => {
    const res = await rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    const { icons } = (await res.json()).result.serverInfo as { icons: { src: string }[] };
    expect(icons.map((i) => i.src)).toEqual(["https://example.vercel.app/icon.png", "https://example.vercel.app/icon.svg"]);
    for (const { src } of icons) expect(existsSync(join(import.meta.dirname, "../public", new URL(src).pathname)), src).toBe(true);
  });

  it("ships a favicon.ico for clients that look one up by domain", () => {
    expect(existsSync(join(import.meta.dirname, "../public/favicon.ico"))).toBe(true);
  });
});
