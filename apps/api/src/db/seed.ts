/**
 * Loads the Twiggy dataset into Postgres
 *
 * Reads `data/twiggy_genie_v1/restaurants.json` (120 restaurants, R001..R120)
 * and `data/twiggy_genie_v1/dishes.json` (3,000 dishes, D0001..D3000).
 *
 * Keeps the original restaurant and dish IDs,
 * pre-scans all descriptions for prompt injections (NFKC + redaction),
 * normalizes allergens to canonical keys, and performs idempotent chunked upserts.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import {
  normalizeCity,
  parseStrictAllergens,
  sanitizeText,
  type DishDietType,
  type SpiceLevel,
} from "@twiggy/shared";
import { closeDb, getDb } from "./client.js";
import { dishes, restaurants } from "./schema.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATASET_DIR = path.resolve(__dirname, "../../../../data/twiggy_genie_v1");

interface DatasetRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description?: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band?: number;
}

interface DatasetDish {
  id: string;
  restaurant_id: string;
  name: string;
  description?: string;
  veg_type: DishDietType;
  jain_friendly: boolean;
  spice_level: number;
  allergens?: string[];
  price: number;
  prep_minutes: number;
  rating?: number;
}

export function parseOpenHours(openHours: string): {
  open_hour: number;
  open_minute: number;
  close_hour: number;
  close_minute: number;
} {
  const match = openHours.trim().match(/^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/);
  if (!match?.[1] || !match?.[2] || !match?.[3] || !match?.[4]) {
    throw new Error(`Invalid open_hours format: "${openHours}"`);
  }
  const open_hour = Number(match[1]) % 24;
  const open_minute = Number(match[2]);
  const close_hour = Number(match[3]) % 24;
  const close_minute = Number(match[4]);
  if (open_minute < 0 || open_minute > 59 || close_minute < 0 || close_minute > 59) {
    throw new Error(`Invalid minute in open_hours: "${openHours}"`);
  }
  return { open_hour, open_minute, close_hour, close_minute };
}

export function mapNumericSpiceLevel(level: number): SpiceLevel {
  if (level <= 1) return "mild";
  if (level === 2) return "medium";
  if (level <= 4) return "spicy";
  return "extra_spicy";
}

function chunk<T>(arr: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size));
  }
  return out;
}

export async function ingestTwiggyDataset(
  rawRestaurants: DatasetRestaurant[],
  rawDishes: DatasetDish[],
) {
  const db = getDb();

  let restaurantInjectionCount = 0;
  const restaurantRows = rawRestaurants.map((r) => {
    const cityDef = normalizeCity(r.city);
    if (!cityDef) {
      throw new Error(`Unknown city "${r.city}" for restaurant "${r.id}". Update cities.ts first.`);
    }
    const { open_hour, open_minute, close_hour, close_minute } = parseOpenHours(r.open_hours);
    const rawDesc = r.description ?? "";
    const sanitizedDesc = sanitizeText(rawDesc, "merchant");
    const sanitizedName = sanitizeText(r.name, "merchant");
    const sanitizedCuisine = sanitizeText(r.cuisine, "merchant");
    const flagged = sanitizedDesc.detected || sanitizedName.detected || sanitizedCuisine.detected;
    if (flagged) restaurantInjectionCount++;

    const normalizedPriceBand =
      typeof r.price_band === "number" && r.price_band >= 1 && r.price_band <= 3
        ? Math.round(r.price_band)
        : null;

    return {
      id: r.id,
      name: sanitizedName.sanitized,
      city: cityDef.canonical,
      cuisines: [sanitizedCuisine.sanitized],
      rating: r.rating.toFixed(2),
      lat: r.lat,
      lng: r.lng,
      open_hour,
      open_minute,
      close_hour,
      close_minute,
      price_band: normalizedPriceBand,
      is_open: Boolean(r.is_open),
      raw_description: rawDesc,
      sanitized_description: sanitizedDesc.sanitized,
      injection_detected: flagged,
    };
  });

  for (const batch of chunk(restaurantRows, 50)) {
    await db
      .insert(restaurants)
      .values(batch)
      .onConflictDoUpdate({
        target: restaurants.id,
        set: {
          name: sql`excluded.name`,
          city: sql`excluded.city`,
          cuisines: sql`excluded.cuisines`,
          rating: sql`excluded.rating`,
          lat: sql`excluded.lat`,
          lng: sql`excluded.lng`,
          open_hour: sql`excluded.open_hour`,
          open_minute: sql`excluded.open_minute`,
          close_hour: sql`excluded.close_hour`,
          close_minute: sql`excluded.close_minute`,
          price_band: sql`excluded.price_band`,
          is_open: sql`excluded.is_open`,
          raw_description: sql`excluded.raw_description`,
          sanitized_description: sql`excluded.sanitized_description`,
          injection_detected: sql`excluded.injection_detected`,
        },
      });
  }

  let dishInjectionCount = 0;
  const dishRows = rawDishes.map((d) => {
    const rawDesc = d.description ?? "";
    const sanitizedDesc = sanitizeText(rawDesc, "merchant");
    const sanitizedName = sanitizeText(d.name, "merchant");
    const flagged = sanitizedDesc.detected || sanitizedName.detected;
    if (flagged) dishInjectionCount++;

    const parsedAllergens = parseStrictAllergens(d.allergens ?? []);
    if (parsedAllergens.unknown.length > 0) {
      console.warn(
        `[seed] Dish "${d.id}" (${d.name}) has unknown allergen tag(s): ${parsedAllergens.unknown.join(", ")}`,
      );
    }

    return {
      id: d.id,
      restaurant_id: d.restaurant_id,
      name: sanitizedName.sanitized,
      raw_description: rawDesc,
      sanitized_description: sanitizedDesc.sanitized,
      injection_detected: flagged,
      price: Math.round(d.price),
      prep_time_mins: Math.round(d.prep_minutes),
      diet_type: d.veg_type,
      is_jain_friendly: Boolean(d.jain_friendly),
      spice_level: mapNumericSpiceLevel(d.spice_level),
      raw_spice_level: Number.isFinite(d.spice_level)
        ? Math.max(0, Math.min(5, Math.round(d.spice_level)))
        : null,
      rating: typeof d.rating === "number" && Number.isFinite(d.rating)
        ? d.rating.toFixed(2)
        : null,
      allergens: parsedAllergens.allergens,
      is_available: true,
    };
  });

  for (const batch of chunk(dishRows, 150)) {
    await db
      .insert(dishes)
      .values(batch)
      .onConflictDoUpdate({
        target: dishes.id,
        set: {
          restaurant_id: sql`excluded.restaurant_id`,
          name: sql`excluded.name`,
          raw_description: sql`excluded.raw_description`,
          sanitized_description: sql`excluded.sanitized_description`,
          injection_detected: sql`excluded.injection_detected`,
          price: sql`excluded.price`,
          prep_time_mins: sql`excluded.prep_time_mins`,
          diet_type: sql`excluded.diet_type`,
          is_jain_friendly: sql`excluded.is_jain_friendly`,
          spice_level: sql`excluded.spice_level`,
          raw_spice_level: sql`excluded.raw_spice_level`,
          rating: sql`excluded.rating`,
          allergens: sql`excluded.allergens`,
          is_available: sql`excluded.is_available`,
        },
      });
  }

  console.log(
    `[seed] Upserted ${restaurantRows.length} restaurants (${restaurantInjectionCount} flagged for prompt injection) and ${dishRows.length} dishes (${dishInjectionCount} flagged for prompt injection).`,
  );
}

async function main() {
  const restaurantsPath = path.join(DATASET_DIR, "restaurants.json");
  const dishesPath = path.join(DATASET_DIR, "dishes.json");

  if (!fs.existsSync(restaurantsPath) || !fs.existsSync(dishesPath)) {
    throw new Error(`Expected restaurants.json and dishes.json in ${DATASET_DIR}.`);
  }

  const rawRestaurants = JSON.parse(
    fs.readFileSync(restaurantsPath, "utf8"),
  ) as DatasetRestaurant[];
  const rawDishes = JSON.parse(fs.readFileSync(dishesPath, "utf8")) as DatasetDish[];

  console.log(
    `[seed] Loaded ${rawRestaurants.length} restaurants and ${rawDishes.length} dishes from ${DATASET_DIR}.`,
  );
  await ingestTwiggyDataset(rawRestaurants, rawDishes);
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  main()
    .catch((err) => {
      console.error("[seed] Failed:", err);
      process.exitCode = 1;
    })
    .finally(async () => {
      await closeDb().catch(() => undefined);
    });
}
