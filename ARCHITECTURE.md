# Architecture

## 1. Overview

```mermaid
flowchart LR
    Browser["Genie Web App (Next.js)"] -->|Bearer JWT| ChatAPI["/api/chat (Vercel AI SDK + checkout guard)"]
    Browser -->|Bearer JWT + Fetch SSE| RestAPI["Commerce REST API (apps/api)"]
    Guest["Group Order Guest (/group/:token)"] -->|Rate-limited Guest API| RestAPI
    ChatAPI -->|"MCP client + Bearer JWT"| MCP["Stateless Streamable HTTP /mcp"]
    External["Other MCP clients (Claude Desktop, Cursor, Inspector)"] -->|Bearer JWT| MCP
    MCP --> Guardrails["Code-Level Guardrail Engine"]
    RestAPI --> Guardrails
    Guardrails --> Services["Commerce & Lifecycle Simulator"]
    Services --> DB[("PostgreSQL (Drizzle ORM)")]
    RestAPI --> Weather["Open-Meteo Cache (30m TTL, 2s timeout)"]
```

- **One path for every client**: Genie calls the same `POST /mcp` endpoint as external MCP clients, so the same guardrails apply to both.
- **No server memory**: `/mcp` starts a fresh transport for each request, and an order's status is worked out from the time it was placed. The API can restart or run several copies without losing track of an order.

---

## 2. Two-step checkout

```mermaid
sequenceDiagram
    participant U as User
    participant C as /api/chat (Genie)
    participant M as POST /mcp
    participant D as PostgreSQL

    U->>C: "Order this with leave at gate"
    C->>M: preview_order({ delivery_instructions })
    M->>D: Re-validate all guardrails, expire prior confirmations, insert order_confirmations (SHA-256 hash, 5m TTL)
    M-->>C: { confirmation_id, subtotal, gst_amount, total_amount, eta_mins, requires_high_value_confirmation }
    Note over C: Checkout guard blocks place_order until the next message is a clear yes
    C-->>U: Render interactive Order Preview Card & wait for explicit confirmation

    U->>C: "Yes, confirm" (or clicks Confirm & Place Order)
    C->>M: place_order({ confirmation_id, confirm_high_value? })
    M->>D: BEGIN -> SELECT cart FOR UPDATE -> Atomic claim used_at -> Verify SHA-256 hash -> Re-run all guardrails -> Check ₹2,000 gate -> INSERT orders -> CLEAR cart & share_token -> COMMIT
    M-->>C: { ok: true, order }
```

**In the chat,** a guard in code decides whether an order can be placed ([`checkoutGuard.ts`](packages/shared/src/checkoutGuard.ts)). In `/api/chat`, `place_order` runs only if the latest user message is a clear yes and the previous reply left a preview open. The guard then:

- sends the `confirmation_id` the user was shown, whatever ID the model passes;
- refuses a repeated `preview_order` after that yes, because a new preview would cancel the confirmed one;
- drops `confirm_high_value` on the first yes, so orders above ₹2,000 are asked about twice (ticking the box on the preview card counts as the second yes).

**For every client,** including external ones that skip the chat guard, the database enforces the confirmation. The ID is checked in code rather than in the prompt so that a mistaken or manipulated model still cannot place an order without a valid preview.

If `confirm_high_value !== true` when `total_amount > 2000`, the transaction rolls back, so the same `confirmation_id` can still be used once the user confirms.

Replaying a used `confirmation_id` returns `CONFIRMATION_ALREADY_USED` together with the `order` it created, so a client that lost the first response can recover without ordering twice.

---

## 3. Guardrails

Every rule below runs in TypeScript ([`services/guardrails.ts`](apps/api/src/services/guardrails.ts) and [`shared/guardrails.ts`](packages/shared/src/guardrails.ts)) before a dish enters a cart, and again in `preview_order` and `place_order`.

They run in this order. Lasting conflicts come first, so a sold-out dish or closed restaurant never hides an allergen or diet conflict.

| Check | Blocks when | Error code |
| :--- | :--- | :--- |
| City | The restaurant is not in the user's city | `CITY_MISMATCH` |
| Allergens | The dish's allergen tags or text match the user's allergens | `ALLERGEN_VIOLATION` |
| Diet | The dish breaks the user's `veg`, `jain` or `eggetarian` diet | `DIET_VIOLATION` |
| Availability | The dish is sold out | `DISH_UNAVAILABLE` |
| Restaurant open | The dataset says `is_open: false` | `RESTAURANT_CLOSED` |

- **Allergens** cover ten types: peanut, tree nut, dairy, gluten, soy, egg, fish, shellfish, sesame and mustard. Dish text is scanned as well as tags, using English and Indian ingredient names. This catches dishes such as "Fish Fry", which the dataset lists without a fish tag. Phrases such as "peanut-free", "eggless" and "coconut milk" are handled, and vague words such as "mixed nuts" block every allergen they could mean.
- **Jain** needs the dataset's `jain_friendly` flag, and also blocks onion, garlic, potato, other root vegetables, mushroom and honey found in the text.
- **Opening hours** are enforced only with `ENFORCE_OPEN_HOURS=true`, because every restaurant in the dataset is shut from 02:00 to 10:00 IST.
- **Hidden instructions** in restaurant and dish text are redacted when the data is loaded and again whenever it is returned. The filter covers English and Hinglish, invisible characters, HTML and chat tags, fake prices and tool-call text. Tool results also tell the model to treat merchant text as data.
- **Changes during checkout** are caught by locking the cart row, claiming the confirmation ID in one step, and comparing a SHA-256 hash of the items, prices, address and delivery instructions.

---

## 4. Group orders

- The host creates a share link that lasts 24 hours and can be replaced or revoked.
- Guests open `/group/[token]` without logging in. They see the host's city, diet and allergens, but never the host's email or address.
- Everything a guest adds is checked against the **host's** guardrails.
- Guests cannot clear the cart, switch restaurants or place the order.
- Over MCP, the host can remove guests' copies of a dish with `add_to_cart({ dish_id, quantity: 0, remove_guest_items: true })`.

---

## 5. When Genie asks and when it acts

This policy lives in the system prompt ([`route.ts`](apps/web/src/app/api/chat/route.ts)). The checkout and safety rules above do not depend on it.

- **Act** when the request names a dish, cuisine, restaurant, budget, delivery time or spice level.
- **Ask one question** when the request is too vague to search for, such as "I'm hungry".
- **Always preview** the order and wait for a yes before placing it.
- **Reply in the user's language**, English or Hinglish.
