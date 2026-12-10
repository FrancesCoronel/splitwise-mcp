// Every write attempt logs one audit line with no amounts, descriptions, names or keys. fetch is mocked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildServer } from "../api/mcp.js";

const ME = { id: 1, first_name: "Me" };
let routes: Record<string, () => unknown>;
let logs: any[];

beforeEach(() => {
  process.env.SPLITWISE_API_KEY = "secret-splitwise-key";
  process.env.SPLITWISE_ALLOW_WRITES = "true";
  logs = [];
  vi.spyOn(console, "info").mockImplementation((line: string) => { logs.push(JSON.parse(line)); });
  routes = { "GET /get_current_user": () => ({ user: ME }) };
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${new URL(String(u)).pathname.replace("/api/v3.0", "")}`;
    if (!routes[key]) throw new Error(`Unexpected request in test: ${key}`);
    return new Response(JSON.stringify(routes[key]()));
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); delete process.env.SPLITWISE_ALLOW_WRITES; });

async function call(name: string, args: Record<string, unknown>) {
  const server = buildServer();
  const client = new Client({ name: "test", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return client.callTool({ name, arguments: args });
}

const expense = (id: number) => ({ expenses: [{ id, cost: "90.0", description: "Dinner at Nopa", users: [] }], errors: {} });

describe("audit log", () => {
  it("logs a successful create with only the tool, outcome and expense id", async () => {
    routes["POST /create_expense"] = () => expense(11);
    await call("create_expense", { cost: "90", description: "Dinner at Nopa", group_id: 5, split_equally: true });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ audit: "splitwise_write", tool: "create_expense", ok: true, expense_id: 11 });
    expect(Object.keys(logs[0]).sort()).toEqual(["at", "audit", "expense_id", "ok", "tool"]);
    const text = JSON.stringify(logs);
    for (const leak of ["90.00", "Nopa", "secret-splitwise-key", "\"Me\""]) expect(text).not.toContain(leak);
  });

  it("logs which fields an update changed, collapsing users__N__ keys", async () => {
    routes["GET /get_expense/12"] = () => ({ expense: { id: 12, cost: "50.0" } });
    routes["POST /update_expense/12"] = () => expense(12);
    await call("update_expense", { id: 12, description: "Brunch", users: [{ user_id: 1, paid_share: "50", owed_share: "50" }] });
    expect(logs[0]).toMatchObject({ tool: "update_expense", ok: true, expense_id: 12, fields: ["description", "users"] });
    expect(JSON.stringify(logs)).not.toContain("Brunch");
  });

  it("logs payments and deletes", async () => {
    routes["POST /create_expense"] = () => expense(13);
    routes["POST /delete_expense/13"] = () => ({ success: true });
    await call("create_payment", { to_user_id: 2, amount: "40" });
    await call("delete_expense", { id: 13 });
    expect(logs.map((l) => [l.tool, l.ok, l.expense_id])).toEqual([["create_payment", true, 13], ["delete_expense", true, 13]]);
  });

  it("logs failed attempts with the error", async () => {
    routes["POST /delete_expense/14"] = () => ({ success: false, errors: { base: ["Expense not found"] } });
    await call("delete_expense", { id: 14 });
    expect(logs[0]).toMatchObject({ tool: "delete_expense", ok: false, expense_id: 14 });
    expect(logs[0].error).toMatch(/Expense not found/);
  });

  it("logs nothing for reads", async () => {
    await call("whoami", {});
    expect(logs).toEqual([]);
  });
});
