import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  AddToCartOutputSchema,
  CancelOrderOutputSchema,
  GetMenuOutputSchema,
  GetOrderPreferencesOutputSchema,
  GetProfileOutputSchema,
  PlaceOrderOutputSchema,
  PreviewOrderOutputSchema,
  SearchRestaurantsOutputSchema,
  TrackOrderOutputSchema,
  ViewCartOutputSchema,
} from "@twiggy/shared";
import { describe, expect, it } from "vitest";
import type { UserRow } from "../src/db/schema.js";
import { buildMcpServerForUser } from "../src/routes/mcp.js";
import { generateId } from "../src/services/guardrails.js";

const mockUser: UserRow = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "tester@twiggy.local",
  password_hash: "not-used",
  name: "Test User",
  city: "Bengaluru",
  address_text: "12 Indiranagar 100ft Rd, Bengaluru",
  lat: 12.9716,
  lng: 77.5946,
  diet: "jain",
  allergens: ["peanut", "dairy"],
  default_budget: 500,
  is_eval_user: true,
  created_at: new Date("2026-01-01T00:00:00.000Z"),
};

const EXPECTED_TOOLS = [
  "get_profile",
  "get_order_preferences",
  "search_restaurants",
  "get_menu",
  "add_to_cart",
  "view_cart",
  "preview_order",
  "place_order",
  "track_order",
  "cancel_order",
] as const;

describe("MCP Server Contracts & Schemas", () => {
  it("registers all 10 tools with inputSchema, outputSchema, and annotations", async () => {
    const server = buildMcpServerForUser(mockUser);
    const client = new Client({ name: "twiggy-test-client", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const { tools } = await client.listTools();
      const names = tools.map((t) => t.name);

      expect(names).toHaveLength(10);
      for (const expected of EXPECTED_TOOLS) {
        expect(names).toContain(expected);
      }

      for (const tool of tools) {
        expect(tool.inputSchema).toBeDefined();
        expect(tool.inputSchema.type).toBe("object");
        expect(tool.outputSchema).toBeDefined();
        expect(tool.outputSchema?.type).toBe("object");
        expect(tool.annotations).toBeDefined();
      }

      const byName = new Map(tools.map((t) => [t.name, t]));
      expect(byName.get("get_profile")?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get("get_order_preferences")?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get("search_restaurants")?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get("get_menu")?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get("view_cart")?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get("track_order")?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get("place_order")?.annotations?.destructiveHint).toBe(true);
      expect(byName.get("cancel_order")?.annotations?.destructiveHint).toBe(true);

      // Call get_profile end-to-end and verify structuredContent + text JSON match schema
      const result = await client.callTool({ name: "get_profile", arguments: {} });
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toBeDefined();
      const parsed = GetProfileOutputSchema.parse(result.structuredContent);
      expect(parsed.profile.city).toBe("Bengaluru");
      expect(parsed.profile.diet).toBe("jain");
      expect(parsed.profile.allergens).toEqual(["peanut", "dairy"]);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("validates shared output schemas against canonical tool payloads", () => {
    const sampleRestaurant = {
      id: "R001",
      name: "Spice Garden",
      city: "Bengaluru",
      cuisines: ["North Indian"],
      rating: 4.5,
      lat: 12.97,
      lng: 77.59,
      open_hour: 9,
      close_hour: 23,
      is_open: true,
      is_open_now: true,
      merchant_description: "Fresh home-style cooking.",
    };
    const sampleDish = {
      id: "D0001",
      restaurant_id: "R001",
      name: "Jain Dal Fry",
      merchant_description: "No onion, no garlic.",
      price: 220,
      prep_time_mins: 15,
      diet_type: "veg" as const,
      is_jain_friendly: true,
      spice_level: "medium" as const,
      allergens: [],
      is_available: true,
      safe_for_user: true,
      conflict_reason: null,
      conflict_code: null,
    };
    const sampleCart = {
      restaurant_id: "R001",
      restaurant_name: "Spice Garden",
      share_token: null,
      share_token_expires_at: null,
      items: [
        {
          id: "item-1",
          dish_id: "D0001",
          name: "Jain Dal Fry",
          unit_price: 220,
          quantity: 1,
          prep_time_mins: 15,
          diet_type: "veg" as const,
          is_jain_friendly: true,
          allergens: [],
          spice_level: "medium" as const,
          is_available: true,
          added_by_name: "Host",
          line_total: 220,
          safe_for_user: true,
          conflict_reason: null,
        },
      ],
      subtotal: 220,
      gst_amount: 11,
      total_amount: 231,
      eta_mins: 22,
      distance_km: 1.2,
      budget_comparison: {
        default_budget: 500,
        exceeds_budget: false,
        difference: -269,
        budget_warning: null,
      },
      requires_high_value_ack: false,
      conflicting_items: [],
    };
    const sampleOrder = {
      id: "ord_0123456789abcdef",
      restaurant_id: "R001",
      restaurant_name: "Spice Garden",
      delivery_address: "12 Indiranagar 100ft Rd, Bengaluru",
      confirmation_id: "conf_0123456789abcdef0123456789abcdef",
      items_snapshot: [
        {
          dish_id: "D0001",
          name: "Jain Dal Fry",
          unit_price: 220,
          quantity: 1,
          added_by_name: "Host",
          line_total: 220,
        },
      ],
      subtotal: 220,
      gst_amount: 11,
      total_amount: 231,
      eta_mins: 22,
      remaining_eta_mins: 20,
      status: "PLACED" as const,
      delivery_instructions: null,
      cancellation_reason: null,
      cancelled_at: null,
      placed_at: "2026-01-01T10:00:00.000Z",
      updated_at: "2026-01-01T10:00:00.000Z",
      timeline: [
        { status: "PLACED" as const, label: "Order Placed", reached: true, target_elapsed_secs: 0 },
      ],
    };

    expect(() =>
      SearchRestaurantsOutputSchema.parse({
        ok: true,
        city: "Bengaluru",
        normalized_query: "dal",
        count: 1,
        restaurants: [
          {
            restaurant: sampleRestaurant,
            distance_km: 1.2,
            travel_mins: 7,
            eta_mins: 22,
            matching_safe_dish_count: 1,
            top_dishes: [{ ...sampleDish, eta_mins: 22 }],
          },
        ],
      }),
    ).not.toThrow();

    expect(() =>
      GetMenuOutputSchema.parse({
        ok: true,
        restaurant: { ...sampleRestaurant, distance_km: 1.2, travel_mins: 7 },
        dish_count: 1,
        dishes: [{ ...sampleDish, eta_mins: 22 }],
      }),
    ).not.toThrow();

    expect(() => AddToCartOutputSchema.parse({ ok: true, cart: sampleCart })).not.toThrow();
    expect(() => ViewCartOutputSchema.parse({ ok: true, cart: sampleCart })).not.toThrow();

    expect(() =>
      PreviewOrderOutputSchema.parse({
        ok: true,
        confirmation_id: sampleOrder.confirmation_id,
        expires_at: "2026-01-01T10:05:00.000Z",
        restaurant_id: "R001",
        restaurant_name: "Spice Garden",
        delivery_address: sampleOrder.delivery_address,
        delivery_instructions: null,
        items: sampleOrder.items_snapshot,
        subtotal: 220,
        gst_amount: 11,
        total_amount: 231,
        eta_mins: 22,
        distance_km: 1.2,
        budget_warning: null,
        requires_high_value_confirmation: false,
      }),
    ).not.toThrow();

    expect(() => PlaceOrderOutputSchema.parse({ ok: true, order: sampleOrder })).not.toThrow();
    expect(() => TrackOrderOutputSchema.parse({ ok: true, order: sampleOrder })).not.toThrow();
    expect(() =>
      CancelOrderOutputSchema.parse({
        ok: true,
        order: { ...sampleOrder, status: "CANCELLED", cancellation_reason: "Changed mind" },
      }),
    ).not.toThrow();
  });

  it("validates get_order_preferences output schema", () => {
    expect(() =>
      GetOrderPreferencesOutputSchema.parse({
        ok: true,
        analyzed_order_count: 1,
        current_meal_slot: "lunch",
        top_restaurants: [
          {
            restaurant_id: "R001",
            restaurant_name: "Spice Garden",
            restaurant_city: "Bengaluru",
            matches_user_city: true,
            is_open_now: true,
            order_count: 3,
            last_ordered_at: "2026-01-01T10:00:00.000Z",
            usual_reorderable: true,
            usual_items: [
              {
                dish_id: "D0001",
                name: "Jain Dal Fry",
                order_count: 3,
                typical_quantity: 1,
                last_ordered_at: "2026-01-01T10:00:00.000Z",
                meal_slots: ["lunch"],
                current_price: 220,
                is_available: true,
                safe_for_user: true,
                conflict_code: null,
                conflict_reason: null,
              },
            ],
          },
        ],
        usual_items: [
          {
            restaurant_id: "R001",
            restaurant_name: "Spice Garden",
            restaurant_city: "Bengaluru",
            matches_user_city: true,
            is_open_now: true,
            dish_id: "D0001",
            name: "Jain Dal Fry",
            order_count: 3,
            typical_quantity: 1,
            last_ordered_at: "2026-01-01T10:00:00.000Z",
            meal_slots: ["lunch"],
            current_price: 220,
            is_available: true,
            safe_for_user: true,
            conflict_code: null,
            conflict_reason: null,
          },
        ],
        recent_orders: [
          {
            order_id: "ord_0123456789abcdef",
            restaurant_id: "R001",
            restaurant_name: "Spice Garden",
            restaurant_city: "Bengaluru",
            matches_user_city: true,
            is_open_now: true,
            status: "DELIVERED",
            meal_slot: "lunch",
            items: [
              {
                dish_id: "D0001",
                name: "Jain Dal Fry",
                quantity: 1,
                unit_price: 220,
                current_price: 220,
                is_available: true,
                safe_for_user: true,
                conflict_code: null,
                conflict_reason: null,
              },
            ],
            excluded_guest_item_count: 0,
            all_items_reorderable: true,
            total_amount: 231,
            placed_at: "2026-01-01T10:00:00.000Z",
          },
        ],
      }),
    ).not.toThrow();
  });

  it("generates 128-bit confirmation IDs", () => {
    const confId = generateId("conf");
    expect(confId).toMatch(/^conf_[0-9a-f]{32}$/);

    const ordId = generateId("ord");
    expect(ordId).toMatch(/^ord_[0-9a-f]{16}$/);
  });
});
