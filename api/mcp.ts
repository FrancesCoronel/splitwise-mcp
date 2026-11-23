// Splitwise MCP server (read-only) for Claude, hosted as a Vercel Function.
// Auth: requests must carry ?key=<MCP_ACCESS_KEY> (or Authorization: Bearer <MCP_ACCESS_KEY>).
// Splitwise is called with SPLITWISE_API_KEY from https://secure.splitwise.com/apps

import { timingSafeEqual } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";

const SW_BASE = "https://secure.splitwise.com/api/v3.0";

type Money = { currency_code: string; amount: string };

async function sw<T = any>(path: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
  const key = process.env.SPLITWISE_API_KEY;
  if (!key) throw new Error("SPLITWISE_API_KEY is not set on the server.");
  const url = new URL(SW_BASE + path);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
  const res = await fetch(url, { headers: { Authorization: `Bearer ${key}`, Accept: "application/json" } });
  if (!res.ok) {
    const body = (await res.text()).slice(0, 300);
    throw new Error(`Splitwise ${res.status} on ${path}: ${body}`);
  }
  return res.json() as Promise<T>;
}

const fullName = (u: any) => [u?.first_name, u?.last_name].filter(Boolean).join(" ").trim() || `user ${u?.id}`;
const num = (s: string | number | null | undefined) => Math.round(Number(s ?? 0) * 100) / 100;
const json = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] });
const fail = (e: unknown) => ({ isError: true, content: [{ type: "text" as const, text: (e as Error).message }] });
const RO = { readOnlyHint: true, openWorldHint: true } as const;

function addTotals(acc: Record<string, number>, list: Money[]) {
  for (const b of list ?? []) acc[b.currency_code] = num((acc[b.currency_code] ?? 0) + Number(b.amount));
}

function buildServer() {
  const server = new McpServer({ name: "splitwise", version: "1.0.0" });

  server.registerTool(
    "whoami",
    { title: "Current Splitwise user", description: "The Splitwise account this server reads from (id, name, email, default currency).", inputSchema: {}, annotations: RO },
    async () => {
      try {
        const { user } = await sw("/get_current_user");
        return json({ id: user.id, name: fullName(user), email: user.email, default_currency: user.default_currency });
      } catch (e) { return fail(e); }
    },
  );

  server.registerTool(
    "get_balances",
    {
      title: "Who owes me / who I owe",
      description:
        "Net balance with every Splitwise friend, split into people who owe me and people I owe, with per-currency totals and a per-group breakdown. Positive amount = they owe me.",
      inputSchema: { include_settled: z.boolean().optional().describe("Also list friends whose balance is zero (default false).") },
      annotations: RO,
    },
    async ({ include_settled }) => {
      try {
        const [{ friends }, { groups }] = await Promise.all([sw("/get_friends"), sw("/get_groups")]);
        const groupName = new Map<number, string>(groups.map((g: any) => [g.id, g.id === 0 ? "Non-group expenses" : g.name]));
        const owesMe: any[] = [], iOwe: any[] = [], settled: string[] = [];
        const totalOwedToMe: Record<string, number> = {}, totalIOwe: Record<string, number> = {};

        for (const f of friends) {
          const bal: Money[] = (f.balance ?? []).filter((b: Money) => num(b.amount) !== 0);
          if (!bal.length) { settled.push(fullName(f)); continue; }
          const row = {
            friend_id: f.id,
            name: fullName(f),
            email: f.email,
            balance: bal.map((b) => ({ currency: b.currency_code, amount: num(b.amount) })),
            by_group: (f.groups ?? [])
              .flatMap((g: any) => (g.balance ?? []).filter((b: Money) => num(b.amount) !== 0).map((b: Money) => ({
                group_id: g.group_id, group: groupName.get(g.group_id) ?? `group ${g.group_id}`, currency: b.currency_code, amount: num(b.amount),
              }))),
            last_activity: f.updated_at,
          };
          const pos = bal.filter((b) => Number(b.amount) > 0), neg = bal.filter((b) => Number(b.amount) < 0);
          if (pos.length) { owesMe.push(row); addTotals(totalOwedToMe, pos); }
          if (neg.length) { iOwe.push(row); addTotals(totalIOwe, neg); }
        }
        const byAmt = (a: any, b: any) => Math.abs(b.balance[0].amount) - Math.abs(a.balance[0].amount);
        owesMe.sort(byAmt); iOwe.sort(byAmt);
        return json({
          total_owed_to_me: totalOwedToMe,
          total_i_owe: totalIOwe,
          owes_me: owesMe,
          i_owe: iOwe,
          ...(include_settled ? { settled_up: settled } : { settled_up_count: settled.length }),
        });
      } catch (e) { return fail(e); }
    },
  );

  server.registerTool(
    "list_groups",
    {
      title: "Splitwise groups",
      description: "All groups with my net balance in each and the simplified debts that involve me.",
      inputSchema: {},
      annotations: RO,
    },
    async () => {
      try {
        const [{ user }, { groups }] = await Promise.all([sw("/get_current_user"), sw("/get_groups")]);
        const out = groups.map((g: any) => {
          const names = new Map<number, string>((g.members ?? []).map((m: any) => [m.id, fullName(m)]));
          const me = (g.members ?? []).find((m: any) => m.id === user.id);
          const debts = (g.simplified_debts?.length ? g.simplified_debts : g.original_debts ?? [])
            .filter((d: any) => d.from === user.id || d.to === user.id)
            .map((d: any) => d.to === user.id
              ? { direction: "owes_me", person: names.get(d.from) ?? d.from, amount: num(d.amount), currency: d.currency_code }
              : { direction: "i_owe", person: names.get(d.to) ?? d.to, amount: num(d.amount), currency: d.currency_code });
          return {
            group_id: g.id,
            name: g.id === 0 ? "Non-group expenses" : g.name,
            members: (g.members ?? []).map((m: any) => fullName(m)),
            my_balance: (me?.balance ?? []).filter((b: Money) => num(b.amount) !== 0).map((b: Money) => ({ currency: b.currency_code, amount: num(b.amount) })),
            debts_involving_me: debts,
            updated_at: g.updated_at,
          };
        });
        return json(out);
      } catch (e) { return fail(e); }
    },
  );

  server.registerTool(
    "list_expenses",
    {
      title: "Splitwise expenses",
      description:
        "Expenses and payments, newest first. Filter by date range, friend or group. my_share is what I owe for the item, i_paid is what I paid; net_for_me > 0 means others owe me for it.",
      inputSchema: {
        dated_after: z.string().optional().describe("ISO date, e.g. 2026-01-01"),
        dated_before: z.string().optional().describe("ISO date"),
        friend_id: z.number().int().optional().describe("Only expenses shared with this friend (ids from get_balances)"),
        group_id: z.number().int().optional().describe("Only expenses in this group (ids from list_groups; 0 = non-group)"),
        limit: z.number().int().min(1).max(200).optional().describe("Default 50"),
        offset: z.number().int().min(0).optional(),
        include_payments: z.boolean().optional().describe("Include settle-up payments (default true)"),
      },
      annotations: RO,
    },
    async (a) => {
      try {
        const [{ user }, { expenses }] = await Promise.all([
          sw("/get_current_user"),
          sw("/get_expenses", {
            dated_after: a.dated_after, dated_before: a.dated_before, friend_id: a.friend_id, group_id: a.group_id,
            limit: a.limit ?? 50, offset: a.offset ?? 0,
          }),
        ]);
        const rows = expenses
          .filter((x: any) => !x.deleted_at && (a.include_payments !== false || !x.payment))
          .map((x: any) => {
            const mine = (x.users ?? []).find((u: any) => u.user_id === user.id);
            return {
              id: x.id,
              date: x.date?.slice(0, 10),
              description: x.description,
              cost: num(x.cost),
              currency: x.currency_code,
              payment: x.payment,
              category: x.category?.name,
              group_id: x.group_id ?? 0,
              paid_by: (x.users ?? []).filter((u: any) => num(u.paid_share) > 0).map((u: any) => fullName(u.user)),
              my_share: num(mine?.owed_share),
              i_paid: num(mine?.paid_share),
              net_for_me: num(mine?.net_balance),
              people: (x.users ?? []).map((u: any) => fullName(u.user)),
            };
          });
        return json({ count: rows.length, next_offset: expenses.length === (a.limit ?? 50) ? (a.offset ?? 0) + (a.limit ?? 50) : null, expenses: rows });
      } catch (e) { return fail(e); }
    },
  );

  server.registerTool(
    "get_expense",
    {
      title: "Expense details",
      description: "Full details of one expense: who paid, each person's share, notes, receipt link, repayments.",
      inputSchema: { id: z.number().int() },
      annotations: RO,
    },
    async ({ id }) => {
      try {
        const { expense: x } = await sw(`/get_expense/${id}`);
        return json({
          id: x.id, date: x.date, description: x.description, details: x.details, cost: num(x.cost), currency: x.currency_code,
          payment: x.payment, category: x.category?.name, group_id: x.group_id, repeats: x.repeat_interval,
          receipt: x.receipt?.original ?? null, created_by: fullName(x.created_by), deleted: Boolean(x.deleted_at),
          shares: (x.users ?? []).map((u: any) => ({ name: fullName(u.user), paid: num(u.paid_share), owes: num(u.owed_share), net: num(u.net_balance) })),
          repayments: (x.repayments ?? []).map((r: any) => ({ from: r.from, to: r.to, amount: num(r.amount) })),
        });
      } catch (e) { return fail(e); }
    },
  );

  return server;
}

function authorized(req: Request): boolean {
  const expected = process.env.MCP_ACCESS_KEY;
  if (!expected) return false;
  const url = new URL(req.url);
  const bearer = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  const given = url.searchParams.get("key") ?? bearer ?? "";
  const a = Buffer.from(given), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function handle(req: Request): Promise<Response> {
  if (!authorized(req)) return new Response("Unauthorized", { status: 401 });
  // Stateless: a fresh server + transport per request (fits serverless).
  const server = buildServer();
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(req);
}

export const POST = handle;
export const GET = handle;
export const DELETE = handle;
