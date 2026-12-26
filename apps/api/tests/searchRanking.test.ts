import fs from "node:fs";
import { SearchRestaurantsInputSchema, parseStrictAllergens } from "@twiggy/shared";
import { beforeEach, expect, it, vi } from "vitest";
import type { UserRow } from "../src/db/schema.js";

// searchRestaurantsForUser runs two queries: the city's restaurants, then their dishes.
const queue: unknown[][] = [];
vi.mock("../src/db/client.js", () => ({
  getDb: () => ({ select: () => ({ from: () => ({ where: async () => queue.shift() ?? [] }) }) }),
}));

import { mapNumericSpiceLevel, parseOpenHours } from "../src/db/seed.js";
import { searchRestaurantsForUser } from "../src/services/commerce.js";

const load = (file: string) =>
  JSON.parse(fs.readFileSync(new URL(`../../../data/twiggy_genie_v1/${file}`, import.meta.url), "utf8"));

const restaurants = load("restaurants.json").map((r: Record<string, never>) => ({
  ...r,
  ...parseOpenHours(r.open_hours),
  cuisines: [r.cuisine],
  rating: String(r.rating),
  sanitized_description: "",
}));
const dishes = load("dishes.json").map((d: Record<string, never>) => ({
  ...d,
  sanitized_description: "",
  prep_time_mins: d.prep_minutes,
  diet_type: d.veg_type,
  is_jain_friendly: d.jain_friendly,
  spice_level: mapNumericSpiceLevel(d.spice_level),
  raw_spice_level: d.spice_level,
  allergens: parseStrictAllergens(d.allergens).allergens,
  is_available: true,
}));

function search(city: string, input: Record<string, unknown>) {
  const inCity = restaurants.filter((r: { city: string }) => r.city === city);
  const ids = new Set(inCity.map((r: { id: string }) => r.id));
  queue.push(inCity, dishes.filter((d: { restaurant_id: string }) => ids.has(d.restaurant_id)));
  const user = { city, lat: inCity[0].lat, lng: inCity[0].lng, diet: "nonveg", allergens: [] };
  return searchRestaurantsForUser(user as unknown as UserRow, SearchRestaurantsInputSchema.parse(input));
}

beforeEach(() => {
  queue.length = 0;
});

it("ranks a restaurant first when the query is its exact name", async () => {
  const misses: string[] = [];
  for (const r of restaurants.filter((x: { is_open: boolean }) => x.is_open)) {
    const { restaurants: found } = await search(r.city, { query: r.name });
    if (found[0]?.restaurant.id !== r.id) misses.push(r.name);
  }
  expect(misses).toEqual([]);
});

it("finds dishes for 'under 45 minutes' and keeps to the time limit", async () => {
  const { restaurants: found } = await search("Bengaluru", { query: "dosa under 45 minutes" });
  expect(found.length).toBeGreaterThan(0);
  expect(found.flatMap((r) => r.top_dishes).every((d) => d.eta_mins <= 45)).toBe(true);
});

it("returns nothing spicier than medium for 'less spicy'", async () => {
  const { restaurants: found } = await search("Bengaluru", { query: "less spicy paneer" });
  const levels = new Set(found.flatMap((r) => r.top_dishes).map((d) => d.spice_level));
  expect(levels.size).toBeGreaterThan(0);
  expect([...levels].every((l) => l === "mild" || l === "medium")).toBe(true);
});
