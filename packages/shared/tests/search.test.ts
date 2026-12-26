import { describe, expect, it } from "vitest";
import {
  AddToCartInputSchema,
  matchesSpicePreference,
  normalizeHinglishQuery,
  scoreRestaurantNameMatch,
} from "../src/index.js";

describe("time limits are not prices", () => {
  it.each(["dosa under 30 minutes", "dosa under 45 min", "dosa below 60mins", "dosa under 100 minutes"])(
    "%s",
    (query) => {
      const res = normalizeHinglishQuery(query);
      expect(res.inferredMaxPrice).toBeUndefined();
      expect(res.inferredMaxEta).toBeGreaterThanOrEqual(30);
      expect(res.strippedQuery).toBe("dosa");
    },
  );

  it("reads a price and a time from the same query, in either order", () => {
    for (const query of ["dosa under 300 under 30 minutes", "dosa under 30 minutes under 300"]) {
      const res = normalizeHinglishQuery(query);
      expect(res.inferredMaxPrice).toBe(300);
      expect(res.inferredMaxEta).toBe(30);
    }
  });
});

describe("spice phrases", () => {
  it.each(["less spicy paneer", "paneer not too spicy", "slightly spicy paneer", "paneer not extra spicy"])(
    "%s means medium at most",
    (query) => {
      const res = normalizeHinglishQuery(query);
      expect(res.inferredSpice).toBeUndefined();
      expect(res.inferredMaxSpice).toBe("medium");
      expect(res.strippedQuery).toBe("paneer");
    },
  );

  it.each(["not spicy", "non-spicy", "no spice", "teekha nahi", "bina mirchi"])("%s means mild", (query) => {
    expect(normalizeHinglishQuery(query).inferredSpice).toBe("mild");
  });

  it("still reads plain spicy requests as before", () => {
    expect(normalizeHinglishQuery("spicy paneer").inferredSpice).toBe("spicy");
    expect(normalizeHinglishQuery("extra spicy").inferredSpice).toBe("extra_spicy");
    expect(normalizeHinglishQuery("kam teekha").inferredSpice).toBe("mild");
  });

  it("filters by exact level or ceiling", () => {
    expect(matchesSpicePreference("mild", { max: "medium" })).toBe(true);
    expect(matchesSpicePreference("spicy", { max: "medium" })).toBe(false);
    expect(matchesSpicePreference("mild", { exact: "spicy" })).toBe(false);
    expect(matchesSpicePreference("extra_spicy", {})).toBe(true);
  });
});

it("scores a named restaurant above a partial name, and ignores plain dish words", () => {
  expect(scoreRestaurantNameMatch("order from Dosa Junction 7", "Dosa Junction 7")).toBe(100);
  expect(scoreRestaurantNameMatch("dosa junction", "Dosa Junction 7")).toBe(20);
  expect(scoreRestaurantNameMatch("Dosa Co 25", "Dosa Co 2")).toBeLessThan(100);
  expect(scoreRestaurantNameMatch("dosa", "Dosa Junction 7")).toBe(0);
  expect(scoreRestaurantNameMatch("", "Dosa Junction 7")).toBe(0);
});

it("add_to_cart defaults to one", () => {
  expect(AddToCartInputSchema.parse({ dish_id: "D0001" }).quantity).toBe(1);
});
