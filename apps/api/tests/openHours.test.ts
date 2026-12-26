import { beforeEach, expect, it, vi } from "vitest";

const env = { NODE_ENV: "test", ENFORCE_OPEN_HOURS: "false" };
vi.mock("../src/env.js", () => ({ getEnv: () => env }));

import { assertRestaurantOpen, isRestaurantTakingOrders } from "../src/services/guardrails.js";

const restaurant = {
  id: "R001",
  name: "Chaat Hub 1",
  city: "Bengaluru",
  is_open: true,
  open_hour: 10,
  close_hour: 23,
};

beforeEach(() => {
  env.ENFORCE_OPEN_HOURS = "false";
});

it("takes orders at any hour by default, as long as is_open is true", () => {
  for (let hour = 0; hour < 24; hour++) {
    expect(isRestaurantTakingOrders(restaurant, hour)).toBe(true);
    expect(() => assertRestaurantOpen(restaurant, hour)).not.toThrow();
  }
});

it("never takes orders when is_open is false", () => {
  const closed = { ...restaurant, is_open: false };
  for (const enforce of ["false", "true"]) {
    env.ENFORCE_OPEN_HOURS = enforce;
    expect(isRestaurantTakingOrders(closed, 12)).toBe(false);
    expect(() => assertRestaurantOpen(closed, 12)).toThrowError(/closed/);
  }
});

it("enforces the listed hours when ENFORCE_OPEN_HOURS=true", () => {
  env.ENFORCE_OPEN_HOURS = "true";
  expect(isRestaurantTakingOrders(restaurant, 12)).toBe(true);
  expect(isRestaurantTakingOrders(restaurant, 3)).toBe(false);
  expect(() => assertRestaurantOpen(restaurant, 3)).toThrowError(/hours: 10:00–23:00/);
});
