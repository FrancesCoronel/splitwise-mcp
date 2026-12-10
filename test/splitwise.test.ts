import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  flattenUsers, formatErrors, hasErrors, money, normalizeExpense, paymentShares, swPost, toCents, validateShares,
} from "../lib/splitwise.js";

describe("money parsing", () => {
  it("converts money strings to cents", () => {
    expect(toCents("12", "cost")).toBe(1200);
    expect(toCents("12.5", "cost")).toBe(1250);
    expect(toCents("0.07", "cost")).toBe(7);
    expect(toCents(" 100.10 ", "cost")).toBe(10010);
  });

  it("rejects malformed amounts", () => {
    for (const bad of ["", "abc", "-5", "1.234", "1,000.00", "1e3", "$5"]) {
      expect(() => toCents(bad, "cost"), bad).toThrow(/cost must be a positive amount/);
    }
  });

  it("normalizes to 2 decimals and refuses zero", () => {
    expect(money("12.5", "cost")).toBe("12.50");
    expect(money("7", "amount")).toBe("7.00");
    expect(() => money("0.00", "amount")).toThrow(/amount must be greater than 0/);
  });
});

describe("flattenUsers", () => {
  it("maps the users array to Splitwise's flat form params", () => {
    expect(
      flattenUsers([
        { user_id: 1, paid_share: "90", owed_share: "30" },
        { user_id: 2, paid_share: "0", owed_share: "30.00" },
        { user_id: 3, paid_share: "0.00", owed_share: "30.0" },
      ]),
    ).toEqual({
      users__0__user_id: "1", users__0__paid_share: "90.00", users__0__owed_share: "30.00",
      users__1__user_id: "2", users__1__paid_share: "0.00", users__1__owed_share: "30.00",
      users__2__user_id: "3", users__2__paid_share: "0.00", users__2__owed_share: "30.00",
    });
  });

  it("returns nothing for an empty list", () => {
    expect(flattenUsers([])).toEqual({});
  });
});

describe("validateShares", () => {
  it("accepts shares that each add up to the cost, without float drift", () => {
    expect(() =>
      validateShares("100.00", [
        { user_id: 1, paid_share: "100.00", owed_share: "33.34" },
        { user_id: 2, paid_share: "0.00", owed_share: "33.33" },
        { user_id: 3, paid_share: "0", owed_share: "33.33" },
      ]),
    ).not.toThrow();
    // 0.1 + 0.2 !== 0.3 in floating point; cents arithmetic must still pass this.
    expect(() =>
      validateShares("0.30", [
        { user_id: 1, paid_share: "0.10", owed_share: "0.15" },
        { user_id: 2, paid_share: "0.20", owed_share: "0.15" },
      ]),
    ).not.toThrow();
  });

  it("rejects paid shares that don't add up", () => {
    expect(() =>
      validateShares("90.00", [
        { user_id: 1, paid_share: "80.00", owed_share: "45.00" },
        { user_id: 2, paid_share: "0.00", owed_share: "45.00" },
      ]),
    ).toThrow("Shares don't match cost 90.00: paid shares add up to 80.00. Each must equal the cost.");
  });

  it("rejects owed shares that don't add up", () => {
    expect(() =>
      validateShares("90.00", [
        { user_id: 1, paid_share: "90.00", owed_share: "30.00" },
        { user_id: 2, paid_share: "0.00", owed_share: "30.00" },
      ]),
    ).toThrow(/owed shares add up to 60.00/);
  });

  it("reports both sums when both are wrong", () => {
    expect(() => validateShares("10", [{ user_id: 1, paid_share: "5", owed_share: "6" }])).toThrow(
      /paid shares add up to 5.00 and owed shares add up to 6.00/,
    );
  });

  it("rejects duplicate users, empty lists and bad share amounts", () => {
    expect(() =>
      validateShares("10", [
        { user_id: 1, paid_share: "10", owed_share: "5" },
        { user_id: 1, paid_share: "0", owed_share: "5" },
      ]),
    ).toThrow(/user_id 1 appears more than once/);
    expect(() => validateShares("10", [])).toThrow(/at least one person/);
    expect(() => validateShares("10", [{ user_id: 1, paid_share: "ten", owed_share: "10" }])).toThrow(/users\[0\]\.paid_share/);
  });
});

describe("paymentShares", () => {
  it("gives the payer paid_share = amount and the recipient owed_share = amount", () => {
    expect(paymentShares(1, 2, "40")).toEqual([
      { user_id: 1, paid_share: "40.00", owed_share: "0.00" },
      { user_id: 2, paid_share: "0.00", owed_share: "40.00" },
    ]);
  });

  it("refuses paying yourself", () => {
    expect(() => paymentShares(5, 5, "10")).toThrow(/must be different/);
  });
});

describe("Splitwise errors", () => {
  it("detects non-empty errors in every shape Splitwise uses", () => {
    expect(hasErrors(undefined)).toBe(false);
    expect(hasErrors(null)).toBe(false);
    expect(hasErrors({})).toBe(false);
    expect(hasErrors([])).toBe(false);
    expect(hasErrors({ base: [] })).toBe(false);
    expect(hasErrors("")).toBe(false);
    expect(hasErrors({ base: ["Invalid group"] })).toBe(true);
    expect(hasErrors(["boom"])).toBe(true);
    expect(hasErrors("boom")).toBe(true);
  });

  it("formats errors as one readable line", () => {
    expect(formatErrors({ base: ["You are not a member of this group"], cost: ["must be positive"], date: [] })).toBe(
      "You are not a member of this group; cost: must be positive",
    );
    expect(formatErrors(["a", "b"])).toBe("a; b");
  });
});

describe("swPost", () => {
  const fetchMock = vi.fn();
  const reply = (body: unknown, status = 200) =>
    fetchMock.mockResolvedValueOnce(new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));

  beforeEach(() => {
    process.env.SPLITWISE_API_KEY = "test-key";
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
  });

  it("sends form-encoded params with the bearer key and skips undefined values", async () => {
    reply({ expenses: [{ id: 1 }], errors: {} });
    await swPost("/create_expense", { cost: "10.00", description: "Tacos", category_id: undefined, payment: true });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://secure.splitwise.com/api/v3.0/create_expense");
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe("Bearer test-key");
    expect(init.headers["Content-Type"]).toBe("application/x-www-form-urlencoded");
    expect(Object.fromEntries(init.body)).toEqual({ cost: "10.00", description: "Tacos", payment: "true" });
  });

  it("throws on HTTP 200 with a non-empty errors object", async () => {
    reply({ expenses: [], errors: { base: ["An expense must have at least one payer"] } });
    await expect(swPost("/create_expense", {})).rejects.toThrow(
      "Splitwise rejected /create_expense: An expense must have at least one payer",
    );
  });

  it("throws on success: false", async () => {
    reply({ success: false });
    await expect(swPost("/delete_expense/9")).rejects.toThrow(/success: false/);
  });

  it("surfaces errors from non-2xx JSON responses", async () => {
    reply({ errors: { base: ["Invalid API request: you do not have permission to perform that action"] } }, 403);
    await expect(swPost("/delete_expense/9")).rejects.toThrow(/do not have permission/);
  });

  it("surfaces non-JSON failures with the status code", async () => {
    reply("<html>Bad gateway</html>", 502);
    await expect(swPost("/create_expense")).rejects.toThrow(/Splitwise 502 on \/create_expense/);
  });

  it("returns the body when errors is empty", async () => {
    reply({ expenses: [{ id: 7 }], errors: {} });
    await expect(swPost("/create_expense")).resolves.toEqual({ expenses: [{ id: 7 }], errors: {} });
  });

  it("refuses to run without SPLITWISE_API_KEY", async () => {
    delete process.env.SPLITWISE_API_KEY;
    await expect(swPost("/create_expense")).rejects.toThrow(/SPLITWISE_API_KEY is not set/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("normalizeExpense", () => {
  it("matches the list_expenses shape from my point of view", () => {
    const x = {
      id: 42, date: "2026-12-01T19:00:00Z", description: "Dinner", cost: "90.0", currency_code: "USD", payment: false,
      category: { name: "Dining out" }, group_id: null,
      users: [
        { user_id: 1, user: { id: 1, first_name: "Me" }, paid_share: "90.0", owed_share: "30.0", net_balance: "60.0" },
        { user_id: 2, user: { id: 2, first_name: "Ana", last_name: "B" }, paid_share: "0.0", owed_share: "60.0", net_balance: "-60.0" },
      ],
    };
    expect(normalizeExpense(x, 1)).toEqual({
      id: 42, date: "2026-12-01", description: "Dinner", cost: 90, currency: "USD", payment: false, category: "Dining out",
      group_id: 0, paid_by: ["Me"], my_share: 30, i_paid: 90, net_for_me: 60, people: ["Me", "Ana B"],
    });
  });
});
