/**
 * Checkout rules for the Genie chat, kept out of the prompt so the model cannot talk its way past them:
 *  1. place_order needs a preview shown in the previous turn AND a clear "yes" in the latest message.
 *  2. After that "yes", a repeated preview_order is refused, because it would cancel the confirmed one.
 *  3. Orders above ₹2,000 need a second "yes" (or the ticked box on the preview card).
 */

const CONFIRMATION_ID_REGEX = /\bconf_[0-9a-f]{32}\b/gi;
const MAX_CONFIRMATION_WORDS = 25;

const AFFIRMATIVE_REGEX =
  /(?<![\p{L}\p{M}])(?:yes|yeah|yep|yup|sure|ok|okay|confirm|confirmed|proceed|go\s+ahead|go\s+for\s+it|do\s+it|place\s+(?:it|(?:the\s+|my\s+|this\s+)?order)|order\s+it|sounds\s+good|looks\s+good|haan|haa|han|bilkul|pakka|the+k\s+hai|thik\s+hai|kar\s*do|krdo|mangwa\s*o|mangwa\s+do|bhej\s+do|हाँ|हां|जी|ठीक\s+है)(?![\p{L}\p{M}])|👍|✅/iu;

// Anything that asks, refuses, or changes the order. A false match only costs one more "yes".
const NOT_A_PLAIN_YES_REGEX =
  /\?|(?<![\p{L}\p{M}])(?:no|nope|not|don'?t|never|cancel|stop|wait|hold|later|preview|if|before|after|until|first|but|instead|actually|change|swap|replace|add|remove|make|show|find|search|check|other|another|different|less|more|extra|only|what|when|how|why|which|who|where|nahi|nahin|nhi|mat|ruko|lekin|magar|badal|badlo|hata|hatao|kya|kitna|kitne|kab|kaise|नहीं|मत|रुको)(?![\p{L}\p{M}])/iu;

/** True only for a clear go-ahead such as "yes", "place the order" or "haan kar do". */
export function isExplicitOrderConfirmation(text: string): boolean {
  const cleaned = text
    .normalize("NFKC")
    .replace(/[’‘]/g, "'")
    .replace(/\([^()]*\bconf_[^()]*\)/gi, " ")
    .replace(/\b(?:no\s+(?:problem|issues?|worries)|why\s+not)\b/gi, " ")
    .trim();
  if (!cleaned || cleaned.split(/\s+/).length > MAX_CONFIRMATION_WORDS) return false;
  return AFFIRMATIVE_REGEX.test(cleaned) && !NOT_A_PLAIN_YES_REGEX.test(cleaned);
}

function acknowledgesHighValue(text: string): boolean {
  return /\bconfirm_high_value\s*:\s*true\b|\bhigh[\s-]*value\b/i.test(text);
}

export interface CheckoutToolResult {
  toolName: string;
  args: unknown;
  /** The tool's parsed JSON payload. */
  result: unknown;
}

export interface PendingCheckout {
  confirmationId: string | null;
  /** undefined when unknown (only the message text was available). */
  deliveryInstructions: string | null | undefined;
  highValueAsked: boolean;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function lastConfirmationId(text: string): string | null {
  return text.match(CONFIRMATION_ID_REGEX)?.at(-1)?.toLowerCase() ?? null;
}

/** Works out which preview, if any, the previous assistant turn left waiting for a "yes". */
export function readPendingCheckout(
  results: readonly CheckoutToolResult[],
  assistantText = "",
): PendingCheckout {
  const none: PendingCheckout = {
    confirmationId: null,
    deliveryInstructions: undefined,
    highValueAsked: false,
  };
  if (results.length === 0) {
    return { ...none, confirmationId: lastConfirmationId(assistantText) };
  }

  let pending = none;
  for (const { toolName, args, result } of results) {
    const payload = asRecord(result);
    if (toolName === "preview_order") {
      if (payload.ok === true && typeof payload.confirmation_id === "string") {
        pending = {
          confirmationId: payload.confirmation_id,
          deliveryInstructions:
            typeof payload.delivery_instructions === "string" ? payload.delivery_instructions : null,
          highValueAsked: false,
        };
      }
    } else if (toolName === "place_order") {
      if (payload.code === "HIGH_VALUE_CONFIRMATION_REQUIRED") {
        // The API rolled back, so the same confirmation is still valid.
        const id = asRecord(args).confirmation_id;
        pending = {
          ...pending,
          confirmationId: typeof id === "string" ? id : pending.confirmationId,
          highValueAsked: true,
        };
      } else if (!isCheckoutGuardCode(payload.code)) {
        pending = none; // placed, expired, or the cart changed
      }
    } else if (toolName === "add_to_cart" && payload.ok === true) {
      pending = none;
    }
  }
  return pending;
}

export const CHECKOUT_GUARD_CODES = [
  "TURN_BOUNDARY_GUARD",
  "USER_CONFIRMATION_REQUIRED",
  "PREVIEW_ALREADY_CONFIRMED",
] as const;
export type CheckoutGuardCode = (typeof CHECKOUT_GUARD_CODES)[number];

function isCheckoutGuardCode(code: unknown): boolean {
  return (CHECKOUT_GUARD_CODES as readonly unknown[]).includes(code);
}

export interface CheckoutGuardBlock {
  ok: false;
  code: CheckoutGuardCode;
  message: string;
  confirmation_id?: string;
}

export type CheckoutGuardDecision =
  | { allowed: true; input: unknown }
  | { allowed: false; payload: CheckoutGuardBlock };

function normalizeInstructions(value: unknown): string {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").toLowerCase() : "";
}

/** One guard per chat request (one user message and the model's whole reply to it). */
export function createCheckoutGuard(options: {
  latestUserText: string;
  pending: PendingCheckout;
}) {
  const { latestUserText, pending } = options;
  // The preview card's button sends the confirmation ID in the message itself.
  const confirmedId = isExplicitOrderConfirmation(latestUserText)
    ? (lastConfirmationId(latestUserText) ?? pending.confirmationId)
    : null;
  const highValueConfirmed =
    confirmedId !== null &&
    (acknowledgesHighValue(latestUserText) ||
      (pending.highValueAsked && pending.confirmationId === confirmedId));

  let previewedThisTurn = false;
  let placeAttempted = false;
  let cartChanged = false;

  return {
    confirmedId,

    beforeTool(toolName: string, input: unknown): CheckoutGuardDecision {
      if (toolName === "preview_order") {
        const requested = asRecord(input).delivery_instructions;
        const changesInstructions =
          normalizeInstructions(requested) !== "" &&
          normalizeInstructions(requested) !== normalizeInstructions(pending.deliveryInstructions);
        if (confirmedId && !placeAttempted && !cartChanged && !changesInstructions) {
          return {
            allowed: false,
            payload: {
              ok: false,
              code: "PREVIEW_ALREADY_CONFIRMED",
              message:
                "The user has just confirmed the existing preview. Do not preview again. Call place_order now with this confirmation_id.",
              confirmation_id: confirmedId,
            },
          };
        }
        previewedThisTurn = true;
        return { allowed: true, input };
      }

      if (toolName === "place_order") {
        if (previewedThisTurn) {
          return {
            allowed: false,
            payload: {
              ok: false,
              code: "TURN_BOUNDARY_GUARD",
              message:
                "The order was NOT placed: this preview is new and the user has not seen it yet. Show the bill and its confirmation_id, then wait for a yes in the next message.",
            },
          };
        }
        if (!confirmedId) {
          return {
            allowed: false,
            payload: {
              ok: false,
              code: "USER_CONFIRMATION_REQUIRED",
              message:
                "The order was NOT placed: the latest message is not a clear yes to a preview shown in your previous reply. Answer the user, call preview_order if they want to order, show the bill, and wait for a yes.",
            },
          };
        }
        placeAttempted = true;
        const { confirm_high_value: _dropped, ...rest } = asRecord(input);
        return {
          allowed: true,
          input: {
            ...rest,
            // Always the ID the user said yes to, even if the model mistyped it or picked an older one.
            confirmation_id: confirmedId,
            ...(highValueConfirmed ? { confirm_high_value: true } : {}),
          },
        };
      }

      return { allowed: true, input };
    },

    afterTool(toolName: string, isError: boolean): void {
      if (toolName === "add_to_cart" && !isError) cartChanged = true;
    },
  };
}
