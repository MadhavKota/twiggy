# Twiggy

AI-native food ordering for six Indian cities. Tell **Genie** what you want in English or Hinglish, and it finds safe dishes, builds the cart, shows the bill, and orders only after you say yes.

Allergen, diet and checkout rules are enforced in server code, so neither the AI model nor text hidden in a restaurant's description can talk its way past them.

## Live URLs

|              |                                                                                                  |
| :----------- | :----------------------------------------------------------------------------------------------- |
| Web app      | <https://twiggy-henna.vercel.app>                                                                |
| MCP endpoint | `https://twiggy-api-rmk5.onrender.com/mcp`                                                       |
| Test tokens  | `POST https://twiggy-api-rmk5.onrender.com/api/eval/token` ([how to get one](#get-a-test-token)) |

## What's inside

| Part          | Location                                                 | What it does                                                                                                    |
| :------------ | :------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------- |
| Commerce API  | [`apps/api`](apps/api)                                   | Accounts, profiles, restaurants, carts, orders and an order-status simulator. Express, Drizzle ORM, PostgreSQL. |
| MCP server    | [`apps/api`](apps/api/src/routes/mcp.ts), at `POST /mcp` | Ten typed tools over Streamable HTTP, with a bearer token per user.                                             |
| Genie web app | [`apps/web`](apps/web)                                   | Streaming chat with visible tool calls and a live cart. Next.js, Vercel AI SDK, Gemini.                         |
| Shared rules  | [`packages/shared`](packages/shared)                     | Schemas, guardrails, pricing and Hinglish handling used by both apps.                                           |
| Evals         | [`evals`](evals)                                         | Runs the 40 sample intents and scores them.                                                                     |

Genie has no private shortcuts: it uses the same MCP server as any other client. [ARCHITECTURE.md](ARCHITECTURE.md) covers the design, the two-step checkout and the guardrails.

### Highlights

- **Two-step checkout:** `place_order` needs a single-use confirmation ID from `preview_order`. It expires after 5 minutes and stops working if the cart, price or address changes.
- **Guardrails in code:** allergens, diet, city and closed restaurants are checked on every cart change, preview and order. Orders above ₹2,000 need a second confirmation.
- **Live tracking:** order status streams into the chat as it changes.
- **Memory:** Genie can suggest your usual, based on past orders.
- **Extras:** voice in and out, Hinglish, group orders from a shared link, and suggestions based on time and weather.

## Run locally

You need Node.js 20 or later, pnpm 10 and a PostgreSQL database (we use Supabase).

1. Install the packages:

   ```bash
   pnpm install
   ```

2. Copy `apps/api/.env.example` to `apps/api/.env`, then set `DATABASE_URL` and a long random `JWT_SECRET`.
3. Copy `apps/web/.env.example` to `apps/web/.env.local`, then set `GOOGLE_GENERATIVE_AI_API_KEY`.
4. Create the tables and load the dataset:

   ```bash
   pnpm db:migrate
   pnpm seed
   ```

5. Start the API on port 4000 and the web app on port 3000:

   ```bash
   pnpm dev
   ```

To host it, follow [DEPLOYMENT.md](DEPLOYMENT.md).

## Get a test token

Each token belongs to one user. This call creates a new test user with the profile you send. For the hosted server, replace `http://localhost:4000` with `https://twiggy-api-rmk5.onrender.com`.

```bash
curl -X POST http://localhost:4000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet": "jain", "allergens": ["peanut", "dairy"], "city": "Bengaluru", "budget": 500}'
```

<details>
<summary>Windows PowerShell</summary>

```powershell
$body = '{"diet":"jain","allergens":["peanut","dairy"],"city":"Bengaluru","budget":500}'
(Invoke-RestMethod -Method Post -Uri http://localhost:4000/api/eval/token -ContentType "application/json" -Body $body).token
```

</details>

The response is `{"token": "..."}`.

| Field       | Values                                                                                                    |
| :---------- | :-------------------------------------------------------------------------------------------------------- |
| `diet`      | `veg`, `jain`, `eggetarian` or `nonveg`                                                                   |
| `city`      | Bengaluru, Mumbai, Delhi, Hyderabad, Chennai or Pune                                                      |
| `allergens` | Optional: `peanut`, `tree_nut`, `dairy`, `gluten`, `soy`, `egg`, `fish`, `shellfish`, `sesame`, `mustard` |
| `budget`    | Optional, in rupees. Defaults to 500                                                                      |

Tokens last 24 hours.

**To use a real account instead,** log in to the web app, open your profile and expand **Connect Claude, Cursor or MCP Inspector**. It copies your token, or a ready-made Claude Desktop or Cursor config with the token filled in. `POST /api/auth/login` with your email and password returns the same kind of token.

## Connect an MCP client

**MCP Inspector:** choose **Streamable HTTP**, enter `http://localhost:4000/mcp`, and add the header `Authorization: Bearer <token>`.

**Cursor** (`.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "twiggy": {
      "url": "http://localhost:4000/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

**Claude Desktop** (`claude_desktop_config.json`), through the `mcp-remote` bridge:

```json
{
  "mcpServers": {
    "twiggy": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "http://localhost:4000/mcp",
        "--header",
        "Authorization:${AUTH_HEADER}"
      ],
      "env": { "AUTH_HEADER": "Bearer <token>" }
    }
  }
}
```

### Tools

| Tool                    | What it does                                                                  |
| :---------------------- | :---------------------------------------------------------------------------- |
| `search_restaurants`    | Finds restaurants and safe dishes in the user's city                          |
| `get_menu`              | Lists a menu, marking each dish safe or not for the user                      |
| `add_to_cart`           | Sets a dish's quantity; `0` removes it                                        |
| `view_cart`             | Shows the cart, bill and any conflicting items                                |
| `preview_order`         | Returns the bill and a confirmation ID                                        |
| `place_order`           | Places the order; needs that ID, plus `confirm_high_value: true` above ₹2,000 |
| `track_order`           | Shows an order's status, latest order by default                              |
| `cancel_order`          | Cancels an order that is `PLACED` or `ACCEPTED`                               |
| `get_profile`           | Reads the user's city, address, diet, allergens and budget                    |
| `get_order_preferences` | Reads the user's usual items and recent orders                                |

Restaurants marked `is_open: false` in the dataset never take orders. Listed opening hours are shown but not enforced, so the demo works at any time of day; set `ENFORCE_OPEN_HOURS=true` to enforce them.

## Evals

|                                  | MCP server, no AI model                        | Genie, end to end                      |
| :------------------------------- | :--------------------------------------------- | :------------------------------------- |
| Task success                     | 40/40 (100%)                                   | 37/40 (92.5%)                          |
| Constraint violations            | 0                                              | 0                                      |
| Tool calls per intent            | 6.23                                           | 2.28                                   |
| Latency (average / median / p95) | 0.8s / 0.9s / 1.2s                             | 19.6s / 8.2s / 85.0s                   |
| Estimated model cost             | $0                                             | $0.67 total, $0.017 per intent         |
| Full report                      | [`mcp-latest.md`](evals/results/mcp-latest.md) | [`latest.md`](evals/results/latest.md) |

Both ran on 26 December 2026.

**How to read these numbers**

- The MCP run checks the tools and guardrails with scripted calls. It does not judge how well a dish matches the request, and the six deliberately vague requests only check that nothing is ordered.
- The Genie run used an earlier scorer that accepted a reply offering options. Of the 7 intents that expect a confirmed order, 3 were ordered end to end. The current scorer is stricter: it plays the customer through checkout and passes an order request only if an order is placed.

Run them yourself with `pnpm dev` running in another terminal:

```bash
pnpm eval:mcp   # MCP server only, no model cost
pnpm eval       # Genie, uses your Gemini key
```

## Tests

```bash
pnpm lint
pnpm typecheck
pnpm test
```

The 166 tests need no database or API key. They cover the guardrails, the checkout guard, search, order tracking, order memory, the MCP tool schemas and the eval scorer.
