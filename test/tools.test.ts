// Calls the write tools through a real MCP client, with fetch mocked: nothing reaches Splitwise.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildServer } from "../api/mcp.js";

const ME = { id: 1, first_name: "Me", email: "me@example.com", default_currency: "USD" };
const user = (id: number, first_name: string) => ({ id, first_name });

type Call = { method: string; path: string; form: Record<string, string> };
let calls: Call[];
let routes: Record<string, (form: Record<string, string>) => { status?: number; body: unknown }>;

const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
  const url = new URL(String(input));
  const method = init?.method ?? "GET";
  const path = url.pathname.replace("/api/v3.0", "");
  const form = init?.body instanceof URLSearchParams ? Object.fromEntries(init.body) : {};
  calls.push({ method, path, form });
  const route = routes[`${method} ${path}`];
  if (!route) throw new Error(`Unexpected request in test: ${method} ${url}`);
  const { status = 200, body } = route(form);
  return new Response(JSON.stringify(body), { status });
});

/** Echoes the posted form back as a Splitwise expense, like the real API does on success. */
function echoExpense(id: number, form: Record<string, string>) {
  const users: any[] = [];
  for (let i = 0; form[`users__${i}__user_id`]; i++) {
    const uid = Number(form[`users__${i}__user_id`]);
    const paid = form[`users__${i}__paid_share`], owed = form[`users__${i}__owed_share`];
    users.push({
      user_id: uid, user: uid === 1 ? ME : user(uid, `User${uid}`), paid_share: paid, owed_share: owed,
      net_balance: (Number(paid) - Number(owed)).toFixed(2),
    });
  }
  return {
    expenses: [{
      id, date: form.date ?? "2026-12-06T12:00:00Z", description: form.description, cost: form.cost, currency_code: form.currency_code,
      payment: form.payment === "true", category: { name: "General" }, group_id: Number(form.group_id) || null, users,
      repeat_interval: form.repeat_interval ?? "never",
      next_repeat: form.repeat_interval && form.repeat_interval !== "never" ? "2027-01-05T13:00:00Z" : null,
    }],
    errors: {},
  };
}

async function connect() {
  const server = buildServer();
  const client = new Client({ name: "test", version: "0.0.0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

async function call(name: string, args: Record<string, unknown>) {
  const client = await connect();
  const res: any = await client.callTool({ name, arguments: args });
  const text = res.content[0].text as string;
  return { isError: Boolean(res.isError), text, data: res.isError ? undefined : JSON.parse(text) };
}

const posts = () => calls.filter((c) => c.method === "POST");

beforeEach(() => {
  process.env.SPLITWISE_API_KEY = "test-key";
  process.env.SPLITWISE_ALLOW_WRITES = "true";
  calls = [];
  routes = { "GET /get_current_user": () => ({ body: { user: ME } }) };
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.SPLITWISE_ALLOW_WRITES;
});

describe("tool registration", () => {
  it("lists the write tools with the right annotations", async () => {
    const { tools } = await (await connect()).listTools();
    const by = Object.fromEntries(tools.map((t) => [t.name, t.annotations]));
    expect(by.create_expense).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: false });
    expect(by.create_payment).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: false });
    expect(by.update_expense).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    expect(by.delete_expense).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    expect(by.list_expenses).toMatchObject({ readOnlyHint: true });
  });
});

describe("create_expense", () => {
  it("posts an explicit split as flat users__N__ params and returns the normalized expense", async () => {
    routes["POST /create_expense"] = (f) => ({ body: echoExpense(101, f) });
    const r = await call("create_expense", {
      cost: "90", description: "Dinner", date: "2026-12-05", details: "Birthday",
      users: [
        { user_id: 1, paid_share: "90", owed_share: "30" },
        { user_id: 2, paid_share: "0", owed_share: "30" },
        { user_id: 3, paid_share: "0", owed_share: "30" },
      ],
    });
    expect(r.isError).toBe(false);
    expect(posts()[0].form).toEqual({
      cost: "90.00", description: "Dinner", date: "2026-12-05", details: "Birthday", currency_code: "USD", group_id: "0",
      users__0__user_id: "1", users__0__paid_share: "90.00", users__0__owed_share: "30.00",
      users__1__user_id: "2", users__1__paid_share: "0.00", users__1__owed_share: "30.00",
      users__2__user_id: "3", users__2__paid_share: "0.00", users__2__owed_share: "30.00",
    });
    expect(r.data).toEqual({
      id: 101, date: "2026-12-05", description: "Dinner", cost: 90, currency: "USD", payment: false, category: "General",
      group_id: 0, paid_by: ["Me"], my_share: 30, i_paid: 90, net_for_me: 60, people: ["Me", "User2", "User3"],
    });
  });

  it("supports split_equally with a group", async () => {
    routes["POST /create_expense"] = (f) => ({ body: { expenses: [{ id: 5, cost: f.cost, group_id: 77, users: [] }], errors: {} } });
    const r = await call("create_expense", { cost: "60.00", description: "Groceries", group_id: 77, split_equally: true, currency_code: "EUR" });
    expect(r.isError).toBe(false);
    expect(posts()[0].form).toEqual({ cost: "60.00", description: "Groceries", currency_code: "EUR", group_id: "77", split_equally: "true" });
  });

  it("refuses shares that don't add up, without calling Splitwise", async () => {
    const r = await call("create_expense", {
      cost: "90.00", description: "Dinner",
      users: [{ user_id: 1, paid_share: "90.00", owed_share: "45.00" }, { user_id: 2, paid_share: "0.00", owed_share: "40.00" }],
    });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/owed shares add up to 85.00/);
    expect(calls).toEqual([]);
  });

  it("requires exactly one split mode, and a group for split_equally", async () => {
    expect((await call("create_expense", { cost: "10", description: "x" })).text).toMatch(/Say how to split/);
    expect((await call("create_expense", { cost: "10", description: "x", split_equally: true })).text).toMatch(/needs a group_id/);
    expect(
      (await call("create_expense", {
        cost: "10", description: "x", group_id: 3, split_equally: true, users: [{ user_id: 1, paid_share: "10", owed_share: "10" }],
      })).text,
    ).toMatch(/not both/);
    expect((await call("create_expense", { cost: "-1", description: "x", group_id: 3, split_equally: true })).text).toMatch(/cost must be a positive/);
    expect(calls).toEqual([]);
  });

  it("returns a tool error when Splitwise answers 200 with errors", async () => {
    routes["POST /create_expense"] = () => ({ body: { expenses: [], errors: { base: ["You are not a member of group 77"] } } });
    const r = await call("create_expense", { cost: "10", description: "x", group_id: 77, split_equally: true });
    expect(r.isError).toBe(true);
    expect(r.text).toBe("Splitwise rejected /create_expense: You are not a member of group 77");
  });

  it("returns a tool error when Splitwise returns no expense and no errors", async () => {
    routes["POST /create_expense"] = () => ({ body: { expenses: [], errors: {} } });
    const r = await call("create_expense", { cost: "10", description: "x", group_id: 77, split_equally: true });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/returned no expense/);
  });
});

describe("repeating expenses", () => {
  const rent = {
    cost: "3200", description: "Rent", group_id: 77,
    users: [{ user_id: 1, paid_share: "3200", owed_share: "1600" }, { user_id: 2, paid_share: "0", owed_share: "1600" }],
  };

  it("sends repeat_interval and reports the schedule back", async () => {
    routes["POST /create_expense"] = (f) => ({ body: echoExpense(301, f) });
    const r = await call("create_expense", { ...rent, repeat_interval: "monthly" });
    expect(r.isError).toBe(false);
    expect(posts()[0].form).toMatchObject({ repeat_interval: "monthly", cost: "3200.00" });
    expect(r.data).toMatchObject({ id: 301, repeat_interval: "monthly", next_repeat: "2027-01-05" });
  });

  it("leaves one-off expenses unchanged (no repeat fields sent or returned)", async () => {
    routes["POST /create_expense"] = (f) => ({ body: echoExpense(302, f) });
    const r = await call("create_expense", rent);
    expect(posts()[0].form).not.toHaveProperty("repeat_interval");
    expect(r.data).not.toHaveProperty("repeat_interval");
    expect(r.data).not.toHaveProperty("next_repeat");
  });

  it.each(["weekly", "fortnightly", "yearly"])("accepts %s", async (interval) => {
    routes["POST /create_expense"] = (f) => ({ body: echoExpense(303, f) });
    const r = await call("create_expense", { ...rent, repeat_interval: interval });
    expect(r.isError).toBe(false);
    expect(posts()[0].form.repeat_interval).toBe(interval);
  });

  it("rejects values Splitwise doesn't support, without calling Splitwise", async () => {
    const r = await call("create_expense", { ...rent, repeat_interval: "daily" });
    expect(r.isError).toBe(true);
    expect(posts()).toEqual([]);
  });

  it("can change or stop repeating on update", async () => {
    routes["POST /update_expense/301"] = (f) => ({ body: echoExpense(301, { ...f, cost: "3200.00" }) });
    const stop = await call("update_expense", { id: 301, repeat_interval: "never" });
    expect(stop.isError).toBe(false);
    expect(posts()[0].form).toEqual({ repeat_interval: "never" });
    expect(stop.data).not.toHaveProperty("repeat_interval");
    const weekly = await call("update_expense", { id: 301, repeat_interval: "weekly" });
    expect(posts()[1].form).toEqual({ repeat_interval: "weekly" });
    expect(weekly.data).toMatchObject({ repeat_interval: "weekly" });
  });
});

describe("create_payment", () => {
  it("defaults the payer to the current user and sets payment shares", async () => {
    routes["POST /create_expense"] = (f) => ({ body: echoExpense(202, f) });
    const r = await call("create_payment", { to_user_id: 2, amount: "40" });
    expect(r.isError).toBe(false);
    expect(posts()[0].form).toEqual({
      payment: "true", cost: "40.00", description: "Payment", currency_code: "USD", group_id: "0",
      users__0__user_id: "1", users__0__paid_share: "40.00", users__0__owed_share: "0.00",
      users__1__user_id: "2", users__1__paid_share: "0.00", users__1__owed_share: "40.00",
    });
    expect(r.data).toMatchObject({ id: 202, payment: true, cost: 40, i_paid: 40, my_share: 0, net_for_me: 40 });
  });

  it("records a friend paying me back", async () => {
    routes["POST /create_expense"] = (f) => ({ body: echoExpense(203, f) });
    const r = await call("create_payment", { from_user_id: 2, to_user_id: 1, amount: "12.5", description: "Venmo", group_id: 9, date: "2026-12-01" });
    expect(r.isError).toBe(false);
    expect(posts()[0].form).toMatchObject({
      description: "Venmo", group_id: "9", date: "2026-12-01",
      users__0__user_id: "2", users__0__paid_share: "12.50", users__0__owed_share: "0.00",
      users__1__user_id: "1", users__1__paid_share: "0.00", users__1__owed_share: "12.50",
    });
    expect(r.data).toMatchObject({ my_share: 12.5, i_paid: 0, net_for_me: -12.5 });
  });

  it("refuses paying yourself", async () => {
    const r = await call("create_payment", { to_user_id: 1, amount: "10" });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/must be different/);
    expect(posts()).toEqual([]);
  });

  it("surfaces Splitwise errors", async () => {
    routes["POST /create_expense"] = () => ({ body: { expenses: [], errors: { base: ["Payment must involve exactly two users"] } } });
    const r = await call("create_payment", { to_user_id: 2, amount: "10" });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/Payment must involve exactly two users/);
  });
});

describe("update_expense", () => {
  it("sends only the fields provided", async () => {
    routes["POST /update_expense/55"] = () => ({ body: { expenses: [{ id: 55, description: "Brunch", cost: "20.0", users: [] }], errors: {} } });
    const r = await call("update_expense", { id: 55, description: "Brunch" });
    expect(r.isError).toBe(false);
    expect(posts()[0].form).toEqual({ description: "Brunch" });
    expect(r.data).toMatchObject({ id: 55, description: "Brunch", cost: 20 });
  });

  it("validates a new split against the current cost when cost isn't given", async () => {
    routes["GET /get_expense/55"] = () => ({ body: { expense: { id: 55, cost: "50.0" } } });
    const bad = await call("update_expense", {
      id: 55, users: [{ user_id: 1, paid_share: "40", owed_share: "25" }, { user_id: 2, paid_share: "0", owed_share: "25" }],
    });
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/cost 50.00: paid shares add up to 40.00/);
    expect(posts()).toEqual([]);

    routes["POST /update_expense/55"] = (f) => ({ body: echoExpense(55, { ...f, cost: "50.00" }) });
    const ok = await call("update_expense", {
      id: 55, users: [{ user_id: 1, paid_share: "50", owed_share: "25" }, { user_id: 2, paid_share: "0", owed_share: "25" }],
    });
    expect(ok.isError).toBe(false);
    expect(posts()[0].form).toEqual({
      users__0__user_id: "1", users__0__paid_share: "50.00", users__0__owed_share: "25.00",
      users__1__user_id: "2", users__1__paid_share: "0.00", users__1__owed_share: "25.00",
    });
  });

  it("validates a new split against a new cost", async () => {
    const r = await call("update_expense", { id: 55, cost: "80", users: [{ user_id: 1, paid_share: "80", owed_share: "70" }] });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/owed shares add up to 70.00/);
    expect(calls).toEqual([]);
  });

  it("refuses an empty update", async () => {
    const r = await call("update_expense", { id: 55 });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/Nothing to update/);
    expect(calls).toEqual([]);
  });

  it("surfaces Splitwise errors", async () => {
    routes["POST /update_expense/55"] = () => ({ body: { expenses: [], errors: { cost: ["must be greater than 0"] } } });
    const r = await call("update_expense", { id: 55, description: "x" });
    expect(r.isError).toBe(true);
    expect(r.text).toBe("Splitwise rejected /update_expense/55: cost: must be greater than 0");
  });
});

describe("delete_expense", () => {
  it("deletes and confirms", async () => {
    routes["POST /delete_expense/77"] = () => ({ body: { success: true } });
    const r = await call("delete_expense", { id: 77 });
    expect(r).toMatchObject({ isError: false, data: { id: 77, deleted: true } });
    expect(posts()).toEqual([{ method: "POST", path: "/delete_expense/77", form: {} }]);
  });

  it("treats success: false with errors as a tool error", async () => {
    routes["POST /delete_expense/77"] = () => ({ body: { success: false, errors: { base: ["Expense not found"] } } });
    const r = await call("delete_expense", { id: 77 });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/Expense not found/);
  });

  it("treats a 404 as a tool error", async () => {
    routes["POST /delete_expense/77"] = () => ({ status: 404, body: { errors: { base: ["Invalid API Request: record not found"] } } });
    const r = await call("delete_expense", { id: 77 });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/record not found/);
  });
});
