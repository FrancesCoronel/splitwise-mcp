// Splitwise MCP server for Claude (read + write), hosted as a Vercel Function.
// Auth: requests must carry ?key=<MCP_ACCESS_KEY> (or Authorization: Bearer <MCP_ACCESS_KEY>).
// MCP_ACCESS_KEY must be at least 32 characters, or every request is refused.
// Write tools are only registered when SPLITWISE_ALLOW_WRITES is "true" (or "1"/"yes").
// Splitwise is called with SPLITWISE_API_KEY from https://secure.splitwise.com/apps (it acts as you: read and write).

import { timingSafeEqual } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import {
  REPEAT_INTERVALS, audit, changedFields, firstExpense, flattenUsers, fullName, money, normalizeExpense, num, paymentShares, sw, swPost, validateShares, type Money, type Share,
} from "../lib/splitwise.js";

const json = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] });
const fail = (e: unknown) => ({ isError: true, content: [{ type: "text" as const, text: (e as Error).message }] });
export const MIN_ACCESS_KEY_LENGTH = 32;
export const writesEnabled = () => /^(1|true|yes)$/i.test(process.env.SPLITWISE_ALLOW_WRITES?.trim() ?? "");

const RO = { readOnlyHint: true, openWorldHint: true } as const;
const CREATE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true } as const;
const CHANGE = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true } as const;

const usersSchema = z
  .array(z.object({
    user_id: z.number().int().describe("Splitwise user id (yours from whoami; friends' from find_person, get_balances or list_groups)"),
    paid_share: z.string().describe('How much this person paid, e.g. "60.00" ("0.00" if nothing)'),
    owed_share: z.string().describe('How much of the cost this person is responsible for, e.g. "30.00"'),
  }))
  .min(1)
  .max(100);

function addTotals(acc: Record<string, number>, list: Money[]) {
  for (const b of list ?? []) acc[b.currency_code] = num((acc[b.currency_code] ?? 0) + Number(b.amount));
}

/** Icons for clients that show serverInfo.icons. The files live in public/, which Vercel serves without the access key. */
const icons = (origin: string) => [
  { src: `${origin}/icon.png`, mimeType: "image/png", sizes: ["512x512"] },
  { src: `${origin}/icon.svg`, mimeType: "image/svg+xml", sizes: ["any"] },
];

export function buildServer(origin?: string) {
  const server = new McpServer({ name: "splitwise", version: "1.4.0", ...(origin ? { icons: icons(origin) } : {}) });

  server.registerTool(
    "whoami",
    { title: "Current Splitwise user", description: "The Splitwise account this server acts as (id, name, email, default currency), and whether write tools are enabled on this server.", inputSchema: {}, annotations: RO },
    async () => {
      try {
        const { user } = await sw("/get_current_user");
        return json({ id: user.id, name: fullName(user), email: user.email, default_currency: user.default_currency, writes_enabled: writesEnabled() });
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
      description:
        "Groups with my net balance in each and the simplified debts that involve me (people by name, with their user_id). " +
        "Groups where money is owed come first, then the rest by most recent activity. " +
        "Settled groups are included by default because you need their group_id to add new expenses (e.g. a rent group); pass active_only: true to see only groups with money owed.",
      inputSchema: {
        active_only: z.boolean().optional().describe("Only groups where I owe or am owed money (default false)"),
      },
      annotations: RO,
    },
    async ({ active_only }) => {
      try {
        const [{ user }, { groups }, { friends }] = await Promise.all([sw("/get_current_user"), sw("/get_groups"), sw("/get_friends")]);
        // Non-group debts (group 0) list only me as a member, so resolve people from my friends too.
        const people = new Map<number, string>((friends ?? []).map((f: any) => [f.id, fullName(f)]));
        for (const g of groups) for (const m of g.members ?? []) people.set(m.id, fullName(m));
        const who = (id: number) => ({ person: people.get(id) ?? `user ${id}`, user_id: id });
        const out = groups.map((g: any) => {
          const me = (g.members ?? []).find((m: any) => m.id === user.id);
          const debts = (g.simplified_debts?.length ? g.simplified_debts : g.original_debts ?? [])
            .filter((d: any) => d.from === user.id || d.to === user.id)
            .map((d: any) => d.to === user.id
              ? { direction: "owes_me", ...who(d.from), amount: num(d.amount), currency: d.currency_code }
              : { direction: "i_owe", ...who(d.to), amount: num(d.amount), currency: d.currency_code });
          return {
            group_id: g.id,
            name: g.id === 0 ? "Non-group expenses" : g.name,
            members: (g.members ?? []).map((m: any) => fullName(m)),
            my_balance: (me?.balance ?? []).filter((b: Money) => num(b.amount) !== 0).map((b: Money) => ({ currency: b.currency_code, amount: num(b.amount) })),
            debts_involving_me: debts,
            updated_at: g.updated_at,
          };
        });
        const active = (g: any) => g.my_balance.length > 0 || g.debts_involving_me.length > 0;
        const byRecent = (a: any, b: any) => String(b.updated_at ?? "").localeCompare(String(a.updated_at ?? ""));
        const sorted = [...out.filter(active).sort(byRecent), ...out.filter((g: any) => !active(g)).sort(byRecent)];
        return json(active_only ? sorted.filter(active) : sorted);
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
          .map((x: any) => normalizeExpense(x, user.id));
        return json({ count: rows.length, next_offset: expenses.length === (a.limit ?? 50) ? (a.offset ?? 0) + (a.limit ?? 50) : null, expenses: rows });
      } catch (e) { return fail(e); }
    },
  );

  server.registerTool(
    "find_person",
    {
      title: "Find a Splitwise friend",
      description:
        "Look up people by name or email among my Splitwise friends and group members, to get the user_id that create_expense, " +
        "create_payment and the group tools need (e.g. \"pay Jose for this week's walks\" -> find_person \"Jose\" -> create_payment). " +
        "Returns each match's user_id, name, email, my balance with them (positive = they owe me) and the groups we share.",
      inputSchema: { query: z.string().min(1).describe("Part of a first name, last name or email, case-insensitive") },
      annotations: RO,
    },
    async ({ query }) => {
      try {
        const [{ user }, { friends }, { groups }] = await Promise.all([sw("/get_current_user"), sw("/get_friends"), sw("/get_groups")]);
        const q = query.trim().toLowerCase();
        const people = new Map<number, any>();
        for (const f of friends ?? []) people.set(f.id, { ...f, groups: new Set<string>() });
        for (const g of groups ?? []) {
          if (g.id === 0) continue;
          for (const m of g.members ?? []) {
            if (m.id === user.id) continue;
            if (!people.has(m.id)) people.set(m.id, { ...m, balance: [], groups: new Set<string>() });
            people.get(m.id).groups.add(g.name);
          }
        }
        const matches = [...people.values()]
          .filter((p) => [fullName(p), p.email ?? ""].some((t) => t.toLowerCase().includes(q)))
          .map((p) => ({
            user_id: p.id,
            name: fullName(p),
            email: p.email ?? null,
            balance: (p.balance ?? []).filter((b: Money) => num(b.amount) !== 0).map((b: Money) => ({ currency: b.currency_code, amount: num(b.amount) })),
            shared_groups: [...p.groups],
          }))
          .sort((a, b) => a.name.localeCompare(b.name));
        return json({ query, count: matches.length, people: matches });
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

  // ---- Write tools (opt-in via SPLITWISE_ALLOW_WRITES) ----------------------

  if (!writesEnabled()) return server;

  server.registerTool(
    "create_expense",
    {
      title: "Add a Splitwise expense",
      description:
        "Log a NEW shared cost (dinner, rent, groceries, a trip booking) in Splitwise. Not for settling up: when someone pays back money they owe, use create_payment instead. " +
        "Split it one of two ways: split_equally: true with a group_id (you paid, the cost is split evenly across every member of that group), " +
        "or a users array giving each person's paid_share and owed_share; the paid shares must add up to cost, and so must the owed shares. " +
        "Example: I paid 90.00 for three people -> users [{me, paid 90.00, owed 30.00}, {A, paid 0.00, owed 30.00}, {B, paid 0.00, owed 30.00}]. " +
        "For a bill that comes back on a schedule (rent, a weekly dog walker, a subscription), set repeat_interval and Splitwise adds it again automatically. " +
        "Returns the created expense.",
      inputSchema: {
        cost: z.string().describe('Total cost with up to 2 decimals, e.g. "90.00"'),
        description: z.string().min(1).describe('Short label shown in Splitwise, e.g. "Dinner at Nopa"'),
        date: z.string().optional().describe("When it happened, ISO date or datetime (default: now)"),
        currency_code: z.string().length(3).optional().describe("Default USD"),
        group_id: z.number().int().optional().describe("Group to put it in (ids from list_groups). Default 0 = non-group expense"),
        category_id: z.number().int().optional().describe("Splitwise category id (optional; Splitwise picks General if omitted)"),
        details: z.string().optional().describe("Notes attached to the expense"),
        split_equally: z.boolean().optional().describe("true = split evenly across all members of group_id, with you as payer. Needs group_id; don't combine with users"),
        users: usersSchema.optional().describe("Explicit split: one entry per person involved. Don't combine with split_equally"),
        repeat_interval: z.enum(REPEAT_INTERVALS).optional()
          .describe('How often Splitwise re-adds this expense: "weekly", "fortnightly" (every 2 weeks), "monthly" or "yearly". Default "never" (one-off)'),
      },
      annotations: CREATE,
    },
    async (a) => {
      try {
        const cost = money(a.cost, "cost");
        const groupId = a.group_id ?? 0;
        if (a.split_equally && a.users) throw new Error("Use either split_equally or users, not both.");
        if (!a.split_equally && !a.users) throw new Error("Say how to split the cost: split_equally: true with a group_id, or a users array of paid/owed shares.");
        if (a.split_equally && groupId === 0) throw new Error("split_equally needs a group_id (ids from list_groups). For a non-group expense, pass a users array instead.");
        if (a.users) validateShares(cost, a.users);
        const path = "/create_expense";
        const [{ user }, res] = await Promise.all([
          sw("/get_current_user"),
          swPost(path, {
            cost, description: a.description, date: a.date, currency_code: a.currency_code ?? "USD", group_id: groupId,
            category_id: a.category_id, details: a.details, repeat_interval: a.repeat_interval,
            ...(a.split_equally ? { split_equally: true } : flattenUsers(a.users as Share[])),
          }),
        ]);
        const x = firstExpense(res, path);
        audit({ tool: "create_expense", ok: true, expense_id: x.id });
        return json(normalizeExpense(x, user.id));
      } catch (e) { audit({ tool: "create_expense", ok: false, error: (e as Error).message }); return fail(e); }
    },
  );

  server.registerTool(
    "create_payment",
    {
      title: "Record a Splitwise payment (settle up)",
      description:
        "Record that one person PAID another person back, i.e. settle up a debt (\"I sent Alex $40 on Venmo\", \"Sam paid me back for rent\"). " +
        "This reduces what they owe each other; it is not a new shared cost (use create_expense for that). " +
        "from_user_id is who sent the money and defaults to you; to_user_id is who received it. Check get_balances first for the amount owed. " +
        "Returns the recorded payment.",
      inputSchema: {
        to_user_id: z.number().int().describe("Who received the money (friend ids from get_balances; yours from whoami)"),
        amount: z.string().describe('Amount paid, up to 2 decimals, e.g. "40.00"'),
        from_user_id: z.number().int().optional().describe("Who sent the money. Default: you (the current Splitwise user)"),
        date: z.string().optional().describe("When it was paid, ISO date or datetime (default: now)"),
        currency_code: z.string().length(3).optional().describe("Default USD"),
        description: z.string().min(1).optional().describe('Default "Payment"'),
        group_id: z.number().int().optional().describe("Settle up within this group (ids from list_groups). Default 0 = non-group"),
      },
      annotations: CREATE,
    },
    async (a) => {
      try {
        const amount = money(a.amount, "amount");
        const { user } = await sw("/get_current_user");
        const shares = paymentShares(a.from_user_id ?? user.id, a.to_user_id, amount);
        const path = "/create_expense";
        const res = await swPost(path, {
          payment: true, cost: amount, description: a.description ?? "Payment", date: a.date,
          currency_code: a.currency_code ?? "USD", group_id: a.group_id ?? 0, ...flattenUsers(shares),
        });
        const x = firstExpense(res, path);
        audit({ tool: "create_payment", ok: true, expense_id: x.id });
        return json(normalizeExpense(x, user.id));
      } catch (e) { audit({ tool: "create_payment", ok: false, error: (e as Error).message }); return fail(e); }
    },
  );

  server.registerTool(
    "update_expense",
    {
      title: "Edit a Splitwise expense",
      description:
        "Change an existing expense or payment (ids from list_expenses). Only the fields you pass are changed. " +
        "Passing users REPLACES the whole split: list everyone involved, with paid shares and owed shares each adding up to the cost " +
        "(the new cost if you pass one, otherwise the current cost). repeat_interval changes how often it repeats; \"never\" turns repeating off. Returns the updated expense.",
      inputSchema: {
        id: z.number().int().describe("Expense id"),
        cost: z.string().optional().describe('New total, up to 2 decimals, e.g. "95.50"'),
        description: z.string().min(1).optional(),
        date: z.string().optional().describe("ISO date or datetime"),
        currency_code: z.string().length(3).optional(),
        group_id: z.number().int().optional().describe("Move to this group (0 = non-group)"),
        category_id: z.number().int().optional(),
        details: z.string().optional().describe("Notes (replaces the existing notes)"),
        split_equally: z.boolean().optional().describe("true = re-split evenly across the group's members. Don't combine with users"),
        users: usersSchema.optional().describe("New split, replacing all existing shares"),
        repeat_interval: z.enum(REPEAT_INTERVALS).optional()
          .describe('"weekly", "fortnightly", "monthly" or "yearly" to repeat; "never" to stop repeating'),
      },
      annotations: CHANGE,
    },
    async ({ id, users, split_equally, ...fields }) => {
      try {
        if (split_equally && users) throw new Error("Use either split_equally or users, not both.");
        const cost = fields.cost !== undefined ? money(fields.cost, "cost") : undefined;
        const params: Record<string, string | number | boolean | undefined> = { ...fields, cost };
        for (const k of Object.keys(params)) if (params[k] === undefined) delete params[k];
        if (split_equally) params.split_equally = true;
        if (users) {
          const target = cost ?? money(String((await sw(`/get_expense/${id}`)).expense.cost), "current cost");
          validateShares(target, users);
          Object.assign(params, flattenUsers(users));
        }
        if (!Object.keys(params).length) throw new Error("Nothing to update: pass at least one field to change.");
        const path = `/update_expense/${id}`;
        const [{ user }, res] = await Promise.all([sw("/get_current_user"), swPost(path, params)]);
        const x = firstExpense(res, path);
        audit({ tool: "update_expense", ok: true, expense_id: x.id, fields: changedFields(params) });
        return json(normalizeExpense(x, user.id));
      } catch (e) { audit({ tool: "update_expense", ok: false, expense_id: id, error: (e as Error).message }); return fail(e); }
    },
  );

  server.registerTool(
    "delete_expense",
    {
      title: "Delete a Splitwise expense",
      description:
        "Delete an expense or payment by id (ids from list_expenses), removing it from everyone's balances. " +
        "Confirm with the user before calling. Splitwise keeps deleted items, so they can be restored from the Splitwise website.",
      inputSchema: { id: z.number().int().describe("Expense id") },
      annotations: CHANGE,
    },
    async ({ id }) => {
      try {
        await swPost(`/delete_expense/${id}`);
        audit({ tool: "delete_expense", ok: true, expense_id: id });
        return json({ id, deleted: true });
      } catch (e) { audit({ tool: "delete_expense", ok: false, expense_id: id, error: (e as Error).message }); return fail(e); }
    },
  );

  // ---- Group and friend management (also opt-in via SPLITWISE_ALLOW_WRITES) ----

  const personSchema = z
    .object({
      user_id: z.number().int().optional().describe("An existing Splitwise user (ids from list_groups, get_balances or find_person)"),
      email: z.string().email().optional().describe("Invite someone by email instead (Splitwise emails them an invite)"),
      first_name: z.string().min(1).optional().describe("Needed with email"),
      last_name: z.string().optional(),
    })
    .refine((p) => p.user_id !== undefined || (p.email && p.first_name), { message: "Give a user_id, or an email with a first_name" });

  const personParams = (prefix: string, p: { user_id?: number; email?: string; first_name?: string; last_name?: string }) =>
    p.user_id !== undefined
      ? { [`${prefix}user_id`]: p.user_id }
      : { [`${prefix}email`]: p.email, [`${prefix}first_name`]: p.first_name, [`${prefix}last_name`]: p.last_name };

  const groupOut = (g: any) => ({
    group_id: g.id,
    name: g.name,
    type: g.group_type ?? null,
    members: (g.members ?? []).map((m: any) => ({ user_id: m.id, name: fullName(m) })),
  });

  server.registerTool(
    "create_group",
    {
      title: "Create a Splitwise group",
      description:
        "Create a new group (an apartment, a trip, a household) and optionally add people to it. You are added automatically. " +
        "Adding someone by email makes Splitwise send them an invite, so confirm with the user first. Returns the group with its group_id.",
      inputSchema: {
        name: z.string().min(1).max(100).describe('e.g. "Apartment 3B" or "Puerto Rico trip"'),
        type: z.enum(["apartment", "house", "trip", "other"]).optional().describe("Default other"),
        simplify_debts: z.boolean().optional().describe("Let Splitwise simplify debts in this group (default true)"),
        members: z.array(personSchema).max(50).optional().describe("People to add besides you"),
      },
      annotations: CREATE,
    },
    async ({ name, type, simplify_debts, members }) => {
      try {
        const params: Record<string, string | number | boolean | undefined> = {
          name, group_type: type ?? "other", simplify_by_default: simplify_debts ?? true,
        };
        (members ?? []).forEach((m, i) => Object.assign(params, personParams(`users__${i}__`, m)));
        const res = await swPost("/create_group", params);
        if (!res.group) throw new Error("Splitwise returned no group from /create_group.");
        audit({ tool: "create_group", ok: true, group_id: res.group.id });
        return json(groupOut(res.group));
      } catch (e) { audit({ tool: "create_group", ok: false, error: (e as Error).message }); return fail(e); }
    },
  );

  server.registerTool(
    "add_to_group",
    {
      title: "Add someone to a Splitwise group",
      description:
        "Add one person to an existing group (group ids from list_groups), by user_id or by email. " +
        "Adding by email makes Splitwise send them an invite, so confirm with the user first.",
      inputSchema: { group_id: z.number().int().positive(), person: personSchema },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ group_id, person }) => {
      try {
        const res = await swPost("/add_user_to_group", { group_id, ...personParams("", person) });
        const u = res.user ?? {};
        audit({ tool: "add_to_group", ok: true, group_id, user_id: u.id ?? person.user_id });
        return json({ group_id, added: { user_id: u.id ?? person.user_id ?? null, name: u.id ? fullName(u) : person.first_name ?? null } });
      } catch (e) { audit({ tool: "add_to_group", ok: false, group_id, error: (e as Error).message }); return fail(e); }
    },
  );

  server.registerTool(
    "remove_from_group",
    {
      title: "Remove someone from a Splitwise group",
      description:
        "Remove one person from a group. Splitwise refuses if they still have a non-zero balance in that group; settle up first. " +
        "Confirm with the user before calling.",
      inputSchema: { group_id: z.number().int().positive(), user_id: z.number().int() },
      annotations: CHANGE,
    },
    async ({ group_id, user_id }) => {
      try {
        await swPost("/remove_user_from_group", { group_id, user_id });
        audit({ tool: "remove_from_group", ok: true, group_id, user_id });
        return json({ group_id, removed_user_id: user_id });
      } catch (e) { audit({ tool: "remove_from_group", ok: false, group_id, user_id, error: (e as Error).message }); return fail(e); }
    },
  );

  server.registerTool(
    "delete_group",
    {
      title: "Delete a Splitwise group",
      description:
        "Delete a whole group by id (ids from list_groups) for every member. Splitwise says this destroys the group's expenses too. " +
        "Always confirm with the user before calling, naming the group and how many expenses it has. restore_group may bring it back, but don't count on it.",
      inputSchema: { group_id: z.number().int().positive().describe("Group id (from list_groups)") },
      annotations: CHANGE,
    },
    async ({ group_id }) => {
      try {
        await swPost(`/delete_group/${group_id}`);
        audit({ tool: "delete_group", ok: true, group_id });
        return json({ group_id, deleted: true });
      } catch (e) { audit({ tool: "delete_group", ok: false, group_id, error: (e as Error).message }); return fail(e); }
    },
  );

  server.registerTool(
    "restore_group",
    {
      title: "Restore a deleted Splitwise group",
      description:
        "Bring back a group that was deleted (with delete_group or on the Splitwise website), with its expenses. " +
        "Needs the deleted group's id, e.g. from an earlier delete_group result.",
      inputSchema: { group_id: z.number().int().positive().describe("Id of the deleted group") },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ group_id }) => {
      try {
        await swPost(`/undelete_group/${group_id}`);
        audit({ tool: "restore_group", ok: true, group_id });
        return json({ group_id, restored: true });
      } catch (e) { audit({ tool: "restore_group", ok: false, group_id, error: (e as Error).message }); return fail(e); }
    },
  );

  server.registerTool(
    "add_friend",
    {
      title: "Add a Splitwise friend",
      description:
        "Add a friend by email so you can split expenses with them outside a group. " +
        "If they aren't on Splitwise yet, Splitwise emails them an invite, so confirm with the user first. Returns their user_id.",
      inputSchema: {
        email: z.string().email(),
        first_name: z.string().min(1),
        last_name: z.string().optional(),
      },
      annotations: CREATE,
    },
    async ({ email, first_name, last_name }) => {
      try {
        const res = await swPost("/create_friend", { user_email: email, user_first_name: first_name, user_last_name: last_name });
        const f = res.friend;
        if (!f) throw new Error("Splitwise returned no friend from /create_friend.");
        audit({ tool: "add_friend", ok: true, user_id: f.id });
        return json({ user_id: f.id, name: fullName(f), email: f.email ?? email });
      } catch (e) { audit({ tool: "add_friend", ok: false, error: (e as Error).message }); return fail(e); }
    },
  );

  server.registerTool(
    "add_friends",
    {
      title: "Add several Splitwise friends",
      description:
        "Add up to 20 friends in one call, by email. Use add_friend for just one. " +
        "Anyone not on Splitwise yet gets an invite email, so confirm the list with the user first. Returns each friend's user_id.",
      inputSchema: {
        friends: z.array(z.object({
          email: z.string().email(),
          first_name: z.string().min(1),
          last_name: z.string().optional(),
        })).min(1).max(20),
      },
      annotations: CREATE,
    },
    async ({ friends }) => {
      try {
        const params: Record<string, string | undefined> = {};
        friends.forEach((f, i) => Object.assign(params, {
          [`users__${i}__email`]: f.email, [`users__${i}__first_name`]: f.first_name, [`users__${i}__last_name`]: f.last_name,
        }));
        const res = await swPost("/create_friends", params);
        const users: any[] = res.users ?? [];
        if (!users.length) throw new Error("Splitwise returned no friends from /create_friends.");
        audit({ tool: "add_friends", ok: true, user_ids: users.map((u) => u.id) });
        return json({ added: users.map((u) => ({ user_id: u.id, name: fullName(u), email: u.email ?? null })) });
      } catch (e) {
        audit({ tool: "add_friends", ok: false, error: (e as Error).message });
        return fail(new Error(`${(e as Error).message} Some friends may still have been added; check with find_person before retrying.`));
      }
    },
  );

  server.registerTool(
    "remove_friend",
    {
      title: "Remove a Splitwise friend",
      description:
        "Remove someone from your friends list by user_id (ids from find_person or get_balances). This ends the friendship for you only; " +
        "shared groups and expenses stay. Confirm with the user before calling, naming the person.",
      inputSchema: { user_id: z.number().int().positive().describe("The friend's user id") },
      annotations: CHANGE,
    },
    async ({ user_id }) => {
      try {
        await swPost(`/delete_friend/${user_id}`);
        audit({ tool: "remove_friend", ok: true, user_id });
        return json({ user_id, removed: true });
      } catch (e) { audit({ tool: "remove_friend", ok: false, user_id, error: (e as Error).message }); return fail(e); }
    },
  );

  return server;
}

function authorized(req: Request, expected: string): boolean {
  const url = new URL(req.url);
  const bearer = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  const given = url.searchParams.get("key") ?? bearer ?? "";
  const a = Buffer.from(given), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function handle(req: Request): Promise<Response> {
  const expected = process.env.MCP_ACCESS_KEY?.trim() ?? "";
  if (expected.length < MIN_ACCESS_KEY_LENGTH) {
    // Fail closed: a missing or short key would make the endpoint guessable.
    return new Response(
      `Server misconfigured: set MCP_ACCESS_KEY to a random string of at least ${MIN_ACCESS_KEY_LENGTH} characters ` +
        "(e.g. the output of `openssl rand -hex 32`), then redeploy.",
      { status: 500 },
    );
  }
  if (!authorized(req, expected)) return new Response("Unauthorized", { status: 401 });
  // Stateless: a fresh server + transport per request (fits serverless).
  const server = buildServer(new URL(req.url).origin);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(req);
}

export const POST = handle;
export const GET = handle;
export const DELETE = handle;
