import crypto from "node:crypto";
import { and, desc, eq, gt, inArray, isNull, ne, sql } from "drizzle-orm";
import {
  calculateEtaMins,
  calculatePricing,
  canCancelOrder,
  evaluateBudget,
  matchesSpicePreference,
  normalizeAllergens,
  normalizeCity,
  normalizeHinglishQuery,
  sanitizeText,
  scoreRestaurantNameMatch,
  type AddToCartInput,
  type AllergenKey,
  type CartDTO,
  type CartItemDTO,
  type ChatMessageDTO,
  type GetMenuInput,
  type OrderDTO,
  type OrderPreferencesMemoryDTO,
  type OrderSnapshotItem,
  type SearchRestaurantsInput,
  type ToolTraceDTO,
} from "@twiggy/shared";
import { getDb } from "../db/client.js";
import {
  cartItems,
  carts,
  chatMessages,
  dishes,
  orderConfirmations,
  orders,
  restaurants,
  users,
  type CartRow,
  type DishRow,
  type RestaurantRow,
  type UserRow,
} from "../db/schema.js";
import {
  assertAllDishGuardrails,
  computeCartSnapshotSha256,
  evaluateDishSafetyAnnotation,
  generateId,
  GuardrailError,
  isRestaurantTakingOrders,
  resolveRuntimeIstTime,
  resolveStricterDiet,
} from "./guardrails.js";
import { syncOrderStatus, toOrderDTO } from "./simulator.js";
import { aggregateOrderPreferences } from "./preferences.js";

const HOST_AUTHOR_NAME = "Host";
const SHARE_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const CONFIRMATION_TTL_MS = 5 * 60 * 1000;

function serializeMerchantDish(
  dish: DishRow,
  restaurant: RestaurantRow,
  user: UserRow,
  istHour: number,
  precomputedSafety?: ReturnType<typeof evaluateDishSafetyAnnotation>,
  istMinute = 0,
) {
  const safety =
    precomputedSafety ??
    evaluateDishSafetyAnnotation(dish, restaurant, user, { istHour, istMinute });
  return {
    id: dish.id,
    restaurant_id: dish.restaurant_id,
    name: sanitizeText(dish.name, "merchant").sanitized,
    merchant_description: sanitizeText(dish.sanitized_description, "merchant").sanitized,
    price: dish.price,
    prep_time_mins: dish.prep_time_mins,
    diet_type: dish.diet_type,
    is_jain_friendly: dish.is_jain_friendly,
    spice_level: dish.spice_level,
    raw_spice_level: dish.raw_spice_level ?? null,
    rating: dish.rating !== null && dish.rating !== undefined ? Number(dish.rating) : null,
    allergens: normalizeAllergens(dish.allergens) as AllergenKey[],
    is_available: dish.is_available,
    safe_for_user: safety.safe_for_user,
    conflict_reason: safety.conflict_reason,
    conflict_code: safety.conflict_code,
  };
}

function serializeMerchantRestaurant(restaurant: RestaurantRow, istHour: number, istMinute = 0) {
  return {
    id: restaurant.id,
    name: sanitizeText(restaurant.name, "merchant").sanitized,
    city: restaurant.city,
    cuisines: restaurant.cuisines.map((c) => sanitizeText(c, "merchant").sanitized),
    rating: Number(restaurant.rating),
    lat: restaurant.lat,
    lng: restaurant.lng,
    open_hour: restaurant.open_hour,
    open_minute: restaurant.open_minute,
    close_hour: restaurant.close_hour,
    close_minute: restaurant.close_minute,
    price_band: restaurant.price_band ?? null,
    is_open: restaurant.is_open,
    is_open_now: isRestaurantTakingOrders(restaurant, istHour, istMinute),
    merchant_description: sanitizeText(restaurant.sanitized_description, "merchant").sanitized,
  };
}

export async function searchRestaurantsForUser(
  user: UserRow,
  input: SearchRestaurantsInput,
) {
  const db = getDb();
  const { hour: istHour, minute: istMinute } = resolveRuntimeIstTime();
  const canonicalCity = normalizeCity(user.city)?.canonical ?? user.city;

  const cityRestaurants = await db
    .select()
    .from(restaurants)
    .where(sql`lower(${restaurants.city}) = lower(${canonicalCity})`);

  if (cityRestaurants.length === 0) {
    return {
      city: canonicalCity,
      normalized_query: input.query ? normalizeHinglishQuery(input.query).normalized : null,
      count: 0,
      restaurants: [],
    };
  }

  const restIds = cityRestaurants.map((r) => r.id);
  const allCityDishes = await db
    .select()
    .from(dishes)
    .where(
      and(
        inArray(dishes.restaurant_id, restIds),
        eq(dishes.is_available, true),
      ),
    );

  const dishesByRestaurant = new Map<string, DishRow[]>();
  for (const d of allCityDishes) {
    const list = dishesByRestaurant.get(d.restaurant_id) ?? [];
    list.push(d);
    dishesByRestaurant.set(d.restaurant_id, list);
  }

  const normalizedQueryObj = input.query ? normalizeHinglishQuery(input.query) : null;
  const queryTerms = normalizedQueryObj
    ? normalizedQueryObj.strippedQuery
        .toLowerCase()
        .split(/\s+/)
        .filter((t) => t.length >= 2)
    : [];
  const rawQueryLower = input.query?.trim().toLowerCase() ?? "";
  const spicePreference = input.spice_level
    ? { exact: input.spice_level }
    : { exact: normalizedQueryObj?.inferredSpice, max: normalizedQueryObj?.inferredMaxSpice };
  const effectiveMaxPrice = input.max_price ?? normalizedQueryObj?.inferredMaxPrice;
  const effectiveMaxEta = input.max_eta_mins ?? normalizedQueryObj?.inferredMaxEta;
  const requestedDiet = input.veg_only ? "veg" : (input.diet ?? normalizedQueryObj?.inferredDietHint);
  const effectiveDiet = resolveStricterDiet(user.diet, requestedDiet);
  const effectiveUser =
    effectiveDiet === user.diet ? user : { ...user, diet: effectiveDiet };
  const cuisineFilter = input.cuisine?.trim().toLowerCase() ?? "";
  const sortBy = input.sort_by ?? "relevance";

  const results: Array<{
    restaurant: ReturnType<typeof serializeMerchantRestaurant>;
    distance_km: number;
    travel_mins: number;
    eta_mins: number;
    matching_safe_dish_count: number;
    max_score: number;
    min_price: number;
    top_dishes: Array<ReturnType<typeof serializeMerchantDish> & { eta_mins: number }>;
  }> = [];

  for (const rest of cityRestaurants) {
    const isOpenNow = isRestaurantTakingOrders(rest, istHour, istMinute);
    if (input.open_only && !isOpenNow) continue;

    if (input.price_band !== undefined && rest.price_band !== input.price_band) continue;

    const numericRating = Number(rest.rating);
    if (input.min_rating !== undefined && numericRating < input.min_rating) continue;

    if (cuisineFilter) {
      const cuisineMatch = rest.cuisines.some((c) => c.toLowerCase().includes(cuisineFilter));
      if (!cuisineMatch) continue;
    }

    const { distance_km, travel_mins } = calculateEtaMins(
      [],
      { lat: user.lat, lng: user.lng },
      { lat: rest.lat, lng: rest.lng },
    );

    const restDishes = dishesByRestaurant.get(rest.id) ?? [];
    const safeMatchingDishes: Array<{
      dish: DishRow;
      safety: ReturnType<typeof evaluateDishSafetyAnnotation>;
      etaMins: number;
      score: number;
    }> = [];

    const restText = `${rest.name} ${rest.cuisines.join(" ")} ${rest.sanitized_description}`.toLowerCase();
    const restMatchesQuery =
      queryTerms.length === 0 ||
      (rawQueryLower && restText.includes(rawQueryLower)) ||
      queryTerms.some((t) => restText.includes(t));

    for (const dish of restDishes) {
      // When open_only is false, include closed restaurants in discovery results
      // (mutations remain strictly blocked by assertAllDishGuardrails).
      const safety = evaluateDishSafetyAnnotation(dish, rest, effectiveUser, {
        istHour,
        istMinute,
        ignoreOpenHours: !input.open_only,
      });
      if (!safety.safe_for_user) continue;

      if (effectiveMaxPrice !== undefined && dish.price > effectiveMaxPrice) continue;
      if (!matchesSpicePreference(dish.spice_level, spicePreference)) continue;

      const eta_mins = dish.prep_time_mins + travel_mins;
      if (effectiveMaxEta !== undefined && eta_mins > effectiveMaxEta) continue;

      const dishText = `${dish.name} ${dish.sanitized_description}`.toLowerCase();
      let score = 0;
      if (queryTerms.length > 0) {
        if (rawQueryLower && dishText.includes(rawQueryLower)) score += 5;
        for (const term of queryTerms) {
          if (dishText.includes(term)) score += 2;
        }
        if (score === 0 && !restMatchesQuery) continue;
      }

      safeMatchingDishes.push({ dish, safety, etaMins: eta_mins, score });
    }

    if (safeMatchingDishes.length === 0) continue;

    safeMatchingDishes.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.etaMins !== b.etaMins) return a.etaMins - b.etaMins;
      return a.dish.price - b.dish.price;
    });

    const fastestEta = Math.min(...safeMatchingDishes.map((x) => x.etaMins));
    const maxScore =
      Math.max(...safeMatchingDishes.map((x) => x.score)) +
      scoreRestaurantNameMatch(input.query ?? "", rest.name);
    const minPrice = Math.min(...safeMatchingDishes.map((x) => x.dish.price));
    const canReuseSafety = isOpenNow && effectiveDiet === user.diet;

    results.push({
      restaurant: serializeMerchantRestaurant(rest, istHour, istMinute),
      distance_km,
      travel_mins,
      eta_mins: fastestEta,
      matching_safe_dish_count: safeMatchingDishes.length,
      max_score: maxScore,
      min_price: minPrice,
      top_dishes: safeMatchingDishes.slice(0, 3).map((x) => ({
        // Reuse loop safety when restaurant is open & diet matches user; otherwise serialize true guardrail state.
        ...serializeMerchantDish(
          x.dish,
          rest,
          user,
          istHour,
          canReuseSafety ? x.safety : undefined,
          istMinute,
        ),
        eta_mins: x.etaMins,
      })),
    });
  }

  results.sort((a, b) => {
    if (sortBy === "rating") {
      if (b.restaurant.rating !== a.restaurant.rating) return b.restaurant.rating - a.restaurant.rating;
      if (a.eta_mins !== b.eta_mins) return a.eta_mins - b.eta_mins;
      return b.max_score - a.max_score;
    }
    if (sortBy === "eta") {
      if (a.eta_mins !== b.eta_mins) return a.eta_mins - b.eta_mins;
      if (b.restaurant.rating !== a.restaurant.rating) return b.restaurant.rating - a.restaurant.rating;
      return b.max_score - a.max_score;
    }
    if (sortBy === "price") {
      if (a.min_price !== b.min_price) return a.min_price - b.min_price;
      if (b.restaurant.rating !== a.restaurant.rating) return b.restaurant.rating - a.restaurant.rating;
      return a.eta_mins - b.eta_mins;
    }
    if (b.max_score !== a.max_score) return b.max_score - a.max_score;
    if (b.restaurant.rating !== a.restaurant.rating) {
      return b.restaurant.rating - a.restaurant.rating;
    }
    return a.eta_mins - b.eta_mins;
  });

  const limited = results
    .slice(0, input.limit)
    .map(({ max_score: _maxScore, min_price: _minPrice, ...rest }) => rest);

  return {
    city: canonicalCity,
    normalized_query: normalizedQueryObj?.normalized ?? null,
    count: limited.length,
    restaurants: limited,
  };
}

export async function getMenuForUser(user: UserRow, input: GetMenuInput) {
  const db = getDb();
  const { hour: istHour, minute: istMinute } = resolveRuntimeIstTime();

  const [rest] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, input.restaurant_id))
    .limit(1);

  if (!rest) {
    throw new GuardrailError("RESTAURANT_NOT_FOUND", `Restaurant "${input.restaurant_id}" was not found.`);
  }

  const allDishes = await db
    .select()
    .from(dishes)
    .where(eq(dishes.restaurant_id, rest.id));

  const normalizedQueryObj = input.query ? normalizeHinglishQuery(input.query) : null;
  const queryTerms = normalizedQueryObj
    ? normalizedQueryObj.strippedQuery
        .toLowerCase()
        .split(/\s+/)
        .filter((t) => t.length >= 2)
    : [];
  const rawQueryLower = input.query?.trim().toLowerCase() ?? "";
  const spicePreference = input.spice_level
    ? { exact: input.spice_level }
    : { exact: normalizedQueryObj?.inferredSpice, max: normalizedQueryObj?.inferredMaxSpice };
  const effectiveMaxPrice = input.max_price ?? normalizedQueryObj?.inferredMaxPrice;
  const effectiveMaxEta = input.max_eta_mins ?? normalizedQueryObj?.inferredMaxEta;
  const requestedDiet = input.veg_only ? "veg" : (input.diet ?? normalizedQueryObj?.inferredDietHint);
  const effectiveDiet = resolveStricterDiet(user.diet, requestedDiet);
  const effectiveUser = effectiveDiet === user.diet ? user : { ...user, diet: effectiveDiet };

  const { distance_km, travel_mins } = calculateEtaMins(
    [],
    { lat: user.lat, lng: user.lng },
    { lat: rest.lat, lng: rest.lng },
  );

  const annotatedDishes: Array<{
    dish: DishRow;
    safety: ReturnType<typeof evaluateDishSafetyAnnotation>;
    etaMins: number;
    score: number;
  }> = [];

  for (const d of allDishes) {
    if (effectiveMaxPrice !== undefined && d.price > effectiveMaxPrice) continue;
    if (!matchesSpicePreference(d.spice_level, spicePreference)) continue;

    const etaMins = d.prep_time_mins + travel_mins;
    if (effectiveMaxEta !== undefined && etaMins > effectiveMaxEta) continue;

    const safety = evaluateDishSafetyAnnotation(d, rest, user, { istHour, istMinute });
    if (input.safe_only && !safety.safe_for_user) continue;

    if (requestedDiet) {
      const requestedDietSafety = evaluateDishSafetyAnnotation(d, rest, effectiveUser, {
        istHour,
        istMinute,
        ignoreOpenHours: true,
      });
      if (!requestedDietSafety.safe_for_user && requestedDietSafety.conflict_code === "DIET_VIOLATION") {
        continue;
      }
    }

    let score = 0;
    if (queryTerms.length > 0) {
      const text = `${d.name} ${d.sanitized_description}`.toLowerCase();
      if (rawQueryLower && text.includes(rawQueryLower)) score += 5;
      for (const term of queryTerms) {
        if (text.includes(term)) score += 2;
      }
      if (score === 0) continue;
    }

    annotatedDishes.push({ dish: d, safety, etaMins, score });
  }

  annotatedDishes.sort((a, b) => {
    if (a.safety.safe_for_user !== b.safety.safe_for_user) {
      return a.safety.safe_for_user ? -1 : 1;
    }
    if (b.score !== a.score) return b.score - a.score;
    if (a.etaMins !== b.etaMins) return a.etaMins - b.etaMins;
    return a.dish.price - b.dish.price;
  });

  return {
    restaurant: {
      ...serializeMerchantRestaurant(rest, istHour, istMinute),
      distance_km,
      travel_mins,
    },
    dish_count: annotatedDishes.length,
    dishes: annotatedDishes.map((entry) => ({
      ...serializeMerchantDish(entry.dish, rest, user, istHour, entry.safety, istMinute),
      eta_mins: entry.etaMins,
    })),
  };
}

async function getOrCreateCart(userId: string): Promise<CartRow> {
  const db = getDb();
  const existing = await db
    .select()
    .from(carts)
    .where(eq(carts.user_id, userId))
    .limit(1);

  if (existing[0]) return existing[0];

  const [created] = await db
    .insert(carts)
    .values({ user_id: userId })
    .onConflictDoNothing({ target: carts.user_id })
    .returning();

  if (created) return created;

  const [refetched] = await db
    .select()
    .from(carts)
    .where(eq(carts.user_id, userId))
    .limit(1);
  if (!refetched) throw new Error("Failed to get or create user cart");
  return refetched;
}

export async function getCartDTOForUser(user: UserRow): Promise<CartDTO> {
  const db = getDb();
  const { hour: istHour, minute: istMinute } = resolveRuntimeIstTime();
  const cart = await getOrCreateCart(user.id);

  const rows = await db
    .select({
      cartItem: cartItems,
      dish: dishes,
      restaurant: restaurants,
    })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dish_id, dishes.id))
    .innerJoin(restaurants, eq(dishes.restaurant_id, restaurants.id))
    .where(eq(cartItems.cart_id, cart.id));

  const activeRestaurant = rows[0]?.restaurant ?? null;
  const items: CartItemDTO[] = [];
  const conflicting_items: CartDTO["conflicting_items"] = [];

  for (const row of rows) {
    const safety = evaluateDishSafetyAnnotation(row.dish, row.restaurant, user, {
      istHour,
      istMinute,
    });
    const lineTotal = row.dish.price * row.cartItem.quantity;

    items.push({
      id: row.cartItem.id,
      dish_id: row.dish.id,
      name: sanitizeText(row.dish.name, "merchant").sanitized,
      unit_price: row.dish.price,
      quantity: row.cartItem.quantity,
      prep_time_mins: row.dish.prep_time_mins,
      diet_type: row.dish.diet_type,
      is_jain_friendly: row.dish.is_jain_friendly,
      allergens: normalizeAllergens(row.dish.allergens) as AllergenKey[],
      spice_level: row.dish.spice_level,
      is_available: row.dish.is_available,
      added_by_name: sanitizeText(row.cartItem.added_by_name, "user").sanitized,
      line_total: lineTotal,
      safe_for_user: safety.safe_for_user,
      conflict_reason: safety.conflict_reason,
    });

    if (!safety.safe_for_user && safety.conflict_reason && safety.conflict_code) {
      conflicting_items.push({
        cart_item_id: row.cartItem.id,
        dish_id: row.dish.id,
        name: sanitizeText(row.dish.name, "merchant").sanitized,
        reason: safety.conflict_reason,
        code: safety.conflict_code,
      });
    }
  }

  const pricing = calculatePricing(items);
  const budget_comparison = evaluateBudget(pricing.total_amount, user.default_budget);

  let eta_mins: number | null = null;
  let distance_km: number | null = null;
  if (activeRestaurant && items.length > 0) {
    const eta = calculateEtaMins(
      items.map((i) => i.prep_time_mins),
      { lat: user.lat, lng: user.lng },
      { lat: activeRestaurant.lat, lng: activeRestaurant.lng },
    );
    eta_mins = eta.eta_mins;
    distance_km = eta.distance_km;
  }

  const shareValid =
    cart.share_token &&
    (!cart.share_token_expires_at || cart.share_token_expires_at.getTime() > Date.now());

  return {
    restaurant_id: activeRestaurant?.id ?? null,
    restaurant_name: activeRestaurant
      ? sanitizeText(activeRestaurant.name, "merchant").sanitized
      : null,
    share_token: shareValid ? cart.share_token : null,
    share_token_expires_at:
      shareValid && cart.share_token_expires_at
        ? cart.share_token_expires_at.toISOString()
        : null,
    items,
    subtotal: pricing.subtotal,
    gst_amount: pricing.gst_amount,
    total_amount: pricing.total_amount,
    eta_mins,
    distance_km,
    budget_comparison,
    requires_high_value_ack: pricing.requires_high_value_ack,
    conflicting_items,
  };
}

export async function addToCartForUser(user: UserRow, input: AddToCartInput): Promise<CartDTO> {
  const db = getDb();
  const cart = await getOrCreateCart(user.id);

  // Absolute set with quantity === 0 removes the Host's item (and guests' copies when remove_guest_items is set)
  if (input.quantity === 0) {
    await db.transaction(async (tx) => {
      const [lockedCart] = await tx
        .select()
        .from(carts)
        .where(eq(carts.id, cart.id))
        .for("update");

      if (!lockedCart) return;

      const deleted = await tx
        .delete(cartItems)
        .where(
          and(
            eq(cartItems.cart_id, lockedCart.id),
            eq(cartItems.dish_id, input.dish_id),
            input.remove_guest_items ? undefined : eq(cartItems.added_by_name, HOST_AUTHOR_NAME),
          ),
        )
        .returning({ id: cartItems.id });

      if (deleted.length === 0) return;

      const remaining = await tx
        .select({ id: cartItems.id })
        .from(cartItems)
        .where(eq(cartItems.cart_id, lockedCart.id))
        .limit(1);

      if (remaining.length === 0) {
        await tx
          .update(carts)
          .set({
            restaurant_id: null,
            share_token: null,
            share_token_expires_at: null,
            updated_at: new Date(),
          })
          .where(eq(carts.id, lockedCart.id));
      } else {
        await tx
          .update(carts)
          .set({ updated_at: new Date() })
          .where(eq(carts.id, lockedCart.id));
      }
    });

    return getCartDTOForUser(user);
  }

  const [found] = await db
    .select({ dish: dishes, restaurant: restaurants })
    .from(dishes)
    .innerJoin(restaurants, eq(dishes.restaurant_id, restaurants.id))
    .where(eq(dishes.id, input.dish_id))
    .limit(1);

  if (!found) {
    throw new GuardrailError("DISH_NOT_FOUND", `Dish "${input.dish_id}" was not found.`);
  }

  // Enforce ALL backend guardrails before mutating the cart
  assertAllDishGuardrails(found.dish, found.restaurant, user);

  await db.transaction(async (tx) => {
    const [lockedCart] = await tx
      .select()
      .from(carts)
      .where(eq(carts.id, cart.id))
      .for("update");

    if (!lockedCart) throw new Error("Cart disappeared during mutation");

    const existingItems = await tx
      .select({ id: cartItems.id, dishId: cartItems.dish_id })
      .from(cartItems)
      .where(eq(cartItems.cart_id, lockedCart.id));

    const switchingRestaurant =
      existingItems.length > 0 &&
      lockedCart.restaurant_id !== null &&
      lockedCart.restaurant_id !== found.restaurant.id;

    if (switchingRestaurant) {
      if (!input.replace_cart) {
        throw new GuardrailError(
          "CART_RESTAURANT_CONFLICT",
          `Your cart currently has items from another restaurant. Pass replace_cart: true to clear the cart and switch to "${sanitizeText(found.restaurant.name, "merchant").sanitized}".`,
        );
      }
      await tx.delete(cartItems).where(eq(cartItems.cart_id, lockedCart.id));
      await tx
        .update(carts)
        .set({
          restaurant_id: found.restaurant.id,
          share_token: null,
          share_token_expires_at: null,
          updated_at: new Date(),
        })
        .where(eq(carts.id, lockedCart.id));
    } else {
      await tx
        .update(carts)
        .set({
          restaurant_id: found.restaurant.id,
          updated_at: new Date(),
        })
        .where(eq(carts.id, lockedCart.id));
    }

    await tx
      .insert(cartItems)
      .values({
        cart_id: lockedCart.id,
        dish_id: found.dish.id,
        quantity: input.quantity,
        added_by_name: HOST_AUTHOR_NAME,
      })
      .onConflictDoUpdate({
        target: [cartItems.cart_id, cartItems.dish_id, cartItems.added_by_name],
        set: { quantity: input.quantity },
      });
  });

  return getCartDTOForUser(user);
}

export async function removeCartItemForUser(user: UserRow, cartItemId: string): Promise<CartDTO> {
  const db = getDb();
  const cart = await getOrCreateCart(user.id);

  await db.transaction(async (tx) => {
    const [lockedCart] = await tx
      .select()
      .from(carts)
      .where(eq(carts.id, cart.id))
      .for("update");

    if (!lockedCart) return;

    const deleted = await tx
      .delete(cartItems)
      .where(and(eq(cartItems.id, cartItemId), eq(cartItems.cart_id, lockedCart.id)))
      .returning({ id: cartItems.id });

    if (deleted.length === 0) return;

    const remaining = await tx
      .select({ id: cartItems.id })
      .from(cartItems)
      .where(eq(cartItems.cart_id, lockedCart.id))
      .limit(1);

    if (remaining.length === 0) {
      await tx
        .update(carts)
        .set({
          restaurant_id: null,
          share_token: null,
          share_token_expires_at: null,
          updated_at: new Date(),
        })
        .where(eq(carts.id, lockedCart.id));
    } else {
      await tx.update(carts).set({ updated_at: new Date() }).where(eq(carts.id, lockedCart.id));
    }
  });

  return getCartDTOForUser(user);
}

export async function clearCartForUser(user: UserRow): Promise<CartDTO> {
  const db = getDb();
  const cart = await getOrCreateCart(user.id);

  await db.transaction(async (tx) => {
    await tx.delete(cartItems).where(eq(cartItems.cart_id, cart.id));
    await tx
      .update(carts)
      .set({
        restaurant_id: null,
        share_token: null,
        share_token_expires_at: null,
        updated_at: new Date(),
      })
      .where(eq(carts.id, cart.id));
  });

  return getCartDTOForUser(user);
}

export async function createOrRotateShareToken(user: UserRow) {
  const db = getDb();
  const cart = await getOrCreateCart(user.id);
  const token = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + SHARE_TOKEN_TTL_MS);

  await db
    .update(carts)
    .set({
      share_token: token,
      share_token_expires_at: expiresAt,
      updated_at: new Date(),
    })
    .where(eq(carts.id, cart.id));

  return {
    share_token: token,
    expires_at: expiresAt.toISOString(),
  };
}

export async function revokeShareToken(user: UserRow) {
  const db = getDb();
  const cart = await getOrCreateCart(user.id);
  await db
    .update(carts)
    .set({
      share_token: null,
      share_token_expires_at: null,
      updated_at: new Date(),
    })
    .where(eq(carts.id, cart.id));
}

async function resolveActiveSharedCart(token: string) {
  const db = getDb();
  const [found] = await db
    .select({ cart: carts, host: users })
    .from(carts)
    .innerJoin(users, eq(carts.user_id, users.id))
    .where(
      and(
        eq(carts.share_token, token),
        gt(carts.share_token_expires_at, new Date()),
      ),
    )
    .limit(1);

  if (!found) {
    throw new GuardrailError(
      "VALIDATION_ERROR",
      "Group order link is invalid or has expired.",
      { httpStatus: 404 },
    );
  }

  return found;
}

export async function getGroupOrderView(shareToken: string) {
  const db = getDb();
  const { hour: istHour, minute: istMinute } = resolveRuntimeIstTime();
  const { cart, host } = await resolveActiveSharedCart(shareToken);

  const itemsRows = await db
    .select({
      cartItem: cartItems,
      dish: dishes,
      restaurant: restaurants,
    })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dish_id, dishes.id))
    .innerJoin(restaurants, eq(dishes.restaurant_id, restaurants.id))
    .where(eq(cartItems.cart_id, cart.id));

  let restaurantRow: RestaurantRow | null = itemsRows[0]?.restaurant ?? null;
  if (!restaurantRow && cart.restaurant_id) {
    const [r] = await db
      .select()
      .from(restaurants)
      .where(eq(restaurants.id, cart.restaurant_id))
      .limit(1);
    restaurantRow = r ?? null;
  }

  const menuDishes = restaurantRow
    ? await db
        .select()
        .from(dishes)
        .where(eq(dishes.restaurant_id, restaurantRow.id))
    : [];

  const items = itemsRows.map((row) => ({
    id: row.cartItem.id,
    dish_id: row.dish.id,
    name: sanitizeText(row.dish.name, "merchant").sanitized,
    unit_price: row.dish.price,
    quantity: row.cartItem.quantity,
    added_by_name: sanitizeText(row.cartItem.added_by_name, "user").sanitized,
    line_total: row.dish.price * row.cartItem.quantity,
  }));

  const pricing = calculatePricing(items);

  // Never expose host's private email, password, or street address to guests
  return {
    share_token: shareToken,
    expires_at: cart.share_token_expires_at?.toISOString() ?? null,
    host_profile_badges: {
      city: host.city,
      diet: host.diet,
      allergens: normalizeAllergens(host.allergens),
    },
    restaurant: restaurantRow
      ? serializeMerchantRestaurant(restaurantRow, istHour, istMinute)
      : null,
    items,
    subtotal: pricing.subtotal,
    gst_amount: pricing.gst_amount,
    total_amount: pricing.total_amount,
    menu: restaurantRow
      ? menuDishes.map((d) => serializeMerchantDish(d, restaurantRow!, host, istHour, undefined, istMinute))
      : [],
  };
}

export async function addGroupOrderItem(
  shareToken: string,
  input: { dish_id: string; quantity: number; added_by_name: string },
) {
  const db = getDb();
  const { cart, host } = await resolveActiveSharedCart(shareToken);

  const sanitizedGuestName = sanitizeText(input.added_by_name, "user").sanitized.slice(0, 40).trim();
  if (!sanitizedGuestName || sanitizedGuestName.toLowerCase() === HOST_AUTHOR_NAME.toLowerCase()) {
    throw new GuardrailError(
      "VALIDATION_ERROR",
      "Please enter a valid guest display name (cannot be 'Host').",
      { httpStatus: 400 },
    );
  }

  if (input.quantity === 0) {
    await db.transaction(async (tx) => {
      await tx
        .delete(cartItems)
        .where(
          and(
            eq(cartItems.cart_id, cart.id),
            eq(cartItems.dish_id, input.dish_id),
            eq(cartItems.added_by_name, sanitizedGuestName),
          ),
        );

      const remaining = await tx
        .select({ id: cartItems.id })
        .from(cartItems)
        .where(eq(cartItems.cart_id, cart.id))
        .limit(1);

      if (remaining.length === 0) {
        // Reset restaurant lock while keeping share_token alive for the active group page
        await tx
          .update(carts)
          .set({ restaurant_id: null, updated_at: new Date() })
          .where(eq(carts.id, cart.id));
      } else {
        await tx.update(carts).set({ updated_at: new Date() }).where(eq(carts.id, cart.id));
      }
    });
    return getGroupOrderView(shareToken);
  }

  const [found] = await db
    .select({ dish: dishes, restaurant: restaurants })
    .from(dishes)
    .innerJoin(restaurants, eq(dishes.restaurant_id, restaurants.id))
    .where(eq(dishes.id, input.dish_id))
    .limit(1);

  if (!found) {
    throw new GuardrailError("DISH_NOT_FOUND", `Dish "${input.dish_id}" was not found.`);
  }

  // Enforce HOST's allergen, diet, city, availability, and open-store guardrails
  assertAllDishGuardrails(found.dish, found.restaurant, host);

  await db.transaction(async (tx) => {
    const [lockedCart] = await tx
      .select()
      .from(carts)
      .where(eq(carts.id, cart.id))
      .for("update");

    if (!lockedCart) throw new GuardrailError("VALIDATION_ERROR", "Cart not found.");

    // Guests cannot replace or clear the host's cart
    if (lockedCart.restaurant_id && lockedCart.restaurant_id !== found.restaurant.id) {
      throw new GuardrailError(
        "CART_RESTAURANT_CONFLICT",
        "Guests can only add dishes from the host's selected restaurant.",
      );
    }

    if (!lockedCart.restaurant_id) {
      await tx
        .update(carts)
        .set({ restaurant_id: found.restaurant.id, updated_at: new Date() })
        .where(eq(carts.id, lockedCart.id));
    } else {
      await tx
        .update(carts)
        .set({ updated_at: new Date() })
        .where(eq(carts.id, lockedCart.id));
    }

    await tx
      .insert(cartItems)
      .values({
        cart_id: lockedCart.id,
        dish_id: found.dish.id,
        quantity: input.quantity,
        added_by_name: sanitizedGuestName,
      })
      .onConflictDoUpdate({
        target: [cartItems.cart_id, cartItems.dish_id, cartItems.added_by_name],
        set: { quantity: input.quantity },
      });
  });

  return getGroupOrderView(shareToken);
}

export async function previewOrderForUser(
  user: UserRow,
  deliveryInstructionsRaw?: string,
) {
  const db = getDb();
  const cart = await getOrCreateCart(user.id);

  const sanitizedInstructions = deliveryInstructionsRaw
    ? sanitizeText(deliveryInstructionsRaw, "user").sanitized || null
    : null;
  const sanitizedDeliveryAddress = sanitizeText(user.address_text, "user").sanitized;
  const confirmationId = generateId("conf");

  return db.transaction(async (tx) => {
    // Lock cart row FOR UPDATE so concurrent mutations cannot mint a stale confirmation
    const [lockedCart] = await tx
      .select()
      .from(carts)
      .where(eq(carts.id, cart.id))
      .for("update");

    if (!lockedCart) {
      throw new GuardrailError("EMPTY_CART", "Your cart is empty. Add items before previewing an order.");
    }

    const rows = await tx
      .select({
        cartItem: cartItems,
        dish: dishes,
        restaurant: restaurants,
      })
      .from(cartItems)
      .innerJoin(dishes, eq(cartItems.dish_id, dishes.id))
      .innerJoin(restaurants, eq(dishes.restaurant_id, restaurants.id))
      .where(eq(cartItems.cart_id, lockedCart.id));

    if (rows.length === 0) {
      throw new GuardrailError("EMPTY_CART", "Your cart is empty. Add items before previewing an order.");
    }

    const restaurant = rows[0]!.restaurant;
    if (rows.some((r) => r.restaurant.id !== restaurant.id)) {
      throw new GuardrailError(
        "CART_RESTAURANT_CONFLICT",
        "Your cart contains dishes from multiple restaurants. Clear your cart and try again.",
      );
    }

    // Re-run ALL guardrails on every cart item
    for (const row of rows) {
      assertAllDishGuardrails(row.dish, row.restaurant, user);
    }

    const pricing = calculatePricing(
      rows.map((r) => ({ unit_price: r.dish.price, quantity: r.cartItem.quantity })),
    );
    const budget = evaluateBudget(pricing.total_amount, user.default_budget);
    const eta = calculateEtaMins(
      rows.map((r) => r.dish.prep_time_mins),
      { lat: user.lat, lng: user.lng },
      { lat: restaurant.lat, lng: restaurant.lng },
    );

    const cartSnapshotHash = computeCartSnapshotSha256({
      userId: user.id,
      restaurantId: restaurant.id,
      deliveryAddress: sanitizedDeliveryAddress,
      items: rows.map((r) => ({
        dishId: r.dish.id,
        quantity: r.cartItem.quantity,
        unitPrice: r.dish.price,
        addedByName: r.cartItem.added_by_name,
      })),
      deliveryInstructions: sanitizedInstructions,
      subtotal: pricing.subtotal,
      gstAmount: pricing.gst_amount,
      totalAmount: pricing.total_amount,
    });

    // Use PostgreSQL clock as single source of truth across replicas
    await tx
      .update(orderConfirmations)
      .set({ expires_at: sql`now()` })
      .where(
        and(
          eq(orderConfirmations.user_id, user.id),
          isNull(orderConfirmations.used_at),
          sql`${orderConfirmations.expires_at} > now()`,
        ),
      );

    const [createdConfirmation] = await tx
      .insert(orderConfirmations)
      .values({
        id: confirmationId,
        user_id: user.id,
        cart_snapshot_hash: cartSnapshotHash,
        delivery_instructions: sanitizedInstructions,
        subtotal: pricing.subtotal,
        gst_amount: pricing.gst_amount,
        total_amount: pricing.total_amount,
        requires_high_value_ack: pricing.requires_high_value_ack,
        expires_at: sql`now() + (${CONFIRMATION_TTL_MS / 1000} * interval '1 second')`,
      })
      .returning({ expires_at: orderConfirmations.expires_at });

    if (!createdConfirmation) {
      throw new Error("Failed to create order confirmation");
    }

    return {
      confirmation_id: confirmationId,
      expires_at: createdConfirmation.expires_at.toISOString(),
      restaurant_id: restaurant.id,
      restaurant_name: sanitizeText(restaurant.name, "merchant").sanitized,
      delivery_address: sanitizedDeliveryAddress,
      delivery_instructions: sanitizedInstructions,
      items: rows.map((r) => ({
        dish_id: r.dish.id,
        name: sanitizeText(r.dish.name, "merchant").sanitized,
        unit_price: r.dish.price,
        quantity: r.cartItem.quantity,
        added_by_name: sanitizeText(r.cartItem.added_by_name, "user").sanitized,
        line_total: r.dish.price * r.cartItem.quantity,
      })),
      subtotal: pricing.subtotal,
      gst_amount: pricing.gst_amount,
      total_amount: pricing.total_amount,
      eta_mins: eta.eta_mins,
      distance_km: eta.distance_km,
      budget_warning: budget.budget_warning,
      requires_high_value_confirmation: pricing.requires_high_value_ack,
    };
  });
}

export async function placeOrderForUser(
  user: UserRow,
  input: { confirmation_id: string; confirm_high_value?: boolean },
): Promise<OrderDTO> {
  const db = getDb();

  return db.transaction(async (tx) => {
    // 1. Lock the user's cart row FOR UPDATE first (consistent lock order with preview_order)
    const [lockedCart] = await tx
      .select()
      .from(carts)
      .where(eq(carts.user_id, user.id))
      .for("update");

    // 2. Atomically claim the confirmation row using PostgreSQL's authoritative clock
    //    (checked before EMPTY_CART so invalid/expired/used IDs always return exact CONFIRMATION_* codes)
    const [claimed] = await tx
      .update(orderConfirmations)
      .set({ used_at: sql`now()` })
      .where(
        and(
          eq(orderConfirmations.id, input.confirmation_id),
          eq(orderConfirmations.user_id, user.id),
          isNull(orderConfirmations.used_at),
          sql`${orderConfirmations.expires_at} > now()`,
        ),
      )
      .returning();

    if (!claimed) {
      const [existing] = await tx
        .select()
        .from(orderConfirmations)
        .where(
          and(
            eq(orderConfirmations.id, input.confirmation_id),
            eq(orderConfirmations.user_id, user.id),
          ),
        )
        .limit(1);

      if (!existing) {
        throw new GuardrailError(
          "CONFIRMATION_INVALID",
          "Confirmation ID is invalid or does not belong to you.",
        );
      }
      if (existing.used_at !== null) {
        // Return the order it created, so a client that lost the first response does not order twice
        const [placed] = await tx
          .select()
          .from(orders)
          .where(and(eq(orders.confirmation_id, existing.id), eq(orders.user_id, user.id)))
          .limit(1);
        throw new GuardrailError(
          "CONFIRMATION_ALREADY_USED",
          placed
            ? `This confirmation ID was already used to place order "${placed.id}". Do not place it again; use track_order for its status.`
            : "This confirmation ID has already been used.",
          placed ? { extra: { order: toOrderDTO(placed) } } : undefined,
        );
      }
      throw new GuardrailError(
        "CONFIRMATION_EXPIRED",
        "This confirmation ID has expired. Please preview your order again.",
      );
    }

    if (!lockedCart) {
      throw new GuardrailError("EMPTY_CART", "Your cart is empty.");
    }

    // 3. Load current cart items, dishes, and restaurant
    const rows = await tx
      .select({
        cartItem: cartItems,
        dish: dishes,
        restaurant: restaurants,
      })
      .from(cartItems)
      .innerJoin(dishes, eq(cartItems.dish_id, dishes.id))
      .innerJoin(restaurants, eq(dishes.restaurant_id, restaurants.id))
      .where(eq(cartItems.cart_id, lockedCart.id));

    if (rows.length === 0) {
      throw new GuardrailError("EMPTY_CART", "Your cart is empty.");
    }

    const restaurant = rows[0]!.restaurant;
    if (rows.some((r) => r.restaurant.id !== restaurant.id)) {
      throw new GuardrailError(
        "CART_RESTAURANT_CONFLICT",
        "Your cart contains dishes from multiple restaurants. Clear your cart and try again.",
      );
    }

    const pricing = calculatePricing(
      rows.map((r) => ({ unit_price: r.dish.price, quantity: r.cartItem.quantity })),
    );

    // 4. Verify cryptographic cart snapshot hash
    const sanitizedDeliveryAddress = sanitizeText(user.address_text, "user").sanitized;
    const currentHash = computeCartSnapshotSha256({
      userId: user.id,
      restaurantId: restaurant.id,
      deliveryAddress: sanitizedDeliveryAddress,
      items: rows.map((r) => ({
        dishId: r.dish.id,
        quantity: r.cartItem.quantity,
        unitPrice: r.dish.price,
        addedByName: r.cartItem.added_by_name,
      })),
      deliveryInstructions: claimed.delivery_instructions,
      subtotal: pricing.subtotal,
      gstAmount: pricing.gst_amount,
      totalAmount: pricing.total_amount,
    });

    if (currentHash !== claimed.cart_snapshot_hash) {
      throw new GuardrailError(
        "CART_CHANGED",
        "Your cart, delivery address, or prices changed since previewing. Please call preview_order again.",
      );
    }

    // 5. Re-run ALL guardrails inside the transaction before prompting for high-value ack
    for (const row of rows) {
      assertAllDishGuardrails(row.dish, row.restaurant, user);
    }

    // 6. High-value (> ₹2,000) re-confirmation gate — rolling back leaves the confirmation unused
    if (claimed.requires_high_value_ack && input.confirm_high_value !== true) {
      throw new GuardrailError(
        "HIGH_VALUE_CONFIRMATION_REQUIRED",
        `Orders over ₹2,000 (total ₹${pricing.total_amount}) require explicit confirmation with confirm_high_value: true.`,
      );
    }

    // 7. Insert immutable order snapshot
    const eta = calculateEtaMins(
      rows.map((r) => r.dish.prep_time_mins),
      { lat: user.lat, lng: user.lng },
      { lat: restaurant.lat, lng: restaurant.lng },
    );

    const itemsSnapshot: OrderSnapshotItem[] = rows.map((r) => ({
      dish_id: r.dish.id,
      name: sanitizeText(r.dish.name, "merchant").sanitized,
      unit_price: r.dish.price,
      quantity: r.cartItem.quantity,
      added_by_name: sanitizeText(r.cartItem.added_by_name, "user").sanitized,
      line_total: r.dish.price * r.cartItem.quantity,
    }));

    const orderId = generateId("ord");
    const [inserted] = await tx
      .insert(orders)
      .values({
        id: orderId,
        user_id: user.id,
        restaurant_id: restaurant.id,
        restaurant_name: sanitizeText(restaurant.name, "merchant").sanitized,
        delivery_address: sanitizeText(user.address_text, "user").sanitized,
        confirmation_id: claimed.id,
        items_snapshot: itemsSnapshot,
        subtotal: pricing.subtotal,
        gst_amount: pricing.gst_amount,
        total_amount: pricing.total_amount,
        eta_mins: eta.eta_mins,
        status: "PLACED",
        delivery_instructions: claimed.delivery_instructions,
      })
      .returning();

    if (!inserted) {
      throw new Error("Failed to insert order");
    }

    // 8. Clear cart items, restaurant lock, and share token
    await tx.delete(cartItems).where(eq(cartItems.cart_id, lockedCart.id));
    await tx
      .update(carts)
      .set({
        restaurant_id: null,
        share_token: null,
        share_token_expires_at: null,
        updated_at: new Date(),
      })
      .where(eq(carts.id, lockedCart.id));

    return toOrderDTO(inserted);
  });
}

export async function listOrdersForUser(user: UserRow): Promise<OrderDTO[]> {
  const db = getDb();
  const rows = await db
    .select()
    .from(orders)
    .where(eq(orders.user_id, user.id))
    .orderBy(desc(orders.placed_at));

  const results: OrderDTO[] = [];
  for (const row of rows) {
    const synced = await syncOrderStatus(row, db);
    results.push(synced.dto);
  }
  return results;
}

export async function getOrderByIdForUser(user: UserRow, orderId: string): Promise<OrderDTO> {
  const db = getDb();
  const [row] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.user_id, user.id)))
    .limit(1);

  if (!row) {
    throw new GuardrailError("ORDER_NOT_FOUND", `Order "${orderId}" was not found.`);
  }

  const synced = await syncOrderStatus(row, db);
  return synced.dto;
}

export async function trackOrderForUser(user: UserRow, orderId?: string): Promise<OrderDTO> {
  if (orderId) {
    return getOrderByIdForUser(user, orderId);
  }

  const db = getDb();
  const rows = await db
    .select()
    .from(orders)
    .where(eq(orders.user_id, user.id))
    .orderBy(desc(orders.placed_at))
    .limit(20);

  if (rows.length === 0) {
    throw new GuardrailError("ORDER_NOT_FOUND", "You have not placed any orders yet.");
  }

  const syncedAll: OrderDTO[] = [];
  for (const row of rows) {
    const synced = await syncOrderStatus(row, db);
    syncedAll.push(synced.dto);
  }

  // Prefer latest active order; fall back to latest order of any status
  const active = syncedAll.find(
    (o) => o.status !== "DELIVERED" && o.status !== "CANCELLED",
  );
  return active ?? syncedAll[0]!;
}

export async function cancelOrderForUser(
  user: UserRow,
  orderId: string,
  reason?: string,
): Promise<OrderDTO> {
  const db = getDb();
  const sanitizedReason = reason
    ? sanitizeText(reason, "user").sanitized || null
    : null;

  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.user_id, user.id)))
      .for("update")
      .limit(1);

    if (!row) {
      throw new GuardrailError("ORDER_NOT_FOUND", `Order "${orderId}" was not found.`);
    }

    const now = new Date();
    const synced = await syncOrderStatus(row, tx, now);
    if (!canCancelOrder(synced.dto.status)) {
      throw new GuardrailError(
        "ORDER_CANNOT_BE_CANCELLED",
        `Order "${orderId}" is already ${synced.dto.status} and can only be cancelled while PLACED or ACCEPTED.`,
      );
    }

    const [updated] = await tx
      .update(orders)
      .set({
        status: "CANCELLED",
        cancellation_reason: sanitizedReason,
        cancelled_at: now,
        updated_at: now,
      })
      .where(
        and(
          eq(orders.id, row.id),
          eq(orders.user_id, user.id),
          inArray(orders.status, ["PLACED", "ACCEPTED"]),
        ),
      )
      .returning();

    if (!updated) {
      const [latest] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.id, orderId), eq(orders.user_id, user.id)))
        .limit(1);
      if (!latest) {
        throw new GuardrailError("ORDER_NOT_FOUND", `Order "${orderId}" was not found.`);
      }
      throw new GuardrailError(
        "ORDER_CANNOT_BE_CANCELLED",
        `Order "${orderId}" is already ${latest.status} and can only be cancelled while PLACED or ACCEPTED.`,
      );
    }

    return toOrderDTO(updated, now);
  });
}

const PREFERENCE_HISTORY_SCAN_LIMIT = 50;

export async function getOrderPreferencesForUser(
  user: UserRow,
  options?: { include_other_cities?: boolean; limit?: number },
): Promise<OrderPreferencesMemoryDTO> {
  const db = getDb();
  const { hour: istHour, minute: istMinute } = resolveRuntimeIstTime();
  const now = new Date();

  const orderRows = await db
    .select()
    .from(orders)
    .where(and(eq(orders.user_id, user.id), ne(orders.status, "CANCELLED")))
    .orderBy(desc(orders.placed_at))
    .limit(PREFERENCE_HISTORY_SCAN_LIMIT);

  if (orderRows.length === 0) {
    return aggregateOrderPreferences({
      user,
      orders: [],
      restaurantsById: new Map(),
      dishesById: new Map(),
      istHour,
      istMinute,
      now,
      includeOtherCities: options?.include_other_cities,
      limit: options?.limit,
    });
  }

  const restaurantIds = [...new Set(orderRows.map((r) => r.restaurant_id))];
  const dishIds = [
    ...new Set(
      orderRows.flatMap((r) => r.items_snapshot.map((i) => i.dish_id)).filter(Boolean),
    ),
  ];

  const [restRows, dishRows] = await Promise.all([
    restaurantIds.length > 0
      ? db.select().from(restaurants).where(inArray(restaurants.id, restaurantIds))
      : Promise.resolve([]),
    dishIds.length > 0
      ? db.select().from(dishes).where(inArray(dishes.id, dishIds))
      : Promise.resolve([]),
  ]);

  const restaurantsById = new Map(restRows.map((r) => [r.id, r]));
  const dishesById = new Map(dishRows.map((d) => [d.id, d]));

  return aggregateOrderPreferences({
    user,
    orders: orderRows.map((r) => ({
      id: r.id,
      restaurant_id: r.restaurant_id,
      restaurant_name: r.restaurant_name,
      items_snapshot: r.items_snapshot,
      total_amount: r.total_amount,
      status: r.status,
      placed_at: r.placed_at,
    })),
    restaurantsById,
    dishesById,
    istHour,
    istMinute,
    now,
    includeOtherCities: options?.include_other_cities,
    limit: options?.limit,
  });
}

export async function getChatHistoryForUser(
  userId: string,
  conversationId?: string,
): Promise<{ conversation_id: string | null; messages: ChatMessageDTO[] }> {
  const db = getDb();

  let targetConversationId = conversationId;
  if (!targetConversationId) {
    const [latest] = await db
      .select({ conversation_id: chatMessages.conversation_id })
      .from(chatMessages)
      .where(eq(chatMessages.user_id, userId))
      .orderBy(desc(chatMessages.created_at))
      .limit(1);
    targetConversationId = latest?.conversation_id;
  }

  if (!targetConversationId) {
    return { conversation_id: null, messages: [] };
  }

  const rows = await db
    .select()
    .from(chatMessages)
    .where(
      and(
        eq(chatMessages.user_id, userId),
        eq(chatMessages.conversation_id, targetConversationId),
      ),
    )
    .orderBy(chatMessages.created_at);

  return {
    conversation_id: targetConversationId,
    messages: rows.map((m) => ({
      id: m.id,
      conversation_id: m.conversation_id,
      role: m.role,
      content: m.content,
      tool_traces: m.tool_traces ?? null,
      created_at: m.created_at.toISOString(),
    })),
  };
}

export async function appendChatMessage(input: {
  userId: string;
  conversationId: string;
  role: "user" | "assistant" | "system";
  content: string;
  toolTraces?: ToolTraceDTO[] | null;
}) {
  const db = getDb();
  const [inserted] = await db
    .insert(chatMessages)
    .values({
      user_id: input.userId,
      conversation_id: input.conversationId,
      role: input.role,
      content: input.content,
      tool_traces: input.toolTraces ?? null,
    })
    .returning();
  return inserted;
}

export async function clearChatHistoryForUser(userId: string, conversationId?: string) {
  const db = getDb();
  if (conversationId) {
    await db
      .delete(chatMessages)
      .where(
        and(
          eq(chatMessages.user_id, userId),
          eq(chatMessages.conversation_id, conversationId),
        ),
      );
  } else {
    await db.delete(chatMessages).where(eq(chatMessages.user_id, userId));
  }
}
