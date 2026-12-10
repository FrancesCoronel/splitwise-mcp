// list_groups: people resolved by name (including non-group debts), active groups first. fetch is mocked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildServer } from "../api/mcp.js";

const ME = { id: 1, first_name: "Frances", last_name: "C" };
const responses: Record<string, unknown> = {
  "/get_current_user": { user: ME },
  "/get_friends": { friends: [{ id: 7, first_name: "Jose", last_name: "V" }, { id: 8, first_name: "Andrew" }] },
  "/get_groups": {
    groups: [
      { id: 50, name: "Old trip", updated_at: "2022-01-01T00:00:00Z", members: [ME, { id: 9, first_name: "Nolan" }], simplified_debts: [] },
      { id: 60, name: "Rent", updated_at: "2026-05-01T00:00:00Z", members: [ME, { id: 8, first_name: "Andrew" }], simplified_debts: [] },
      {
        id: 0, name: "Non-group", updated_at: "2026-12-10T00:00:00Z",
        members: [{ ...ME, balance: [{ currency_code: "USD", amount: "-35.0" }] }],
        simplified_debts: [{ from: 1, to: 7, amount: "35.0", currency_code: "USD" }, { from: 8, to: 1, amount: "96.3", currency_code: "USD" }],
      },
    ],
  },
};

beforeEach(() => {
  process.env.SPLITWISE_API_KEY = "test-key";
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL) => {
    const path = new URL(String(u)).pathname.replace("/api/v3.0", "");
    if (!(path in responses)) throw new Error(`Unexpected request in test: ${u}`);
    return new Response(JSON.stringify(responses[path]));
  }));
});
afterEach(() => vi.unstubAllGlobals());

async function listGroups(args: Record<string, unknown> = {}) {
  const server = buildServer();
  const client = new Client({ name: "test", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const res: any = await client.callTool({ name: "list_groups", arguments: args });
  return JSON.parse(res.content[0].text);
}

describe("list_groups", () => {
  it("names people in non-group debts from the friends list, with their user_id", async () => {
    const [nonGroup] = await listGroups();
    expect(nonGroup.name).toBe("Non-group expenses");
    expect(nonGroup.debts_involving_me).toEqual([
      { direction: "i_owe", person: "Jose V", user_id: 7, amount: 35, currency: "USD" },
      { direction: "owes_me", person: "Andrew", user_id: 8, amount: 96.3, currency: "USD" },
    ]);
  });

  it("puts groups with money owed first, then the rest by most recent activity", async () => {
    expect((await listGroups()).map((g: any) => g.group_id)).toEqual([0, 60, 50]);
  });

  it("can return only active groups", async () => {
    expect((await listGroups({ active_only: true })).map((g: any) => g.group_id)).toEqual([0]);
  });
});
