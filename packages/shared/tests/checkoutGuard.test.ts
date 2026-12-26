import { describe, expect, it } from "vitest";
import {
  createCheckoutGuard,
  isExplicitOrderConfirmation,
  readPendingCheckout,
  type CheckoutToolResult,
} from "../src/index.js";

const ID = `conf_${"a1".repeat(16)}`;
const OTHER_ID = `conf_${"b2".repeat(16)}`;

function preview(overrides: Record<string, unknown> = {}): CheckoutToolResult {
  return {
    toolName: "preview_order",
    args: {},
    result: { ok: true, confirmation_id: ID, delivery_instructions: null, ...overrides },
  };
}

function guardAfter(results: CheckoutToolResult[], latestUserText: string) {
  return createCheckoutGuard({ latestUserText, pending: readPendingCheckout(results) });
}

function blockedCode(decision: ReturnType<ReturnType<typeof guardAfter>["beforeTool"]>) {
  return decision.allowed ? null : decision.payload.code;
}

describe("isExplicitOrderConfirmation", () => {
  it.each([
    "yes",
    "Yes.",
    "ok, place the order",
    "go ahead",
    "no problem, go ahead",
    "haan kar do",
    "theek hai",
    "हाँ",
    "👍",
    `Yes, please confirm and place the order (confirmation_id: ${ID}).`,
    `Yes, I explicitly confirm placing this high-value order (confirmation_id: ${ID}, confirm_high_value: true).`,
  ])("accepts %s", (text) => {
    expect(isExplicitOrderConfirmation(text)).toBe(true);
  });

  it.each([
    "",
    "no",
    "don't place the order",
    "don’t place the order",
    "yes, but make it two",
    "ok show me other options",
    "ok what's the ETA?",
    "wait",
    "nahi, mat karo",
    "swap the paneer for something less spicy",
    "Please preview my current order so I can confirm it.",
    "Cancel that order preview for now — I want to edit my cart.",
    "make it two",
    "paneer biryani",
  ])("rejects %s", (text) => {
    expect(isExplicitOrderConfirmation(text)).toBe(false);
  });
});

describe("checkout guard", () => {
  it("places the order on yes, even when the model previews again first", () => {
    const guard = guardAfter([preview()], "yes");
    const again = guard.beforeTool("preview_order", {});
    expect(again).toMatchObject({
      allowed: false,
      payload: { code: "PREVIEW_ALREADY_CONFIRMED", confirmation_id: ID },
    });
    expect(guard.beforeTool("place_order", { confirmation_id: ID })).toEqual({
      allowed: true,
      input: { confirmation_id: ID },
    });
  });

  it("blocks place_order in the same turn as a new preview", () => {
    const guard = guardAfter([], "order a dosa");
    expect(guard.beforeTool("preview_order", {}).allowed).toBe(true);
    expect(blockedCode(guard.beforeTool("place_order", { confirmation_id: ID }))).toBe(
      "TURN_BOUNDARY_GUARD",
    );
  });

  it("blocks place_order when the user did not say yes to a preview", () => {
    expect(
      blockedCode(guardAfter([preview()], "how long will it take?").beforeTool("place_order", { confirmation_id: ID })),
    ).toBe("USER_CONFIRMATION_REQUIRED");
    // "yes" to something other than a preview
    expect(blockedCode(guardAfter([], "yes").beforeTool("place_order", { confirmation_id: ID }))).toBe(
      "USER_CONFIRMATION_REQUIRED",
    );
  });

  it("uses the confirmed ID rather than one the model made up", () => {
    expect(guardAfter([preview()], "yes").beforeTool("place_order", { confirmation_id: OTHER_ID })).toEqual({
      allowed: true,
      input: { confirmation_id: ID },
    });
    // The card button names its own ID
    expect(
      guardAfter([], `Yes, please confirm and place the order (confirmation_id: ${ID}).`).beforeTool("place_order", {}),
    ).toEqual({ allowed: true, input: { confirmation_id: ID } });
  });

  it("asks twice above ₹2,000: the first yes never carries confirm_high_value", () => {
    const first = guardAfter([preview({ requires_high_value_confirmation: true })], "yes");
    expect(first.beforeTool("place_order", { confirmation_id: ID, confirm_high_value: true })).toEqual({
      allowed: true,
      input: { confirmation_id: ID },
    });

    const refused: CheckoutToolResult = {
      toolName: "place_order",
      args: { confirmation_id: ID },
      result: { ok: false, code: "HIGH_VALUE_CONFIRMATION_REQUIRED" },
    };
    expect(guardAfter([refused], "yes").beforeTool("place_order", { confirmation_id: ID })).toEqual({
      allowed: true,
      input: { confirmation_id: ID, confirm_high_value: true },
    });
  });

  it("accepts the ticked high-value box on the preview card as the second yes", () => {
    const guard = guardAfter(
      [preview()],
      `Yes, I explicitly confirm placing this high-value order (confirmation_id: ${ID}, confirm_high_value: true).`,
    );
    expect(guard.beforeTool("place_order", {})).toEqual({
      allowed: true,
      input: { confirmation_id: ID, confirm_high_value: true },
    });
  });

  it("allows a new preview when the cart, instructions or confirmation changed", () => {
    const edited = guardAfter([preview()], "yes");
    edited.afterTool("add_to_cart", false);
    expect(edited.beforeTool("preview_order", {}).allowed).toBe(true);

    expect(
      guardAfter([preview()], "yes, leave it at the gate").beforeTool("preview_order", {
        delivery_instructions: "Leave at the gate",
      }).allowed,
    ).toBe(true);

    const expired = guardAfter([preview()], "yes");
    expired.beforeTool("place_order", { confirmation_id: ID });
    expect(expired.beforeTool("preview_order", {}).allowed).toBe(true);
  });
});

describe("readPendingCheckout", () => {
  it("drops the preview once the order is placed or the cart changes", () => {
    const placed = { toolName: "place_order", args: { confirmation_id: ID }, result: { ok: true, order: {} } };
    const added = { toolName: "add_to_cart", args: {}, result: { ok: true, cart: {} } };
    expect(readPendingCheckout([preview(), placed]).confirmationId).toBeNull();
    expect(readPendingCheckout([preview(), added]).confirmationId).toBeNull();
  });

  it("keeps the preview when only the guard refused place_order", () => {
    const refused = { toolName: "place_order", args: {}, result: { ok: false, code: "TURN_BOUNDARY_GUARD" } };
    expect(readPendingCheckout([preview(), refused]).confirmationId).toBe(ID);
  });

  it("falls back to the ID in the message text when no tool results are available", () => {
    expect(readPendingCheckout([], `Total ₹300. Confirmation ID: ${ID}`).confirmationId).toBe(ID);
    expect(readPendingCheckout([], "Anything else?").confirmationId).toBeNull();
  });
});
