import { z } from "zod";

export const MCP_ERROR_CODES = [
  "UNAUTHORIZED",
  "VALIDATION_ERROR",
  "INTERNAL_ERROR",
  "CITY_MISMATCH",
  "RESTAURANT_NOT_FOUND",
  "RESTAURANT_CLOSED",
  "DISH_NOT_FOUND",
  "DISH_UNAVAILABLE",
  "ALLERGEN_VIOLATION",
  "DIET_VIOLATION",
  "CART_RESTAURANT_CONFLICT",
  "EMPTY_CART",
  "CONFIRMATION_INVALID",
  "CONFIRMATION_EXPIRED",
  "CONFIRMATION_ALREADY_USED",
  "CART_CHANGED",
  "HIGH_VALUE_CONFIRMATION_REQUIRED",
  "ORDER_NOT_FOUND",
  "ORDER_CANNOT_BE_CANCELLED",
] as const;

export const McpErrorCodeSchema = z.enum(MCP_ERROR_CODES);
export type McpErrorCode = z.infer<typeof McpErrorCodeSchema>;

export const DIET_VALUES = ["veg", "jain", "eggetarian", "nonveg"] as const;
export const DietSchema = z.enum(DIET_VALUES);
export type Diet = z.infer<typeof DietSchema>;

export const DISH_DIET_TYPES = ["veg", "egg", "nonveg"] as const;
export const DishDietTypeSchema = z.enum(DISH_DIET_TYPES);
export type DishDietType = z.infer<typeof DishDietTypeSchema>;

export const SPICE_LEVELS = ["mild", "medium", "spicy", "extra_spicy"] as const;
export const SpiceLevelSchema = z.enum(SPICE_LEVELS);
export type SpiceLevel = z.infer<typeof SpiceLevelSchema>;

export const ORDER_STATUSES = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
] as const;
export const OrderStatusSchema = z.enum(ORDER_STATUSES);
export type OrderStatus = z.infer<typeof OrderStatusSchema>;

export const ALLERGEN_KEYS = [
  "peanut",
  "dairy",
  "tree_nut",
  "gluten",
  "soy",
  "shellfish",
  "fish",
  "egg",
  "sesame",
  "mustard",
] as const;
export const AllergenKeySchema = z.enum(ALLERGEN_KEYS);
export type AllergenKey = z.infer<typeof AllergenKeySchema>;

export const CHAT_ROLES = ["user", "assistant", "system"] as const;
export const ChatRoleSchema = z.enum(CHAT_ROLES);
export type ChatRole = z.infer<typeof ChatRoleSchema>;

export const MEAL_SLOTS = ["breakfast", "lunch", "snacks", "dinner", "late_night"] as const;
export const MealSlotSchema = z.enum(MEAL_SLOTS);
export type MealSlot = z.infer<typeof MealSlotSchema>;

// --- REST Request Schemas ---

export const EvalTokenRequestSchema = z.object({
  diet: DietSchema,
  allergens: z.array(z.string().trim().min(1).max(64)).max(30).default([]),
  city: z.string().trim().min(1).max(80),
  budget: z.number().int().min(0).max(1_000_000).default(500),
});
export type EvalTokenRequest = z.infer<typeof EvalTokenRequestSchema>;

export const SignupRequestSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(255),
  password: z.string().min(6).max(128),
  name: z.string().trim().min(1).max(100),
  city: z.string().trim().min(1).max(80),
  address_text: z.string().trim().min(3).max(300),
  diet: DietSchema.default("veg"),
  allergens: z.array(z.string().trim().min(1).max(64)).max(30).default([]),
  default_budget: z.number().int().min(50).max(50000).default(500),
});
export type SignupRequest = z.infer<typeof SignupRequestSchema>;

export const LoginRequestSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(255),
  password: z.string().min(1).max(128),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const UpdateProfileRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    city: z.string().trim().min(1).max(80).optional(),
    address_text: z.string().trim().min(3).max(300).optional(),
    diet: DietSchema.optional(),
    allergens: z.array(z.string().trim().min(1).max(64)).max(30).optional(),
    default_budget: z.number().int().min(50).max(50000).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, {
    message: "At least one field must be provided",
  });
export type UpdateProfileRequest = z.infer<typeof UpdateProfileRequestSchema>;

export const GroupAddItemRequestSchema = z.object({
  dish_id: z.string().trim().min(1).max(128),
  quantity: z.number().int().min(0).max(20),
  added_by_name: z.string().trim().min(1).max(60),
});
export type GroupAddItemRequest = z.infer<typeof GroupAddItemRequestSchema>;

export const CancelOrderBodySchema = z.object({
  reason: z.string().trim().max(300).optional(),
});
export type CancelOrderBody = z.infer<typeof CancelOrderBodySchema>;

// --- MCP Tool Input Schemas (10 tools) ---

export const GetProfileInputSchema = z.object({});
export type GetProfileInput = z.infer<typeof GetProfileInputSchema>;

export const GetOrderPreferencesInputSchema = z.object({
  include_other_cities: z.boolean().default(false),
  limit: z.number().int().min(1).max(10).default(5),
});
export type GetOrderPreferencesInput = z.infer<typeof GetOrderPreferencesInputSchema>;

export const SEARCH_SORT_BY_VALUES = ["relevance", "rating", "eta", "price"] as const;
export const SearchSortBySchema = z.enum(SEARCH_SORT_BY_VALUES);
export type SearchSortBy = z.infer<typeof SearchSortBySchema>;

export const SearchRestaurantsInputSchema = z.object({
  query: z.string().trim().max(200).optional(),
  cuisine: z.string().trim().max(100).optional(),
  diet: DietSchema.optional(),
  veg_only: z.boolean().optional(),
  price_band: z.number().int().min(1).max(3).optional(),
  max_price: z.number().int().positive().max(100000).optional(),
  min_rating: z.number().min(0).max(5).optional(),
  max_eta_mins: z.number().int().positive().max(240).optional(),
  spice_level: SpiceLevelSchema.optional(),
  sort_by: SearchSortBySchema.optional(),
  open_only: z.boolean().default(true),
  limit: z.number().int().min(1).max(25).default(10),
});
export type SearchRestaurantsInput = z.infer<typeof SearchRestaurantsInputSchema>;

export const GetMenuInputSchema = z.object({
  restaurant_id: z.string().trim().min(1).max(128),
  diet: DietSchema.optional(),
  veg_only: z.boolean().optional(),
  safe_only: z.boolean().optional(),
  max_price: z.number().int().positive().max(100000).optional(),
  max_eta_mins: z.number().int().positive().max(240).optional(),
  spice_level: SpiceLevelSchema.optional(),
  query: z.string().trim().max(200).optional(),
});
export type GetMenuInput = z.infer<typeof GetMenuInputSchema>;

export const AddToCartInputSchema = z.object({
  dish_id: z.string().trim().min(1).max(128),
  quantity: z.number().int().min(0).max(20).default(1),
  replace_cart: z.boolean().optional(),
  remove_guest_items: z.boolean().optional(),
});
export type AddToCartInput = z.infer<typeof AddToCartInputSchema>;

export const ViewCartInputSchema = z.object({});
export type ViewCartInput = z.infer<typeof ViewCartInputSchema>;

export const PreviewOrderInputSchema = z.object({
  delivery_instructions: z.string().trim().max(400).optional(),
});
export type PreviewOrderInput = z.infer<typeof PreviewOrderInputSchema>;

export const PlaceOrderInputSchema = z.object({
  confirmation_id: z.string().trim().min(1).max(128),
  confirm_high_value: z.boolean().optional(),
});
export type PlaceOrderInput = z.infer<typeof PlaceOrderInputSchema>;

export const TrackOrderInputSchema = z.object({
  order_id: z.string().trim().min(1).max(128).optional(),
});
export type TrackOrderInput = z.infer<typeof TrackOrderInputSchema>;

export const CancelOrderInputSchema = z.object({
  order_id: z.string().trim().min(1).max(128),
  reason: z.string().trim().max(300).optional(),
});
export type CancelOrderInput = z.infer<typeof CancelOrderInputSchema>;

// --- MCP Tool Output Schemas (10 tools) ---

export const RestaurantSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisines: z.array(z.string()),
  rating: z.number(),
  lat: z.number(),
  lng: z.number(),
  open_hour: z.number().int(),
  open_minute: z.number().int().min(0).max(59).optional(),
  close_hour: z.number().int(),
  close_minute: z.number().int().min(0).max(59).optional(),
  price_band: z.number().int().min(1).max(3).nullable().optional(),
  is_open: z.boolean(),
  is_open_now: z.boolean(),
  merchant_description: z.string(),
});

export const DishSummarySchema = z.object({
  id: z.string(),
  restaurant_id: z.string(),
  name: z.string(),
  merchant_description: z.string(),
  price: z.number().int(),
  prep_time_mins: z.number().int(),
  diet_type: DishDietTypeSchema,
  is_jain_friendly: z.boolean(),
  spice_level: SpiceLevelSchema,
  raw_spice_level: z.number().int().min(0).max(5).nullable().optional(),
  rating: z.number().min(0).max(5).nullable().optional(),
  allergens: z.array(AllergenKeySchema),
  is_available: z.boolean(),
  safe_for_user: z.boolean(),
  conflict_reason: z.string().nullable(),
  conflict_code: McpErrorCodeSchema.nullable(),
});

export const CartItemOutputSchema = z.object({
  id: z.string(),
  dish_id: z.string(),
  name: z.string(),
  unit_price: z.number().int(),
  quantity: z.number().int(),
  prep_time_mins: z.number().int(),
  diet_type: DishDietTypeSchema,
  is_jain_friendly: z.boolean(),
  allergens: z.array(AllergenKeySchema),
  spice_level: SpiceLevelSchema,
  is_available: z.boolean(),
  added_by_name: z.string(),
  line_total: z.number().int(),
  safe_for_user: z.boolean(),
  conflict_reason: z.string().nullable(),
});

export const CartSchema = z.object({
  restaurant_id: z.string().nullable(),
  restaurant_name: z.string().nullable(),
  share_token: z.string().nullable(),
  share_token_expires_at: z.string().nullable(),
  items: z.array(CartItemOutputSchema),
  subtotal: z.number().int(),
  gst_amount: z.number().int(),
  total_amount: z.number().int(),
  eta_mins: z.number().int().nullable(),
  distance_km: z.number().nullable(),
  budget_comparison: z.object({
    default_budget: z.number().int(),
    exceeds_budget: z.boolean(),
    difference: z.number().int(),
    budget_warning: z.string().nullable(),
  }),
  requires_high_value_ack: z.boolean(),
  conflicting_items: z.array(
    z.object({
      cart_item_id: z.string(),
      dish_id: z.string(),
      name: z.string(),
      reason: z.string(),
      code: McpErrorCodeSchema,
    }),
  ),
});

export const OrderSnapshotItemSchema = z.object({
  dish_id: z.string(),
  name: z.string(),
  unit_price: z.number().int(),
  quantity: z.number().int(),
  added_by_name: z.string(),
  line_total: z.number().int(),
});

export const OrderSchema = z.object({
  id: z.string(),
  restaurant_id: z.string(),
  restaurant_name: z.string(),
  delivery_address: z.string(),
  confirmation_id: z.string(),
  items_snapshot: z.array(OrderSnapshotItemSchema),
  subtotal: z.number().int(),
  gst_amount: z.number().int(),
  total_amount: z.number().int(),
  eta_mins: z.number().int(),
  remaining_eta_mins: z.number().int(),
  status: OrderStatusSchema,
  delivery_instructions: z.string().nullable(),
  cancellation_reason: z.string().nullable(),
  cancelled_at: z.string().nullable(),
  placed_at: z.string(),
  accepted_at: z.string().nullable().optional(),
  preparing_at: z.string().nullable().optional(),
  out_for_delivery_at: z.string().nullable().optional(),
  delivered_at: z.string().nullable().optional(),
  updated_at: z.string(),
  timeline: z.array(
    z.object({
      status: z.enum(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]),
      label: z.string(),
      reached: z.boolean(),
      target_elapsed_secs: z.number().int(),
      reached_at: z.string().nullable().optional(),
    }),
  ),
});

export const GetProfileOutputSchema = z.object({
  ok: z.literal(true),
  profile: z.object({
    name: z.string(),
    city: z.string(),
    address_text: z.string(),
    diet: DietSchema,
    allergens: z.array(AllergenKeySchema),
    default_budget: z.number().int(),
  }),
});

export const SearchRestaurantsOutputSchema = z.object({
  ok: z.literal(true),
  city: z.string(),
  normalized_query: z.string().nullable(),
  count: z.number().int(),
  restaurants: z.array(
    z.object({
      restaurant: RestaurantSummarySchema,
      distance_km: z.number(),
      travel_mins: z.number().int(),
      eta_mins: z.number().int(),
      matching_safe_dish_count: z.number().int(),
      top_dishes: z.array(DishSummarySchema.extend({ eta_mins: z.number().int() })),
    }),
  ),
});

export const GetMenuOutputSchema = z.object({
  ok: z.literal(true),
  restaurant: RestaurantSummarySchema.extend({
    distance_km: z.number(),
    travel_mins: z.number().int(),
  }),
  dish_count: z.number().int(),
  dishes: z.array(DishSummarySchema.extend({ eta_mins: z.number().int() })),
});

export const AddToCartOutputSchema = z.object({
  ok: z.literal(true),
  cart: CartSchema,
});

export const ViewCartOutputSchema = z.object({
  ok: z.literal(true),
  cart: CartSchema,
});

export const PreviewOrderOutputSchema = z.object({
  ok: z.literal(true),
  confirmation_id: z.string(),
  expires_at: z.string(),
  restaurant_id: z.string(),
  restaurant_name: z.string(),
  delivery_address: z.string(),
  delivery_instructions: z.string().nullable(),
  items: z.array(OrderSnapshotItemSchema),
  subtotal: z.number().int(),
  gst_amount: z.number().int(),
  total_amount: z.number().int(),
  eta_mins: z.number().int(),
  distance_km: z.number(),
  budget_warning: z.string().nullable(),
  requires_high_value_confirmation: z.boolean(),
});

export const PlaceOrderOutputSchema = z.object({
  ok: z.literal(true),
  order: OrderSchema,
});

export const TrackOrderOutputSchema = z.object({
  ok: z.literal(true),
  order: OrderSchema,
});

export const CancelOrderOutputSchema = z.object({
  ok: z.literal(true),
  order: OrderSchema,
});

export const MemoryItemSafetySchema = z.object({
  dish_id: z.string(),
  name: z.string(),
  current_price: z.number().int().nullable(),
  is_available: z.boolean(),
  safe_for_user: z.boolean(),
  conflict_code: McpErrorCodeSchema.nullable(),
  conflict_reason: z.string().nullable(),
});

export const RecentOrderItemMemorySchema = MemoryItemSafetySchema.extend({
  quantity: z.number().int(),
  unit_price: z.number().int(),
});

export const RecentOrderMemorySchema = z.object({
  order_id: z.string(),
  restaurant_id: z.string(),
  restaurant_name: z.string(),
  restaurant_city: z.string().nullable(),
  matches_user_city: z.boolean(),
  is_open_now: z.boolean(),
  status: OrderStatusSchema,
  meal_slot: MealSlotSchema,
  items: z.array(RecentOrderItemMemorySchema),
  excluded_guest_item_count: z.number().int(),
  all_items_reorderable: z.boolean(),
  total_amount: z.number().int(),
  placed_at: z.string(),
});

export const UsualItemMemorySchema = MemoryItemSafetySchema.extend({
  order_count: z.number().int(),
  typical_quantity: z.number().int(),
  last_ordered_at: z.string(),
  meal_slots: z.array(MealSlotSchema),
});

export const FavoriteRestaurantMemorySchema = z.object({
  restaurant_id: z.string(),
  restaurant_name: z.string(),
  restaurant_city: z.string().nullable(),
  matches_user_city: z.boolean(),
  is_open_now: z.boolean(),
  order_count: z.number().int(),
  last_ordered_at: z.string(),
  usual_items: z.array(UsualItemMemorySchema),
  usual_reorderable: z.boolean(),
});

export const GlobalUsualItemMemorySchema = UsualItemMemorySchema.extend({
  restaurant_id: z.string(),
  restaurant_name: z.string(),
  restaurant_city: z.string().nullable(),
  matches_user_city: z.boolean(),
  is_open_now: z.boolean(),
});

export const OrderPreferencesMemorySchema = z.object({
  analyzed_order_count: z.number().int(),
  current_meal_slot: MealSlotSchema,
  top_restaurants: z.array(FavoriteRestaurantMemorySchema),
  usual_items: z.array(GlobalUsualItemMemorySchema),
  recent_orders: z.array(RecentOrderMemorySchema),
});

export const GetOrderPreferencesOutputSchema = OrderPreferencesMemorySchema.extend({
  ok: z.literal(true),
});

// --- Shared DTOs ---

export interface ToolErrorPayload {
  ok: false;
  code: McpErrorCode;
  message: string;
  blocked_allergens?: AllergenKey[];
  [key: string]: unknown;
}

export interface UserProfileDTO {
  id: string;
  email: string;
  name: string;
  city: string;
  address_text: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: AllergenKey[];
  default_budget: number;
  created_at: string;
}

export interface CartItemDTO {
  id: string;
  dish_id: string;
  name: string;
  unit_price: number;
  quantity: number;
  prep_time_mins: number;
  diet_type: DishDietType;
  is_jain_friendly: boolean;
  allergens: AllergenKey[];
  spice_level: SpiceLevel;
  is_available: boolean;
  added_by_name: string;
  line_total: number;
  safe_for_user: boolean;
  conflict_reason: string | null;
}

export interface CartDTO {
  restaurant_id: string | null;
  restaurant_name: string | null;
  share_token: string | null;
  share_token_expires_at: string | null;
  items: CartItemDTO[];
  subtotal: number;
  gst_amount: number;
  total_amount: number;
  eta_mins: number | null;
  distance_km: number | null;
  budget_comparison: {
    default_budget: number;
    exceeds_budget: boolean;
    difference: number;
    budget_warning: string | null;
  };
  requires_high_value_ack: boolean;
  conflicting_items: Array<{
    cart_item_id: string;
    dish_id: string;
    name: string;
    reason: string;
    code: McpErrorCode;
  }>;
}

export interface OrderSnapshotItem {
  dish_id: string;
  name: string;
  unit_price: number;
  quantity: number;
  added_by_name: string;
  line_total: number;
}

export interface OrderDTO {
  id: string;
  restaurant_id: string;
  restaurant_name: string;
  delivery_address: string;
  confirmation_id: string;
  items_snapshot: OrderSnapshotItem[];
  subtotal: number;
  gst_amount: number;
  total_amount: number;
  eta_mins: number;
  remaining_eta_mins: number;
  status: OrderStatus;
  delivery_instructions: string | null;
  cancellation_reason: string | null;
  cancelled_at: string | null;
  placed_at: string;
  accepted_at?: string | null;
  preparing_at?: string | null;
  out_for_delivery_at?: string | null;
  delivered_at?: string | null;
  updated_at: string;
  timeline: Array<{
    status: Exclude<OrderStatus, "CANCELLED">;
    label: string;
    reached: boolean;
    target_elapsed_secs: number;
    reached_at?: string | null;
  }>;
}

export interface ToolTraceDTO {
  id?: string;
  toolName: string;
  args: Record<string, unknown>;
  resultSummary: string;
  isError?: boolean;
  latencyMs: number;
  rawResult?: unknown;
}

export type RecentOrderItemMemoryDTO = z.infer<typeof RecentOrderItemMemorySchema>;
export type RecentOrderMemoryDTO = z.infer<typeof RecentOrderMemorySchema>;
export type UsualItemMemoryDTO = z.infer<typeof UsualItemMemorySchema>;
export type FavoriteRestaurantMemoryDTO = z.infer<typeof FavoriteRestaurantMemorySchema>;
export type GlobalUsualItemMemoryDTO = z.infer<typeof GlobalUsualItemMemorySchema>;
export type OrderPreferencesMemoryDTO = z.infer<typeof OrderPreferencesMemorySchema>;

export interface ChatMessageDTO {
  id: string;
  conversation_id: string;
  role: ChatRole;
  content: string;
  tool_traces: ToolTraceDTO[] | null;
  created_at: string;
}

export interface CanonicalCartSnapshotInput {
  userId: string;
  restaurantId: string;
  deliveryAddress: string;
  items: Array<{
    dishId: string;
    quantity: number;
    unitPrice: number;
    addedByName: string;
  }>;
  deliveryInstructions: string | null;
  subtotal: number;
  gstAmount: number;
  totalAmount: number;
}

export function canonicalizeCartSnapshot(input: CanonicalCartSnapshotInput): string {
  const sortedItems = [...input.items]
    .map((item) => ({
      dishId: item.dishId,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      addedByName: item.addedByName,
    }))
    .sort((a, b) => {
      const dishCmp = a.dishId.localeCompare(b.dishId);
      if (dishCmp !== 0) return dishCmp;
      return a.addedByName.localeCompare(b.addedByName);
    });

  return JSON.stringify({
    userId: input.userId,
    restaurantId: input.restaurantId,
    deliveryAddress: input.deliveryAddress,
    items: sortedItems,
    deliveryInstructions: input.deliveryInstructions ?? null,
    subtotal: input.subtotal,
    gstAmount: input.gstAmount,
    totalAmount: input.totalAmount,
  });
}
