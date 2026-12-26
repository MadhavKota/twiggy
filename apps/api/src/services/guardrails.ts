import crypto from "node:crypto";
import {
  canonicalizeCartSnapshot,
  checkAllergenSafety,
  checkDietSafety,
  getCurrentIstTime,
  isRestaurantOpenAtHour,
  normalizeCity,
  sanitizeText,
  type AllergenKey,
  type CanonicalCartSnapshotInput,
  type Diet,
  type DishDietType,
  type McpErrorCode,
  type ToolErrorPayload,
} from "@twiggy/shared";
import { getEnv } from "../env.js";

export class GuardrailError extends Error {
  readonly code: McpErrorCode;
  readonly httpStatus: number;
  readonly blockedAllergens?: AllergenKey[];
  readonly extra?: Record<string, unknown>;

  constructor(
    code: McpErrorCode,
    message: string,
    options?: {
      httpStatus?: number;
      blockedAllergens?: AllergenKey[];
      extra?: Record<string, unknown>;
    },
  ) {
    super(message);
    this.name = "GuardrailError";
    this.code = code;
    this.httpStatus = options?.httpStatus ?? defaultHttpStatusForCode(code);
    this.blockedAllergens = options?.blockedAllergens;
    this.extra = options?.extra;
  }

  toPayload(): ToolErrorPayload {
    return {
      ok: false,
      code: this.code,
      message: this.message,
      ...(this.blockedAllergens ? { blocked_allergens: this.blockedAllergens } : {}),
      ...(this.extra ?? {}),
    };
  }
}

function defaultHttpStatusForCode(code: McpErrorCode): number {
  switch (code) {
    case "UNAUTHORIZED":
      return 401;
    case "RESTAURANT_NOT_FOUND":
    case "DISH_NOT_FOUND":
    case "ORDER_NOT_FOUND":
      return 404;
    case "CART_RESTAURANT_CONFLICT":
    case "CART_CHANGED":
    case "CONFIRMATION_ALREADY_USED":
    case "ORDER_CANNOT_BE_CANCELLED":
      return 409;
    case "INTERNAL_ERROR":
      return 500;
    case "VALIDATION_ERROR":
    case "EMPTY_CART":
    case "CONFIRMATION_INVALID":
    case "CONFIRMATION_EXPIRED":
    case "HIGH_VALUE_CONFIRMATION_REQUIRED":
      return 400;
    default:
      return 422;
  }
}

export interface GuardrailUserContext {
  city: string;
  diet: Diet;
  allergens: readonly string[];
}

export interface GuardrailRestaurantContext {
  id: string;
  name: string;
  city: string;
  is_open: boolean;
  open_hour: number;
  open_minute?: number;
  close_hour: number;
  close_minute?: number;
}

export interface GuardrailDishContext {
  id: string;
  name: string;
  raw_description?: string | null;
  sanitized_description: string;
  diet_type: DishDietType;
  is_jain_friendly: boolean;
  allergens: readonly string[];
  is_available: boolean;
}

function sanitizeMerchantLabel(value: string): string {
  return sanitizeText(value, "merchant").sanitized || "[redacted merchant text]";
}

export function assertAllergenSafe(
  dish: GuardrailDishContext,
  user: GuardrailUserContext,
): void {
  const result = checkAllergenSafety(dish, user.allergens);
  if (!result.safe) {
    throw new GuardrailError("ALLERGEN_VIOLATION", result.message, {
      blockedAllergens: result.blockedAllergens,
    });
  }
}

export function assertDietSafe(
  dish: GuardrailDishContext,
  user: GuardrailUserContext,
): void {
  const result = checkDietSafety(dish, user.diet);
  if (!result.safe) {
    throw new GuardrailError("DIET_VIOLATION", result.message);
  }
}

export function assertSameCity(
  restaurant: GuardrailRestaurantContext,
  user: GuardrailUserContext,
): void {
  const userCity = normalizeCity(user.city)?.canonical ?? user.city.trim().toLowerCase();
  const restCity = normalizeCity(restaurant.city)?.canonical ?? restaurant.city.trim().toLowerCase();
  if (userCity !== restCity) {
    throw new GuardrailError(
      "CITY_MISMATCH",
      `"${sanitizeMerchantLabel(restaurant.name)}" is in ${sanitizeMerchantLabel(restaurant.city)}, which does not match your delivery city (${user.city}).`,
    );
  }
}

export function assertDishAvailable(dish: GuardrailDishContext): void {
  if (!dish.is_available) {
    throw new GuardrailError(
      "DISH_UNAVAILABLE",
      `"${sanitizeMerchantLabel(dish.name)}" is currently unavailable.`,
    );
  }
}

export function resolveRuntimeIstTime(
  overrideHour?: number,
  overrideMinute?: number,
): { hour: number; minute: number } {
  if (typeof overrideHour === "number") {
    return { hour: overrideHour, minute: overrideMinute ?? 0 };
  }
  try {
    const env = getEnv();
    return getCurrentIstTime({
      nodeEnv: env.NODE_ENV,
      devFixedIstHour: env.DEV_FIXED_IST_HOUR,
    });
  } catch {
    return getCurrentIstTime({
      nodeEnv: process.env.NODE_ENV,
      devFixedIstHour: process.env.DEV_FIXED_IST_HOUR,
    });
  }
}

/**
 * The dataset's `is_open` flag decides whether a restaurant takes orders. Its listed opening hours
 * are only enforced as well when ENFORCE_OPEN_HOURS=true; otherwise every order fails overnight.
 */
function openHoursEnforced(): boolean {
  try {
    return getEnv().ENFORCE_OPEN_HOURS === "true";
  } catch {
    return process.env.ENFORCE_OPEN_HOURS === "true";
  }
}

export function isRestaurantTakingOrders(
  restaurant: Pick<
    GuardrailRestaurantContext,
    "is_open" | "open_hour" | "open_minute" | "close_hour" | "close_minute"
  >,
  istHour: number,
  istMinute = 0,
): boolean {
  if (!restaurant.is_open) return false;
  return !openHoursEnforced() || isRestaurantOpenAtHour(restaurant, istHour, istMinute);
}

function formatHourMinute(hour: number, minute = 0): string {
  return `${hour}:${String(minute).padStart(2, "0")}`;
}

export function assertRestaurantOpen(
  restaurant: GuardrailRestaurantContext,
  istHour?: number,
  istMinute?: number,
): void {
  if (!restaurant.is_open) {
    throw new GuardrailError(
      "RESTAURANT_CLOSED",
      `"${sanitizeMerchantLabel(restaurant.name)}" is currently closed and not taking orders.`,
    );
  }
  const { hour, minute } = resolveRuntimeIstTime(istHour, istMinute);
  if (!isRestaurantTakingOrders(restaurant, hour, minute)) {
    throw new GuardrailError(
      "RESTAURANT_CLOSED",
      `"${sanitizeMerchantLabel(restaurant.name)}" is currently closed (hours: ${formatHourMinute(restaurant.open_hour, restaurant.open_minute)}–${formatHourMinute(restaurant.close_hour, restaurant.close_minute)} IST, current time: ${formatHourMinute(hour, minute)} IST).`,
    );
  }
}

export function assertAllDishGuardrails(
  dish: GuardrailDishContext,
  restaurant: GuardrailRestaurantContext,
  user: GuardrailUserContext,
  options?: { istHour?: number; istMinute?: number },
): void {
  // Lasting conflicts first, so a temporary one (sold out, closed) never hides an unsafe dish.
  assertSameCity(restaurant, user);
  assertAllergenSafe(dish, user);
  assertDietSafe(dish, user);
  assertDishAvailable(dish);
  assertRestaurantOpen(restaurant, options?.istHour, options?.istMinute);
}

export function resolveStricterDiet(userDiet: Diet, requestedDiet?: Diet): Diet {
  if (!requestedDiet) return userDiet;
  const strictness: Record<Diet, number> = {
    nonveg: 0,
    eggetarian: 1,
    veg: 2,
    jain: 3,
  };
  return strictness[requestedDiet] > strictness[userDiet] ? requestedDiet : userDiet;
}

export function evaluateDishSafetyAnnotation(
  dish: GuardrailDishContext,
  restaurant: GuardrailRestaurantContext,
  user: GuardrailUserContext,
  options?: { istHour?: number; istMinute?: number; ignoreOpenHours?: boolean },
): { safe_for_user: boolean; conflict_reason: string | null; conflict_code: McpErrorCode | null } {
  try {
    assertSameCity(restaurant, user);
    assertAllergenSafe(dish, user);
    assertDietSafe(dish, user);
    assertDishAvailable(dish);
    if (!options?.ignoreOpenHours) {
      assertRestaurantOpen(restaurant, options?.istHour, options?.istMinute);
    }
    return { safe_for_user: true, conflict_reason: null, conflict_code: null };
  } catch (err) {
    if (err instanceof GuardrailError) {
      return {
        safe_for_user: false,
        conflict_reason: err.message,
        conflict_code: err.code,
      };
    }
    throw err;
  }
}

export function computeCartSnapshotSha256(input: CanonicalCartSnapshotInput): string {
  const canonical = canonicalizeCartSnapshot(input);
  return crypto.createHash("sha256").update(canonical, "utf8").digest("hex");
}

export function generateId(prefix: "conf" | "ord"): string {
  const bytes = prefix === "conf" ? 16 : 8;
  return `${prefix}_${crypto.randomBytes(bytes).toString("hex")}`;
}
