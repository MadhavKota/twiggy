import { type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OrderRow, UserRow } from "../src/db/schema.js";

// Each awaited query resolves to the next queued result; where() conditions are recorded.
const queue: unknown[][] = [];
const wheres: Array<{ op: string; condition: SQL }> = [];

function query(op: string): unknown {
  const chain: unknown = new Proxy(() => undefined, {
    get(_target, prop) {
      if (prop === "then") {
        const rows = queue.shift() ?? [];
        return (resolve: (value: unknown) => void) => resolve(rows);
      }
      return (...args: unknown[]) => {
        if (prop === "where") wheres.push({ op, condition: args[0] as SQL });
        return chain;
      };
    },
  });
  return chain;
}

const db = {
  select: () => query("select"),
  update: () => query("update"),
  delete: () => query("delete"),
  insert: () => query("insert"),
  transaction: (fn: (tx: unknown) => unknown) => fn(db),
};

vi.mock("../src/db/client.js", () => ({ getDb: () => db }));

import { addToCartForUser, placeOrderForUser } from "../src/services/commerce.js";
import { GuardrailError } from "../src/services/guardrails.js";

const user: UserRow = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "tester@twiggy.local",
  password_hash: "not-used",
  name: "Test User",
  city: "Bengaluru",
  address_text: "12 Indiranagar",
  lat: 12.97,
  lng: 77.59,
  diet: "nonveg",
  allergens: [],
  default_budget: 500,
  is_eval_user: true,
  created_at: new Date(),
};
const cart = { id: "22222222-2222-4222-8222-222222222222", user_id: user.id, restaurant_id: "R001" };

function deleteSql(): string {
  const found = wheres.find((w) => w.op === "delete");
  return new PgDialect().sqlToQuery(found!.condition).sql;
}

describe("checkout dead ends", () => {
  beforeEach(() => {
    queue.length = 0;
    wheres.length = 0;
  });

  it("a replayed place_order returns the order it already created", async () => {
    const now = new Date();
    const order = {
      id: "ord_0123456789abcdef",
      user_id: user.id,
      confirmation_id: "conf_1",
      items_snapshot: [],
      eta_mins: 30,
      status: "PLACED",
      placed_at: now,
      updated_at: now,
    } as unknown as OrderRow;
    queue.push([cart], [], [{ id: "conf_1", used_at: now }], [order]);

    const err = await placeOrderForUser(user, { confirmation_id: "conf_1" }).catch((e) => e);
    expect(err).toBeInstanceOf(GuardrailError);
    const payload = (err as GuardrailError).toPayload();
    expect(payload.ok).toBe(false);
    expect(payload.code).toBe("CONFIRMATION_ALREADY_USED");
    expect(payload.order).toMatchObject({ id: order.id, status: "PLACED" });
  });

  it("quantity 0 only removes the host's item by default", async () => {
    queue.push([cart], [cart], [], [cart]);
    await addToCartForUser(user, { dish_id: "D0001", quantity: 0 });
    expect(deleteSql()).toContain("added_by_name");
  });

  it("quantity 0 with remove_guest_items removes everyone's copies, still scoped to this cart", async () => {
    queue.push([cart], [cart], [], [cart]);
    await addToCartForUser(user, { dish_id: "D0001", quantity: 0, remove_guest_items: true });
    expect(deleteSql()).not.toContain("added_by_name");
    expect(deleteSql()).toContain("cart_id");
    expect(deleteSql()).toContain("dish_id");
  });
});
