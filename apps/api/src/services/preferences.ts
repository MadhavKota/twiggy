import {
  computeOrderStatusFromElapsed,
  normalizeCity,
  sanitizeText,
  type FavoriteRestaurantMemoryDTO,
  type GlobalUsualItemMemoryDTO,
  type McpErrorCode,
  type MealSlot,
  type OrderPreferencesMemoryDTO,
  type OrderSnapshotItem,
  type OrderStatus,
  type RecentOrderItemMemoryDTO,
  type RecentOrderMemoryDTO,
  type UsualItemMemoryDTO,
} from "@twiggy/shared";
import {
  evaluateDishSafetyAnnotation,
  isRestaurantTakingOrders,
  type GuardrailDishContext,
  type GuardrailRestaurantContext,
  type GuardrailUserContext,
} from "./guardrails.js";

const HOST_AUTHOR_NAME = "Host";
const DEFAULT_LIMIT = 5;
const MAX_LIMIT = 10;

export interface PreferenceOrderInput {
  id: string;
  restaurant_id: string;
  restaurant_name: string;
  items_snapshot: OrderSnapshotItem[];
  total_amount: number;
  status: OrderStatus;
  placed_at: Date;
}

export interface PreferenceDishInput extends GuardrailDishContext {
  price: number;
}

export interface AggregateOrderPreferencesInput {
  user: GuardrailUserContext;
  orders: PreferenceOrderInput[];
  restaurantsById: Map<string, GuardrailRestaurantContext>;
  dishesById: Map<string, PreferenceDishInput>;
  istHour: number;
  istMinute?: number;
  now?: Date;
  includeOtherCities?: boolean;
  limit?: number;
}

export function getIstHourFromDate(date: Date): number {
  const hourStr = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    hour12: false,
  }).format(date);
  return Number(hourStr) % 24;
}

export function getMealSlotForIstHour(hour: number): MealSlot {
  const normalized = ((Math.floor(hour) % 24) + 24) % 24;
  if (normalized >= 5 && normalized < 11) return "breakfast";
  if (normalized >= 11 && normalized < 16) return "lunch";
  if (normalized >= 16 && normalized < 19) return "snacks";
  if (normalized >= 19 && normalized < 23) return "dinner";
  return "late_night";
}

function sanitizeMerchantName(raw: string): string {
  return sanitizeText(raw, "merchant").sanitized || "[redacted merchant text]";
}

function isHostOrderItem(item: OrderSnapshotItem): boolean {
  const author = typeof item.added_by_name === "string" ? item.added_by_name.trim() : "";
  return !author || author.toLowerCase() === HOST_AUTHOR_NAME.toLowerCase();
}

function computeTypicalQuantity(quantitiesNewestFirst: number[]): number {
  if (quantitiesNewestFirst.length === 0) return 1;
  const counts = new Map<number, number>();
  for (const qty of quantitiesNewestFirst) {
    const safeQty = Math.max(1, Math.round(qty));
    counts.set(safeQty, (counts.get(safeQty) ?? 0) + 1);
  }
  let bestQty = Math.max(1, Math.round(quantitiesNewestFirst[0]!));
  let bestCount = 0;
  for (const qty of quantitiesNewestFirst) {
    const safeQty = Math.max(1, Math.round(qty));
    const count = counts.get(safeQty) ?? 0;
    if (count > bestCount) {
      bestCount = count;
      bestQty = safeQty;
    }
  }
  return bestQty;
}

function evaluateMemoryItem(params: {
  dishId: string;
  fallbackName: string;
  restaurant: GuardrailRestaurantContext | undefined;
  dish: PreferenceDishInput | undefined;
  user: GuardrailUserContext;
  istHour: number;
  istMinute?: number;
}): {
  name: string;
  current_price: number | null;
  is_available: boolean;
  safe_for_user: boolean;
  conflict_code: McpErrorCode | null;
  conflict_reason: string | null;
} {
  const { dishId, fallbackName, restaurant, dish, user, istHour, istMinute } = params;
  const name = sanitizeMerchantName(dish?.name ?? fallbackName);

  if (!restaurant) {
    return {
      name,
      current_price: dish ? dish.price : null,
      is_available: false,
      safe_for_user: false,
      conflict_code: "RESTAURANT_NOT_FOUND",
      conflict_reason: "This restaurant is no longer available.",
    };
  }

  if (!dish) {
    return {
      name,
      current_price: null,
      is_available: false,
      safe_for_user: false,
      conflict_code: "DISH_NOT_FOUND",
      conflict_reason: `Dish "${dishId}" is no longer on the menu.`,
    };
  }

  const safety = evaluateDishSafetyAnnotation(dish, restaurant, user, {
    istHour,
    istMinute,
    ignoreOpenHours: true,
  });

  return {
    name,
    current_price: dish.price,
    is_available: dish.is_available,
    safe_for_user: safety.safe_for_user,
    conflict_code: safety.conflict_code,
    conflict_reason: safety.conflict_reason,
  };
}

interface ItemAccumulator {
  restaurant_id: string;
  restaurant_name: string;
  restaurant_city: string | null;
  matches_user_city: boolean;
  is_open_now: boolean;
  dish_id: string;
  name: string;
  order_count: number;
  quantitiesNewestFirst: number[];
  last_ordered_at: string;
  lastOrderedMs: number;
  mealSlots: Set<MealSlot>;
  current_price: number | null;
  is_available: boolean;
  safe_for_user: boolean;
  conflict_code: McpErrorCode | null;
  conflict_reason: string | null;
}

interface RestaurantAccumulator {
  restaurant_id: string;
  restaurant_name: string;
  restaurant_city: string | null;
  matches_user_city: boolean;
  is_open_now: boolean;
  order_count: number;
  last_ordered_at: string;
  lastOrderedMs: number;
  items: Map<string, ItemAccumulator>;
}

/**
 * Pure preference-memory aggregator built from past non-cancelled orders.
 *
 * - Excludes CANCELLED orders and group-order guest items (`added_by_name !== "Host"`).
 * - Ranks restaurants and dishes by distinct order frequency, not just recency.
 * - Cross-checks every dish against current user city, diet, allergens, availability, and IST open hours.
 * - Re-sanitizes all merchant strings at read time.
 */
export function aggregateOrderPreferences(
  input: AggregateOrderPreferencesInput,
): OrderPreferencesMemoryDTO {
  const now = input.now ?? new Date();
  const includeOtherCities = input.includeOtherCities ?? false;
  const limit = Math.min(MAX_LIMIT, Math.max(1, Math.floor(input.limit ?? DEFAULT_LIMIT)));
  const currentMealSlot = getMealSlotForIstHour(input.istHour);
  const canonicalUserCity =
    normalizeCity(input.user.city)?.canonical ?? input.user.city.trim().toLowerCase();

  const nonCancelledSorted = input.orders
    .filter((o) => o.status !== "CANCELLED")
    .sort((a, b) => b.placed_at.getTime() - a.placed_at.getTime());

  const restaurantStats = new Map<string, RestaurantAccumulator>();
  const globalItemStats = new Map<string, ItemAccumulator>();
  const recentOrders: RecentOrderMemoryDTO[] = [];

  for (const order of nonCancelledSorted) {
    const rest = input.restaurantsById.get(order.restaurant_id);
    const restaurantName = sanitizeMerchantName(rest?.name ?? order.restaurant_name);
    const restaurantCity = rest
      ? normalizeCity(rest.city)?.canonical ?? rest.city
      : null;
    const matchesUserCity = restaurantCity
      ? (normalizeCity(restaurantCity)?.canonical ?? restaurantCity.toLowerCase()) ===
        canonicalUserCity
      : false;

    if (!includeOtherCities && !matchesUserCity) {
      continue;
    }

    const isOpenNow = rest
      ? isRestaurantTakingOrders(rest, input.istHour, input.istMinute ?? 0)
      : false;
    const placedAtIso = order.placed_at.toISOString();
    const placedAtMs = order.placed_at.getTime();
    const mealSlot = getMealSlotForIstHour(getIstHourFromDate(order.placed_at));
    const effectiveStatus = computeOrderStatusFromElapsed(order.placed_at, order.status, now);

    let excludedGuestItemCount = 0;
    const hostItemsByDish = new Map<
      string,
      { dish_id: string; name: string; quantity: number; unit_price: number }
    >();

    for (const rawItem of order.items_snapshot) {
      if (!isHostOrderItem(rawItem)) {
        excludedGuestItemCount += 1;
        continue;
      }
      const existing = hostItemsByDish.get(rawItem.dish_id);
      if (existing) {
        existing.quantity += rawItem.quantity;
      } else {
        hostItemsByDish.set(rawItem.dish_id, {
          dish_id: rawItem.dish_id,
          name: rawItem.name,
          quantity: rawItem.quantity,
          unit_price: rawItem.unit_price,
        });
      }
    }

    const evaluatedItems: RecentOrderItemMemoryDTO[] = [];
    for (const item of hostItemsByDish.values()) {
      const dish = input.dishesById.get(item.dish_id);
      const evaluation = evaluateMemoryItem({
        dishId: item.dish_id,
        fallbackName: item.name,
        restaurant: rest,
        dish,
        user: input.user,
        istHour: input.istHour,
        istMinute: input.istMinute,
      });

      evaluatedItems.push({
        dish_id: item.dish_id,
        name: evaluation.name,
        quantity: item.quantity,
        unit_price: item.unit_price,
        current_price: evaluation.current_price,
        is_available: evaluation.is_available,
        safe_for_user: evaluation.safe_for_user,
        conflict_code: evaluation.conflict_code,
        conflict_reason: evaluation.conflict_reason,
      });
    }

    // Track restaurant & item frequency using orders where the host ordered at least one item
    if (evaluatedItems.length > 0) {
      let restAcc = restaurantStats.get(order.restaurant_id);
      if (!restAcc) {
        restAcc = {
          restaurant_id: order.restaurant_id,
          restaurant_name: restaurantName,
          restaurant_city: restaurantCity,
          matches_user_city: matchesUserCity,
          is_open_now: isOpenNow,
          order_count: 0,
          last_ordered_at: placedAtIso,
          lastOrderedMs: placedAtMs,
          items: new Map(),
        };
        restaurantStats.set(order.restaurant_id, restAcc);
      }
      restAcc.order_count += 1;
      if (placedAtMs > restAcc.lastOrderedMs) {
        restAcc.lastOrderedMs = placedAtMs;
        restAcc.last_ordered_at = placedAtIso;
      }

      for (const item of evaluatedItems) {
        const updateItemAcc = (map: Map<string, ItemAccumulator>, key: string) => {
          let acc = map.get(key);
          if (!acc) {
            acc = {
              restaurant_id: order.restaurant_id,
              restaurant_name: restaurantName,
              restaurant_city: restaurantCity,
              matches_user_city: matchesUserCity,
              is_open_now: isOpenNow,
              dish_id: item.dish_id,
              name: item.name,
              order_count: 0,
              quantitiesNewestFirst: [],
              last_ordered_at: placedAtIso,
              lastOrderedMs: placedAtMs,
              mealSlots: new Set(),
              current_price: item.current_price,
              is_available: item.is_available,
              safe_for_user: item.safe_for_user,
              conflict_code: item.conflict_code,
              conflict_reason: item.conflict_reason,
            };
            map.set(key, acc);
          }
          acc.order_count += 1;
          acc.quantitiesNewestFirst.push(item.quantity);
          acc.mealSlots.add(mealSlot);
          if (placedAtMs > acc.lastOrderedMs) {
            acc.lastOrderedMs = placedAtMs;
            acc.last_ordered_at = placedAtIso;
          }
        };

        updateItemAcc(restAcc.items, item.dish_id);
        updateItemAcc(globalItemStats, `${order.restaurant_id}::${item.dish_id}`);
      }
    }

    if (recentOrders.length < limit) {
      const allItemsReorderable =
        matchesUserCity &&
        isOpenNow &&
        evaluatedItems.length > 0 &&
        evaluatedItems.every((i) => i.is_available && i.safe_for_user);

      recentOrders.push({
        order_id: order.id,
        restaurant_id: order.restaurant_id,
        restaurant_name: restaurantName,
        restaurant_city: restaurantCity,
        matches_user_city: matchesUserCity,
        is_open_now: isOpenNow,
        status: effectiveStatus,
        meal_slot: mealSlot,
        items: evaluatedItems,
        excluded_guest_item_count: excludedGuestItemCount,
        all_items_reorderable: allItemsReorderable,
        total_amount: order.total_amount,
        placed_at: placedAtIso,
      });
    }
  }

  const toUsualItemDTO = (acc: ItemAccumulator): UsualItemMemoryDTO => ({
    dish_id: acc.dish_id,
    name: acc.name,
    order_count: acc.order_count,
    typical_quantity: computeTypicalQuantity(acc.quantitiesNewestFirst),
    last_ordered_at: acc.last_ordered_at,
    meal_slots: [...acc.mealSlots],
    current_price: acc.current_price,
    is_available: acc.is_available,
    safe_for_user: acc.safe_for_user,
    conflict_code: acc.conflict_code,
    conflict_reason: acc.conflict_reason,
  });

  const topRestaurants: FavoriteRestaurantMemoryDTO[] = [...restaurantStats.values()]
    .map((restAcc) => {
      const usualItems = [...restAcc.items.values()]
        .sort((a, b) => {
          const aReorderable = a.is_available && a.safe_for_user ? 1 : 0;
          const bReorderable = b.is_available && b.safe_for_user ? 1 : 0;
          if (bReorderable !== aReorderable) return bReorderable - aReorderable;
          if (b.order_count !== a.order_count) return b.order_count - a.order_count;
          return b.lastOrderedMs - a.lastOrderedMs;
        })
        .slice(0, 5)
        .map(toUsualItemDTO);

      const usualReorderable =
        restAcc.matches_user_city &&
        restAcc.is_open_now &&
        usualItems.some((i) => i.is_available && i.safe_for_user);

      return {
        restaurant_id: restAcc.restaurant_id,
        restaurant_name: restAcc.restaurant_name,
        restaurant_city: restAcc.restaurant_city,
        matches_user_city: restAcc.matches_user_city,
        is_open_now: restAcc.is_open_now,
        order_count: restAcc.order_count,
        last_ordered_at: restAcc.last_ordered_at,
        usual_items: usualItems,
        usual_reorderable: usualReorderable,
        _lastOrderedMs: restAcc.lastOrderedMs,
      };
    })
    .sort((a, b) => {
      if (a.matches_user_city !== b.matches_user_city) {
        return a.matches_user_city ? -1 : 1;
      }
      if (b.order_count !== a.order_count) return b.order_count - a.order_count;
      if (a.usual_reorderable !== b.usual_reorderable) {
        return a.usual_reorderable ? -1 : 1;
      }
      return b._lastOrderedMs - a._lastOrderedMs;
    })
    .slice(0, limit)
    .map(({ _lastOrderedMs: _, ...rest }) => rest);

  const usualItems: GlobalUsualItemMemoryDTO[] = [...globalItemStats.values()]
    .sort((a, b) => {
      if (a.matches_user_city !== b.matches_user_city) {
        return a.matches_user_city ? -1 : 1;
      }
      const aReorderable = a.is_open_now && a.is_available && a.safe_for_user ? 1 : 0;
      const bReorderable = b.is_open_now && b.is_available && b.safe_for_user ? 1 : 0;
      if (bReorderable !== aReorderable) return bReorderable - aReorderable;
      const aMealMatch = a.mealSlots.has(currentMealSlot) ? 1 : 0;
      const bMealMatch = b.mealSlots.has(currentMealSlot) ? 1 : 0;
      if (bMealMatch !== aMealMatch) return bMealMatch - aMealMatch;
      if (b.order_count !== a.order_count) return b.order_count - a.order_count;
      return b.lastOrderedMs - a.lastOrderedMs;
    })
    .slice(0, limit)
    .map((acc) => ({
      ...toUsualItemDTO(acc),
      restaurant_id: acc.restaurant_id,
      restaurant_name: acc.restaurant_name,
      restaurant_city: acc.restaurant_city,
      matches_user_city: acc.matches_user_city,
      is_open_now: acc.is_open_now,
    }));

  return {
    analyzed_order_count: nonCancelledSorted.length,
    current_meal_slot: currentMealSlot,
    top_restaurants: topRestaurants,
    usual_items: usualItems,
    recent_orders: recentOrders,
  };
}
