// Splitwise API client and pure helpers shared by the MCP tools in api/mcp.ts.
// Lives outside api/ so Vercel doesn't deploy it as its own function.

export const SW_BASE = "https://secure.splitwise.com/api/v3.0";

export type Money = { currency_code: string; amount: string };
type Params = Record<string, string | number | boolean | undefined>;

function apiKey(): string {
  const key = process.env.SPLITWISE_API_KEY;
  if (!key) throw new Error("SPLITWISE_API_KEY is not set on the server.");
  return key;
}

/** GET a Splitwise endpoint. */
export async function sw<T = any>(path: string, params: Params = {}): Promise<T> {
  const url = new URL(SW_BASE + path);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
  const res = await fetch(url, { headers: { Authorization: `Bearer ${apiKey()}`, Accept: "application/json" } });
  if (!res.ok) {
    const body = (await res.text()).slice(0, 300);
    throw new Error(`Splitwise ${res.status} on ${path}: ${body}`);
  }
  return res.json() as Promise<T>;
}

/**
 * POST form params to a Splitwise endpoint. Splitwise often answers HTTP 200 with a
 * non-empty `errors` object (or `success: false`) when a write fails, so both are
 * checked here and thrown, so a failed write never looks like a success.
 */
export async function swPost<T = any>(path: string, params: Params = {}): Promise<T> {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) body.set(k, String(v));
  const res = await fetch(SW_BASE + path, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey()}`,
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
  });
  const text = await res.text();
  let data: any;
  try { data = text ? JSON.parse(text) : {}; } catch { data = undefined; }
  if (data && hasErrors(data.errors)) throw new Error(`Splitwise rejected ${path}: ${formatErrors(data.errors)}`);
  if (!res.ok) throw new Error(`Splitwise ${res.status} on ${path}: ${text.slice(0, 300)}`);
  if (data === undefined) throw new Error(`Splitwise returned a non-JSON response on ${path}: ${text.slice(0, 300)}`);
  if (data.success === false) throw new Error(`Splitwise reported failure on ${path} (success: false).`);
  return data as T;
}

/** True when a Splitwise `errors` value carries at least one message. */
export function hasErrors(errors: unknown): boolean {
  if (errors == null) return false;
  if (typeof errors === "string") return errors.trim() !== "";
  if (Array.isArray(errors)) return errors.some(hasErrors);
  if (typeof errors === "object") return Object.values(errors).some(hasErrors);
  return Boolean(errors);
}

/** Turns `{ base: ["a"], cost: ["b"] }`, `["a"]` or `"a"` into one readable line. */
export function formatErrors(errors: unknown): string {
  if (typeof errors === "string") return errors;
  if (Array.isArray(errors)) return errors.filter(hasErrors).map(formatErrors).join("; ");
  if (errors && typeof errors === "object") {
    return Object.entries(errors)
      .filter(([, v]) => hasErrors(v))
      .map(([k, v]) => (k === "base" ? formatErrors(v) : `${k}: ${formatErrors(v)}`))
      .join("; ");
  }
  return String(errors);
}

export const fullName = (u: any) => [u?.first_name, u?.last_name].filter(Boolean).join(" ").trim() || `user ${u?.id}`;
export const num = (s: string | number | null | undefined) => Math.round(Number(s ?? 0) * 100) / 100;

const MONEY_RE = /^\d+(\.\d{1,2})?$/;

/** Parses a money string ("12", "12.5", "12.50") into integer cents. Throws on anything else. */
export function toCents(value: string, field: string): number {
  const s = String(value).trim();
  if (!MONEY_RE.test(s)) throw new Error(`${field} must be a positive amount with at most 2 decimals, e.g. "25.00" (got "${value}").`);
  const [whole, frac = ""] = s.split(".");
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"));
}

export const fromCents = (cents: number) => (cents / 100).toFixed(2);

/** Normalizes a positive money string to exactly 2 decimals ("12.5" -> "12.50"). */
export function money(value: string, field: string): string {
  const cents = toCents(value, field);
  if (cents <= 0) throw new Error(`${field} must be greater than 0 (got "${value}").`);
  return fromCents(cents);
}

/** Splitwise's allowed values for repeat_interval (API v3.0). */
export const REPEAT_INTERVALS = ["never", "weekly", "fortnightly", "monthly", "yearly"] as const;
export type RepeatInterval = (typeof REPEAT_INTERVALS)[number];

export type Share = { user_id: number; paid_share: string; owed_share: string };

/**
 * Checks that the paid shares and the owed shares each add up to the cost exactly
 * (compared in cents, so 33.33 + 33.33 + 33.34 = 100.00 passes).
 */
export function validateShares(cost: string, users: Share[]): void {
  if (!users.length) throw new Error("users must list at least one person.");
  const ids = users.map((u) => u.user_id);
  const dup = ids.find((id, i) => ids.indexOf(id) !== i);
  if (dup !== undefined) throw new Error(`user_id ${dup} appears more than once in users.`);
  const total = toCents(cost, "cost");
  const paid = users.reduce((s, u, i) => s + toCents(u.paid_share, `users[${i}].paid_share`), 0);
  const owed = users.reduce((s, u, i) => s + toCents(u.owed_share, `users[${i}].owed_share`), 0);
  const problems: string[] = [];
  if (paid !== total) problems.push(`paid shares add up to ${fromCents(paid)}`);
  if (owed !== total) problems.push(`owed shares add up to ${fromCents(owed)}`);
  if (problems.length) throw new Error(`Shares don't match cost ${fromCents(total)}: ${problems.join(" and ")}. Each must equal the cost.`);
}

/** Maps a users array onto Splitwise's flat form params: users__0__user_id, users__0__paid_share, ... */
export function flattenUsers(users: Share[]): Record<string, string> {
  const out: Record<string, string> = {};
  users.forEach((u, i) => {
    out[`users__${i}__user_id`] = String(u.user_id);
    out[`users__${i}__paid_share`] = fromCents(toCents(u.paid_share, `users[${i}].paid_share`));
    out[`users__${i}__owed_share`] = fromCents(toCents(u.owed_share, `users[${i}].owed_share`));
  });
  return out;
}

/** Shares for a payment: the payer "paid" the amount, the recipient "owes" it. */
export function paymentShares(fromUserId: number, toUserId: number, amount: string): Share[] {
  if (fromUserId === toUserId) throw new Error("from_user_id and to_user_id must be different people.");
  const a = money(amount, "amount");
  return [
    { user_id: fromUserId, paid_share: a, owed_share: "0.00" },
    { user_id: toUserId, paid_share: "0.00", owed_share: a },
  ];
}

/** The expense shape list_expenses returns, from my (meId's) point of view. */
export function normalizeExpense(x: any, meId: number) {
  const mine = (x.users ?? []).find((u: any) => u.user_id === meId);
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
    ...(x.repeat_interval && x.repeat_interval !== "never"
      ? { repeat_interval: x.repeat_interval, next_repeat: x.next_repeat ? String(x.next_repeat).slice(0, 10) : null }
      : {}),
  };
}

/** The first expense of a create/update response; throws if Splitwise returned none. */
export function firstExpense(res: any, path: string): any {
  const x = res?.expenses?.[0] ?? res?.expense;
  if (!x) throw new Error(`Splitwise returned no expense from ${path}.`);
  return x;
}

/**
 * One structured log line per write attempt, so you can see in Vercel's logs exactly what the
 * AI changed. It deliberately leaves out amounts, descriptions, names and keys: only the tool,
 * the outcome, the expense/group/user id and which fields an update touched.
 */
export function audit(event: { tool: string; ok: boolean; expense_id?: number; group_id?: number; user_id?: number; user_ids?: number[]; fields?: string[]; error?: string }) {
  const line = { audit: "splitwise_write", at: new Date().toISOString(), ...event };
  if (line.error) line.error = line.error.slice(0, 200);
  console.info(JSON.stringify(line));
}

/** Field names an update sent, with users__N__* collapsed to "users". */
export const changedFields = (params: Record<string, unknown>) =>
  [...new Set(Object.keys(params).map((k) => (k.startsWith("users__") ? "users" : k)))].sort();

