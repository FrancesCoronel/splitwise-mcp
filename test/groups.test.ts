// Group and friend writes: params sent, validation, opt-in, errors. fetch is mocked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildServer } from "../api/mcp.js";

let routes: Record<string, (form: Record<string, string>) => unknown>;
let posts: { path: string; form: Record<string, string> }[];

beforeEach(() => {
  process.env.SPLITWISE_API_KEY = "k";
  process.env.SPLITWISE_ALLOW_WRITES = "true";
  routes = {}; posts = [];
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL, init?: RequestInit) => {
    const path = new URL(String(u)).pathname.replace("/api/v3.0", "");
    const form = init?.body instanceof URLSearchParams ? Object.fromEntries(init.body) : {};
    if (init?.method === "POST") posts.push({ path, form });
    if (!routes[path]) throw new Error(`Unexpected request in test: ${path}`);
    return new Response(JSON.stringify(routes[path](form)));
  }));
});
afterEach(() => { vi.unstubAllGlobals(); delete process.env.SPLITWISE_ALLOW_WRITES; });

async function call(name: string, args: Record<string, unknown>) {
  const server = buildServer();
  const client = new Client({ name: "t", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const res: any = await client.callTool({ name, arguments: args });
  const text = res.content[0].text as string;
  return { isError: Boolean(res.isError), text, data: res.isError ? undefined : JSON.parse(text) };
}

describe("create_group", () => {
  it("creates a group with existing users and email invites", async () => {
    routes["/create_group"] = () => ({ group: { id: 99, name: "Apartment 3B", group_type: "apartment", members: [{ id: 1, first_name: "Me" }, { id: 8, first_name: "Andrew" }] }, errors: {} });
    const r = await call("create_group", { name: "Apartment 3B", type: "apartment", members: [{ user_id: 8 }, { email: "sam@example.com", first_name: "Sam" }] });
    expect(r.isError).toBe(false);
    expect(posts[0].form).toEqual({
      name: "Apartment 3B", group_type: "apartment", simplify_by_default: "true",
      users__0__user_id: "8", users__1__email: "sam@example.com", users__1__first_name: "Sam",
    });
    expect(r.data).toEqual({ group_id: 99, name: "Apartment 3B", type: "apartment", members: [{ user_id: 1, name: "Me" }, { user_id: 8, name: "Andrew" }] });
  });

  it("rejects a member with neither user_id nor email+first_name, without calling Splitwise", async () => {
    const r = await call("create_group", { name: "Trip", members: [{ last_name: "X" }] });
    expect(r.isError).toBe(true);
    expect(posts).toEqual([]);
  });

  it("surfaces Splitwise errors", async () => {
    routes["/create_group"] = () => ({ group: null, errors: { base: ["Name can't be blank"] } });
    const r = await call("create_group", { name: "x" });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/Name can't be blank/);
  });
});

describe("add_to_group and remove_from_group", () => {
  it("adds by user_id", async () => {
    routes["/add_user_to_group"] = () => ({ success: true, user: { id: 8, first_name: "Andrew" }, errors: {} });
    const r = await call("add_to_group", { group_id: 99, person: { user_id: 8 } });
    expect(posts[0].form).toEqual({ group_id: "99", user_id: "8" });
    expect(r.data).toEqual({ group_id: 99, added: { user_id: 8, name: "Andrew" } });
  });

  it("adds by email", async () => {
    routes["/add_user_to_group"] = () => ({ success: true, user: { id: 12, first_name: "Sam" }, errors: {} });
    await call("add_to_group", { group_id: 99, person: { email: "sam@example.com", first_name: "Sam", last_name: "Lee" } });
    expect(posts[0].form).toEqual({ group_id: "99", email: "sam@example.com", first_name: "Sam", last_name: "Lee" });
  });

  it("reports Splitwise refusing to remove someone with a balance", async () => {
    routes["/remove_user_from_group"] = () => ({ success: false, errors: { base: ["Cannot remove a user with a non-zero balance"] } });
    const r = await call("remove_from_group", { group_id: 99, user_id: 8 });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/non-zero balance/);
    expect(posts[0].form).toEqual({ group_id: "99", user_id: "8" });
  });

  it("removes someone", async () => {
    routes["/remove_user_from_group"] = () => ({ success: true, errors: {} });
    expect((await call("remove_from_group", { group_id: 99, user_id: 8 })).data).toEqual({ group_id: 99, removed_user_id: 8 });
  });
});

describe("add_friend", () => {
  it("adds a friend by email and returns their user_id", async () => {
    routes["/create_friend"] = () => ({ friend: { id: 21, first_name: "Maya", email: "maya@example.com" }, errors: {} });
    const r = await call("add_friend", { email: "maya@example.com", first_name: "Maya" });
    expect(posts[0].form).toEqual({ user_email: "maya@example.com", user_first_name: "Maya" });
    expect(r.data).toEqual({ user_id: 21, name: "Maya", email: "maya@example.com" });
  });

  it("rejects an invalid email without calling Splitwise", async () => {
    expect((await call("add_friend", { email: "not-an-email", first_name: "M" })).isError).toBe(true);
    expect(posts).toEqual([]);
  });
});

describe("audit log", () => {
  it("logs group and friend writes with ids only, never emails or names", async () => {
    const lines: any[] = [];
    const spy = vi.spyOn(console, "info").mockImplementation((l: string) => { lines.push(JSON.parse(l)); });
    routes["/create_friend"] = () => ({ friend: { id: 21, first_name: "Maya", email: "maya@example.com" }, errors: {} });
    routes["/remove_user_from_group"] = () => ({ success: true, errors: {} });
    await call("add_friend", { email: "maya@example.com", first_name: "Maya" });
    await call("remove_from_group", { group_id: 99, user_id: 8 });
    spy.mockRestore();
    expect(lines.map((l) => [l.tool, l.ok, l.user_id, l.group_id])).toEqual([["add_friend", true, 21, undefined], ["remove_from_group", true, 8, 99]]);
    expect(JSON.stringify(lines)).not.toMatch(/maya|Maya/);
  });
});

describe("opt-in", () => {
  it("hides the group and friend tools when writes are off", async () => {
    delete process.env.SPLITWISE_ALLOW_WRITES;
    const server = buildServer();
    const client = new Client({ name: "t", version: "0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    const names = (await client.listTools()).tools.map((t) => t.name);
    for (const t of ["create_group", "add_to_group", "remove_from_group", "add_friend", "delete_group", "restore_group", "add_friends", "remove_friend"]) expect(names).not.toContain(t);
  });

  it("marks removals and deletes destructive and the rest non-destructive", async () => {
    const server = buildServer();
    const client = new Client({ name: "t", version: "0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    const by = Object.fromEntries((await client.listTools()).tools.map((t) => [t.name, t.annotations]));
    for (const t of ["remove_from_group", "delete_group", "remove_friend"]) expect(by[t]).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    for (const t of ["create_group", "add_to_group", "add_friend", "add_friends", "restore_group"]) expect(by[t]).toMatchObject({ readOnlyHint: false, destructiveHint: false });
  });
});

describe("delete_group and restore_group", () => {
  it("deletes a group by id", async () => {
    routes["/delete_group/99"] = () => ({ success: true, errors: {} });
    const r = await call("delete_group", { group_id: 99 });
    expect(r.data).toEqual({ group_id: 99, deleted: true });
    expect(posts.map((p) => p.path)).toEqual(["/delete_group/99"]);
  });

  it("reports Splitwise refusing a delete", async () => {
    routes["/delete_group/99"] = () => ({ success: false, errors: { base: ["You do not have permission"] } });
    const r = await call("delete_group", { group_id: 99 });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/permission/);
  });

  it("rejects a non-positive id without calling Splitwise", async () => {
    expect((await call("delete_group", { group_id: 0 })).isError).toBe(true);
    expect(posts).toEqual([]);
  });

  it("restores a deleted group", async () => {
    routes["/undelete_group/99"] = () => ({ success: true, errors: [] });
    expect((await call("restore_group", { group_id: 99 })).data).toEqual({ group_id: 99, restored: true });
    expect(posts.map((p) => p.path)).toEqual(["/undelete_group/99"]);
  });
});

describe("add_friends and remove_friend", () => {
  it("adds several friends in one call", async () => {
    routes["/create_friends"] = () => ({ users: [{ id: 21, first_name: "Maya", email: "maya@example.com" }, { id: 22, first_name: "Leo", last_name: "Park", email: "leo@example.com" }], errors: {} });
    const r = await call("add_friends", { friends: [{ email: "maya@example.com", first_name: "Maya" }, { email: "leo@example.com", first_name: "Leo", last_name: "Park" }] });
    expect(posts[0].form).toEqual({
      users__0__email: "maya@example.com", users__0__first_name: "Maya",
      users__1__email: "leo@example.com", users__1__first_name: "Leo", users__1__last_name: "Park",
    });
    expect(r.data).toEqual({ added: [{ user_id: 21, name: "Maya", email: "maya@example.com" }, { user_id: 22, name: "Leo Park", email: "leo@example.com" }] });
  });

  it("rejects an empty list or a bad email without calling Splitwise", async () => {
    expect((await call("add_friends", { friends: [] })).isError).toBe(true);
    expect((await call("add_friends", { friends: [{ email: "nope", first_name: "X" }] })).isError).toBe(true);
    expect(posts).toEqual([]);
  });

  it("surfaces Splitwise errors from create_friends", async () => {
    routes["/create_friends"] = () => ({ users: [], errors: { base: ["Invalid email"] } });
    const r = await call("add_friends", { friends: [{ email: "a@example.com", first_name: "A" }] });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/Invalid email.*check with find_person/);
  });

  it("removes a friend by user_id", async () => {
    routes["/delete_friend/21"] = () => ({ success: true, errors: {} });
    expect((await call("remove_friend", { user_id: 21 })).data).toEqual({ user_id: 21, removed: true });
    expect(posts.map((p) => p.path)).toEqual(["/delete_friend/21"]);
  });

  it("reports Splitwise refusing to remove a friend", async () => {
    routes["/delete_friend/21"] = () => ({ success: false, errors: {} });
    const r = await call("remove_friend", { user_id: 21 });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/success: false/);
  });
});
