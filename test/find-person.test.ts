// find_person: name/email search across friends and group members. fetch is mocked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildServer } from "../api/mcp.js";

const ME = { id: 1, first_name: "Frances" };
const responses: Record<string, unknown> = {
  "/get_current_user": { user: ME },
  "/get_friends": { friends: [
    { id: 7, first_name: "Jose", last_name: "Valdez", email: "jose@example.com", balance: [{ currency_code: "USD", amount: "-70.0" }] },
    { id: 8, first_name: "Andrew", last_name: "R", email: "andrew@example.com", balance: [{ currency_code: "USD", amount: "0.0" }] },
  ] },
  "/get_groups": { groups: [
    { id: 0, name: "Non-group", members: [ME] },
    { id: 60, name: "Rent", members: [ME, { id: 8, first_name: "Andrew", last_name: "R" }, { id: 9, first_name: "Josefina", last_name: "M" }] },
  ] },
};

beforeEach(() => {
  process.env.SPLITWISE_API_KEY = "k";
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL) => {
    const path = new URL(String(u)).pathname.replace("/api/v3.0", "");
    if (!(path in responses)) throw new Error(`Unexpected request in test: ${u}`);
    return new Response(JSON.stringify(responses[path]));
  }));
});
afterEach(() => vi.unstubAllGlobals());

async function find(query: string) {
  const server = buildServer();
  const client = new Client({ name: "t", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const res: any = await client.callTool({ name: "find_person", arguments: { query } });
  return { isError: Boolean(res.isError), data: res.isError ? res.content[0].text : JSON.parse(res.content[0].text) };
}

describe("find_person", () => {
  it("finds friends and group-only members by partial name, case-insensitively", async () => {
    const { data } = await find("jos");
    expect(data.people).toEqual([
      { user_id: 7, name: "Jose Valdez", email: "jose@example.com", balance: [{ currency: "USD", amount: -70 }], shared_groups: [] },
      { user_id: 9, name: "Josefina M", email: null, balance: [], shared_groups: ["Rent"] },
    ]);
  });

  it("matches email and lists shared groups", async () => {
    const { data } = await find("andrew@");
    expect(data.people).toEqual([{ user_id: 8, name: "Andrew R", email: "andrew@example.com", balance: [], shared_groups: ["Rent"] }]);
  });

  it("never returns me, and returns an empty list when nothing matches", async () => {
    expect((await find("frances")).data).toMatchObject({ count: 0, people: [] });
  });

  it("is available without write access", async () => {
    delete process.env.SPLITWISE_ALLOW_WRITES;
    expect((await find("jose")).isError).toBe(false);
  });
});
