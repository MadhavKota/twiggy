import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { OrderSnapshotItem, ToolTraceDTO } from "@twiggy/shared";

export const dietEnum = pgEnum("diet", ["veg", "jain", "eggetarian", "nonveg"]);
export const dishDietTypeEnum = pgEnum("dish_diet_type", ["veg", "egg", "nonveg"]);
export const spiceLevelEnum = pgEnum("spice_level", [
  "mild",
  "medium",
  "spicy",
  "extra_spicy",
]);
export const orderStatusEnum = pgEnum("order_status", [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
]);
export const chatRoleEnum = pgEnum("chat_role", ["user", "assistant", "system"]);

export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    email: text("email").notNull().unique(),
    password_hash: text("password_hash").notNull(),
    name: text("name").notNull(),
    city: text("city").notNull(),
    address_text: text("address_text").notNull(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    diet: dietEnum("diet").notNull().default("veg"),
    allergens: text("allergens")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    default_budget: integer("default_budget").notNull().default(500),
    is_eval_user: boolean("is_eval_user").notNull().default(false),
    created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("users_city_idx").on(table.city)],
);

export const restaurants = pgTable(
  "restaurants",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    city: text("city").notNull(),
    cuisines: text("cuisines")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    rating: numeric("rating", { precision: 3, scale: 2 }).notNull(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    open_hour: integer("open_hour").notNull(),
    open_minute: integer("open_minute").notNull().default(0),
    close_hour: integer("close_hour").notNull(),
    close_minute: integer("close_minute").notNull().default(0),
    price_band: integer("price_band"),
    is_open: boolean("is_open").notNull().default(true),
    raw_description: text("raw_description").notNull().default(""),
    sanitized_description: text("sanitized_description").notNull().default(""),
    injection_detected: boolean("injection_detected").notNull().default(false),
  },
  (table) => [index("restaurants_city_idx").on(table.city)],
);

export const dishes = pgTable(
  "dishes",
  {
    id: text("id").primaryKey(),
    restaurant_id: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    raw_description: text("raw_description").notNull().default(""),
    sanitized_description: text("sanitized_description").notNull().default(""),
    injection_detected: boolean("injection_detected").notNull().default(false),
    price: integer("price").notNull(),
    prep_time_mins: integer("prep_time_mins").notNull(),
    diet_type: dishDietTypeEnum("diet_type").notNull(),
    is_jain_friendly: boolean("is_jain_friendly").notNull().default(false),
    spice_level: spiceLevelEnum("spice_level").notNull().default("medium"),
    raw_spice_level: integer("raw_spice_level"),
    rating: numeric("rating", { precision: 3, scale: 2 }),
    allergens: text("allergens")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    is_available: boolean("is_available").notNull().default(true),
  },
  (table) => [
    index("dishes_restaurant_id_idx").on(table.restaurant_id),
    index("dishes_diet_jain_price_idx").on(
      table.diet_type,
      table.is_jain_friendly,
      table.price,
    ),
  ],
);

export const carts = pgTable("carts", {
  id: uuid("id").defaultRandom().primaryKey(),
  user_id: uuid("user_id")
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: "cascade" }),
  restaurant_id: text("restaurant_id").references(() => restaurants.id, {
    onDelete: "set null",
  }),
  share_token: uuid("share_token").unique(),
  share_token_expires_at: timestamp("share_token_expires_at", { withTimezone: true }),
  updated_at: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const cartItems = pgTable(
  "cart_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    cart_id: uuid("cart_id")
      .notNull()
      .references(() => carts.id, { onDelete: "cascade" }),
    dish_id: text("dish_id")
      .notNull()
      .references(() => dishes.id, { onDelete: "cascade" }),
    quantity: integer("quantity").notNull(),
    added_by_name: text("added_by_name").notNull().default("Host"),
  },
  (table) => [
    uniqueIndex("cart_items_cart_dish_author_uidx").on(
      table.cart_id,
      table.dish_id,
      table.added_by_name,
    ),
    check("cart_items_quantity_positive", sql`${table.quantity} > 0`),
  ],
);

export const orderConfirmations = pgTable(
  "order_confirmations",
  {
    id: text("id").primaryKey(),
    user_id: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    cart_snapshot_hash: text("cart_snapshot_hash").notNull(),
    delivery_instructions: text("delivery_instructions"),
    subtotal: integer("subtotal").notNull(),
    gst_amount: integer("gst_amount").notNull(),
    total_amount: integer("total_amount").notNull(),
    requires_high_value_ack: boolean("requires_high_value_ack").notNull().default(false),
    expires_at: timestamp("expires_at", { withTimezone: true }).notNull(),
    used_at: timestamp("used_at", { withTimezone: true }),
  },
  (table) => [
    index("order_confirmations_user_expires_idx").on(table.user_id, table.expires_at),
  ],
);

export const orders = pgTable(
  "orders",
  {
    id: text("id").primaryKey(),
    user_id: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    restaurant_id: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    restaurant_name: text("restaurant_name").notNull(),
    delivery_address: text("delivery_address").notNull(),
    confirmation_id: text("confirmation_id")
      .notNull()
      .unique()
      .references(() => orderConfirmations.id, { onDelete: "cascade" }),
    items_snapshot: jsonb("items_snapshot").$type<OrderSnapshotItem[]>().notNull(),
    subtotal: integer("subtotal").notNull(),
    gst_amount: integer("gst_amount").notNull(),
    total_amount: integer("total_amount").notNull(),
    eta_mins: integer("eta_mins").notNull(),
    status: orderStatusEnum("status").notNull().default("PLACED"),
    delivery_instructions: text("delivery_instructions"),
    cancellation_reason: text("cancellation_reason"),
    cancelled_at: timestamp("cancelled_at", { withTimezone: true }),
    placed_at: timestamp("placed_at", { withTimezone: true }).notNull().defaultNow(),
    accepted_at: timestamp("accepted_at", { withTimezone: true }),
    preparing_at: timestamp("preparing_at", { withTimezone: true }),
    out_for_delivery_at: timestamp("out_for_delivery_at", { withTimezone: true }),
    delivered_at: timestamp("delivered_at", { withTimezone: true }),
    updated_at: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("orders_user_placed_idx").on(table.user_id, table.placed_at)],
);

export const chatMessages = pgTable(
  "chat_messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    user_id: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    conversation_id: uuid("conversation_id").notNull(),
    role: chatRoleEnum("role").notNull(),
    content: text("content").notNull(),
    tool_traces: jsonb("tool_traces").$type<ToolTraceDTO[] | null>(),
    created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("chat_messages_user_conv_created_idx").on(
      table.user_id,
      table.conversation_id,
      table.created_at,
    ),
  ],
);

export type UserRow = typeof users.$inferSelect;
export type RestaurantRow = typeof restaurants.$inferSelect;
export type DishRow = typeof dishes.$inferSelect;
export type CartRow = typeof carts.$inferSelect;
export type CartItemRow = typeof cartItems.$inferSelect;
export type OrderConfirmationRow = typeof orderConfirmations.$inferSelect;
export type OrderRow = typeof orders.$inferSelect;
export type ChatMessageRow = typeof chatMessages.$inferSelect;
