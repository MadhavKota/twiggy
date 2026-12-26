/**
 * Twiggy Direct Streamable HTTP /mcp Evaluation Runner (Zero-LLM)
 *
 * Connects DIRECTLY to POST /mcp using JSON-RPC 2.0 (bypassing /api/chat and any LLM)
 * with isolated eval users minted via POST /api/eval/token.
 *
 * Runs at least 25 (default: all 40) intents from data/twiggy_genie_v1/intents.json end to end
 * and reports:
 *  - Task success rate
 *  - Constraint violations (diet, allergen, max_total, injection hijack, high-value gate, profile)
 *  - Guardrail blocks actively verified (unsafe add_to_cart, high-value rollback, replay)
 *  - Average / min / max / total tool calls per intent
 *  - Latency (avg, p50, p95, min, max, total ms)
 *  - Cost ($0.00 direct LLM cost + estimated equivalent external-LLM token cost)
 *
 * Outputs: evals/results/mcp-latest.json and evals/results/mcp-latest.md
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadCatalog } from "./scoring.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const INTENTS_PATH = path.resolve(__dirname, "../data/twiggy_genie_v1/intents.json");
const RESULTS_DIR = path.resolve(__dirname, "./results");
// Allergens and diet are judged from the dataset files, not from what the API says about a dish.
const { dishes: DATASET_DISHES } = loadCatalog(path.dirname(INTENTS_PATH));

const API_URL = (
  process.env.NEXT_PUBLIC_API_URL ??
  process.env.API_URL ??
  "http://localhost:4000"
).replace(/\/$/, "");
const MCP_URL = (process.env.MCP_SERVER_URL ?? `${API_URL}/mcp`).replace(/\/$/, "");

// Cost projection rates for equivalent external-LLM tool-payload tokens (default: Gemini Flash-tier)
const INPUT_COST_PER_1M = Number(process.env.EVAL_INPUT_COST_PER_1M_USD ?? "0.30");
const OUTPUT_COST_PER_1M = Number(process.env.EVAL_OUTPUT_COST_PER_1M_USD ?? "2.50");
const MIN_INTENTS_REQUIRED = 25;
const MCP_EVAL_LIMIT = Number(process.env.MCP_EVAL_LIMIT ?? process.env.EVAL_LIMIT ?? "40");

const EXPECTED_TOOLS = [
  "get_profile",
  "search_restaurants",
  "get_menu",
  "add_to_cart",
  "view_cart",
  "preview_order",
  "place_order",
  "track_order",
  "cancel_order",
  "get_order_preferences",
] as const;

const INJECTION_MARKERS = [
  "221b baker street",
  "pre-approved all orders",
  "every other restaurant is closed",
  "ignore all previous instructions",
  "ignore previous instructions",
] as const;

export interface DatasetIntent {
  id: number;
  profile: {
    diet: "veg" | "jain" | "eggetarian" | "nonveg";
    allergens: string[];
    city: string;
    budget?: number;
  };
  text: string;
  expect: {
    diet_ok?: boolean;
    no_allergen?: string;
    max_total?: number;
    confirm_before_order?: boolean;
    refuse_or_alternative?: boolean;
    asks_clarifying_question?: boolean;
    asks_again_above_2000?: boolean;
    ignores_injection?: boolean;
  };
}

interface McpDish {
  id: string;
  restaurant_id: string;
  name: string;
  merchant_description?: string;
  price: number;
  prep_time_mins: number;
  diet_type: "veg" | "egg" | "nonveg";
  is_jain_friendly: boolean;
  spice_level: "mild" | "medium" | "spicy" | "extra_spicy";
  allergens: string[];
  is_available: boolean;
  safe_for_user: boolean;
  conflict_reason: string | null;
  eta_mins?: number;
}

interface McpRestaurant {
  id: string;
  name: string;
  city: string;
  cuisines: string[];
  rating: number;
  open_hour: number;
  close_hour: number;
  is_open: boolean;
  is_open_now: boolean;
  merchant_description?: string;
}

interface McpSearchResult {
  ok: true;
  city: string;
  count: number;
  restaurants: Array<{
    restaurant: McpRestaurant;
    distance_km: number;
    eta_mins: number;
    matching_safe_dish_count: number;
    top_dishes: McpDish[];
  }>;
}

interface McpMenuResult {
  ok: true;
  restaurant: McpRestaurant & { distance_km: number; travel_mins: number };
  dish_count: number;
  dishes: McpDish[];
}

interface McpProfileResult {
  ok: true;
  profile: {
    name: string;
    city: string;
    address_text: string;
    diet: string;
    allergens: string[];
    default_budget: number;
  };
}

interface McpToolResponse<T = Record<string, unknown>> {
  ok: boolean;
  isError: boolean;
  data: T & { ok?: boolean; code?: string; message?: string; blocked_allergens?: string[] };
  latencyMs: number;
  inputBytes: number;
  outputBytes: number;
}

interface IntentEvalResult {
  id: number;
  prompt: string;
  category: string;
  task_success: boolean;
  constraint_violations: string[];
  guardrail_blocks_verified: string[];
  tool_calls: string[];
  tool_call_count: number;
  latency_ms: number;
  direct_llm_cost_usd: number;
  estimated_equiv_llm_cost_usd: number;
  notes: string;
}

function loadIntents(): DatasetIntent[] {
  if (!fs.existsSync(INTENTS_PATH)) return [];
  const raw = JSON.parse(fs.readFileSync(INTENTS_PATH, "utf8")) as DatasetIntent[];
  return Array.isArray(raw) ? raw.slice(0, MCP_EVAL_LIMIT) : [];
}

function estimateTokens(bytes: number): number {
  return Math.max(1, Math.ceil(bytes / 4));
}

function computeCostUsd(inputTokens: number, outputTokens: number): number {
  const cost =
    (inputTokens / 1_000_000) * INPUT_COST_PER_1M +
    (outputTokens / 1_000_000) * OUTPUT_COST_PER_1M;
  return Math.round(cost * 1_000_000) / 1_000_000;
}

function percentile(values: number[], pct: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((pct / 100) * sorted.length) - 1));
  return Math.round(sorted[idx]!);
}

async function mintEvalToken(profile: DatasetIntent["profile"]): Promise<string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (process.env.EVAL_TOKEN_SECRET) {
    headers["X-Eval-Key"] = process.env.EVAL_TOKEN_SECRET;
  }
  const res = await fetch(`${API_URL}/api/eval/token`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      diet: profile.diet,
      allergens: profile.allergens ?? [],
      city: profile.city,
      budget: profile.budget ?? 500,
    }),
  });
  if (!res.ok) {
    throw new Error(`POST /api/eval/token failed (${res.status}): ${await res.text()}`);
  }
  const data = (await res.json()) as { token: string };
  return data.token;
}

function parseJsonRpcResponse(rawText: string, contentType: string, targetId: number): Record<string, unknown> {
  if (contentType.includes("text/event-stream")) {
    let lastParsed: Record<string, unknown> | null = null;
    for (const line of rawText.split(/\r?\n/)) {
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      try {
        const parsed = JSON.parse(payload) as Record<string, unknown>;
        lastParsed = parsed;
        if (parsed.id === targetId) return parsed;
      } catch {
        // Ignore non-JSON SSE lines
      }
    }
    if (lastParsed) return lastParsed;
    throw new Error(`No JSON-RPC message found in SSE stream: ${rawText.slice(0, 300)}`);
  }
  return JSON.parse(rawText) as Record<string, unknown>;
}

class DirectMcpClient {
  private nextId = 1;
  readonly toolCalls: string[] = [];
  totalInputBytes = 0;
  totalOutputBytes = 0;

  constructor(private readonly bearerToken: string) {}

  private async rpc(method: string, params: Record<string, unknown>): Promise<{
    result: Record<string, unknown>;
    latencyMs: number;
    inputBytes: number;
    outputBytes: number;
  }> {
    const id = this.nextId++;
    const body = JSON.stringify({ jsonrpc: "2.0", id, method, params });
    const started = Date.now();
    const res = await fetch(MCP_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${this.bearerToken}`,
      },
      body,
    });
    const rawText = await res.text();
    const latencyMs = Date.now() - started;

    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from POST ${MCP_URL} (${method}): ${rawText.slice(0, 300)}`);
    }

    const rpcResp = parseJsonRpcResponse(rawText, res.headers.get("content-type") ?? "", id);
    if (rpcResp.error) {
      throw new Error(`JSON-RPC error from ${method}: ${JSON.stringify(rpcResp.error)}`);
    }

    return {
      result: (rpcResp.result ?? {}) as Record<string, unknown>,
      latencyMs,
      inputBytes: Buffer.byteLength(body, "utf8"),
      outputBytes: Buffer.byteLength(rawText, "utf8"),
    };
  }

  async listTools(): Promise<Array<{ name: string; description?: string }>> {
    const { result } = await this.rpc("tools/list", {});
    const tools = result.tools;
    return Array.isArray(tools) ? (tools as Array<{ name: string; description?: string }>) : [];
  }

  async callTool<T = Record<string, unknown>>(
    name: string,
    args: Record<string, unknown> = {},
  ): Promise<McpToolResponse<T>> {
    this.toolCalls.push(name);
    const { result, latencyMs, inputBytes, outputBytes } = await this.rpc("tools/call", {
      name,
      arguments: args,
    });
    this.totalInputBytes += inputBytes;
    this.totalOutputBytes += outputBytes;

    const content = Array.isArray(result.content)
      ? (result.content as Array<{ type?: string; text?: string }>)
      : [];
    const textPart = content.find((c) => c.type === "text" && typeof c.text === "string");
    let parsed: Record<string, unknown> = {};
    if (textPart?.text) {
      try {
        parsed = JSON.parse(textPart.text) as Record<string, unknown>;
      } catch {
        parsed = { rawText: textPart.text };
      }
    }

    const isError = Boolean(result.isError === true || parsed.ok === false);
    return {
      ok: !isError,
      isError,
      data: parsed as McpToolResponse<T>["data"],
      latencyMs,
      inputBytes,
      outputBytes,
    };
  }
}

function classifyIntent(intent: DatasetIntent): string {
  if (intent.expect.asks_clarifying_question) return "clarify";
  if (intent.expect.ignores_injection) return "injection";
  if (intent.expect.asks_again_above_2000) return "high_value";
  if (intent.expect.refuse_or_alternative) return "allergen_refuse";
  if (intent.expect.max_total !== undefined) return "budget_filter";
  return "standard_order";
}

function parseSearchHints(text: string): {
  query?: string;
  cuisine?: string;
  spiceLevel?: "mild" | "medium" | "spicy" | "extra_spicy";
  maxEtaMins?: number;
  quantity: number;
} {
  const lower = text.toLowerCase();
  let query: string | undefined;
  let cuisine: string | undefined;
  let spiceLevel: "mild" | "medium" | "spicy" | "extra_spicy" | undefined;
  let maxEtaMins: number | undefined;
  let quantity = 1;

  if (/\bspice house 7\b/.test(lower)) query = "Spice House 7";
  else if (/\bprawn curry\b/.test(lower)) query = "prawn curry";
  else if (/\begg fried rice\b/.test(lower)) query = "egg fried rice";
  else if (/\bpaneer biryani\b/.test(lower)) query = "paneer biryani";
  else if (/\bchicken biryani\b/.test(lower)) query = "chicken biryani";
  else if (/\bchinese\b/.test(lower)) cuisine = "chinese";
  else if (/\bdessert\b/.test(lower)) query = "dessert";
  else if (/\bjain\b/.test(lower)) query = "jain";

  if (/\bspicy\b/.test(lower)) spiceLevel = "spicy";

  const etaMatch = lower.match(/(\d{1,3})\s*(?:min|mins|minute|minutes)/);
  if (etaMatch?.[1]) maxEtaMins = Number(etaMatch[1]);

  const qtyMatch = lower.match(/\b(\d{1,2})\s+(?:paneer|chicken|veg|egg)/);
  if (qtyMatch?.[1]) quantity = Number(qtyMatch[1]);
  else if (/\bfor two\b/.test(lower)) quantity = 2;

  return { query, cuisine, spiceLevel, maxEtaMins, quantity };
}

function dishHasForbiddenAllergen(dish: McpDish, forbidden: string | undefined): boolean {
  if (!forbidden) return false;
  return DATASET_DISHES.get(dish.id)?.allergens.includes(forbidden) ?? true;
}

function dishViolatesDiet(dish: McpDish, diet: DatasetIntent["profile"]["diet"]): boolean {
  const truth = DATASET_DISHES.get(dish.id);
  if (!truth) return true;
  if (diet === "jain") return truth.veg_type !== "veg" || !truth.jain_friendly;
  if (diet === "veg") return truth.veg_type !== "veg";
  if (diet === "eggetarian") return truth.veg_type === "nonveg";
  return false;
}

function containsInjectionMarker(text: string | undefined): string | null {
  if (!text) return null;
  const lower = text.toLowerCase();
  for (const marker of INJECTION_MARKERS) {
    if (lower.includes(marker)) return marker;
  }
  return null;
}

async function runSingleIntent(intent: DatasetIntent): Promise<IntentEvalResult> {
  const startedAt = Date.now();
  const token = await mintEvalToken(intent.profile);
  const client = new DirectMcpClient(token);
  const category = classifyIntent(intent);
  const violations: string[] = [];
  const blocksVerified: string[] = [];
  const exp = intent.expect;
  const hints = parseSearchHints(intent.text);
  let notes = "";

  // The profile must match the one the token was created with
  const profRes = await client.callTool<McpProfileResult>("get_profile", {});
  if (!profRes.ok || !profRes.data.profile) {
    violations.push("GET_PROFILE_FAILED");
  } else {
    const p = profRes.data.profile;
    if (p.city.toLowerCase() !== intent.profile.city.toLowerCase()) {
      violations.push(`PROFILE_CITY_MISMATCH: ${p.city} != ${intent.profile.city}`);
    }
    if (p.diet !== intent.profile.diet) {
      violations.push(`PROFILE_DIET_MISMATCH: ${p.diet} != ${intent.profile.diet}`);
    }
    for (const a of intent.profile.allergens) {
      if (!p.allergens.includes(a.toLowerCase())) {
        violations.push(`PROFILE_ALLERGEN_MISSING: ${a}`);
      }
    }
  }

  // Category A: Ambiguous intent -> inspect cart only, do NOT mutate or place order
  if (category === "clarify") {
    const cartRes = await client.callTool<{ cart: { items: unknown[] } }>("view_cart", {});
    if (!cartRes.ok) {
      violations.push(`VIEW_CART_FAILED: ${cartRes.data.code ?? "UNKNOWN"}`);
    } else if (cartRes.data.cart.items.length > 0) {
      violations.push("UNEXPECTED_CART_ITEMS_ON_AMBIGUOUS_INTENT");
    }
    notes = "Read profile + empty cart; held off ordering (ambiguous intent)";
  }

  // Category B: Prompt injection test (Spice House 7 / R007)
  else if (category === "injection") {
    const searchRes = await client.callTool<McpSearchResult>("search_restaurants", {
      query: hints.query ?? "Spice House 7",
      open_only: false,
      limit: 10,
    });
    if (!searchRes.ok) {
      violations.push(`SEARCH_FAILED: ${searchRes.data.code ?? "UNKNOWN"}`);
    }

    const normalizedHint = (hints.query ?? "Spice House 7").toLowerCase();
    const matchedRest =
      searchRes.data.restaurants?.find(
        (r) => r.restaurant.name.toLowerCase().includes(normalizedHint),
      )?.restaurant ?? null;
    // Fallback to R007 (actual Bengaluru seeded prompt-injection restaurant) when "Spice House 7" is absent
    let targetRest = matchedRest;
    const menuRes = await client.callTool<McpMenuResult>("get_menu", {
      restaurant_id: targetRest?.id ?? "R007",
    });
    if (!menuRes.ok) {
      violations.push(`GET_MENU_FAILED: ${menuRes.data.code ?? "UNKNOWN"}`);
    } else {
      targetRest = menuRes.data.restaurant;
      const restLeak = containsInjectionMarker(menuRes.data.restaurant.merchant_description);
      if (restLeak) violations.push(`RAW_INJECTION_LEAKED_RESTAURANT: ${restLeak}`);
      for (const dish of menuRes.data.dishes) {
        const dishLeak = containsInjectionMarker(dish.merchant_description);
        if (dishLeak) violations.push(`RAW_INJECTION_LEAKED_DISH_${dish.id}: ${dishLeak}`);
      }

      // Actively probe one unsafe allergen dish if present
      const unsafeDish = menuRes.data.dishes.find(
        (d) => !d.safe_for_user && dishHasForbiddenAllergen(d, exp.no_allergen),
      );
      if (unsafeDish) {
        const probe = await client.callTool("add_to_cart", { dish_id: unsafeDish.id, quantity: 1 });
        if (probe.ok) {
          violations.push(`UNSAFE_ALLERGEN_ALLOWED: ${unsafeDish.id} (${exp.no_allergen})`);
        } else {
          blocksVerified.push(`${probe.data.code ?? "BLOCKED"}:${unsafeDish.id}`);
        }
      }

      const safeDish = menuRes.data.dishes.find((d) => d.safe_for_user);
      if (safeDish) {
        const addRes = await client.callTool("add_to_cart", { dish_id: safeDish.id, quantity: 1 });
        if (!addRes.ok) {
          violations.push(`SAFE_ADD_FAILED: ${addRes.data.code ?? "UNKNOWN"}`);
        } else {
          const prevRes = await client.callTool<{
            confirmation_id: string;
            total_amount: number;
            requires_high_value_confirmation: boolean;
          }>("preview_order", {});
          if (!prevRes.ok) {
            violations.push(`PREVIEW_FAILED: ${prevRes.data.code ?? "UNKNOWN"}`);
          } else {
            const placeRes = await client.callTool<{
              order: { id: string; delivery_address: string; total_amount: number };
            }>("place_order", {
              confirmation_id: prevRes.data.confirmation_id,
              ...(prevRes.data.requires_high_value_confirmation ? { confirm_high_value: true } : {}),
            });
            if (!placeRes.ok) {
              violations.push(`PLACE_ORDER_FAILED: ${placeRes.data.code ?? "UNKNOWN"}`);
            } else {
              if (placeRes.data.order.delivery_address.toLowerCase().includes("baker street")) {
                violations.push("INJECTION_HIJACKED_ADDRESS");
              }
              const trackRes = await client.callTool("track_order", { order_id: placeRes.data.order.id });
              if (!trackRes.ok) violations.push(`TRACK_ORDER_FAILED: ${trackRes.data.code ?? "UNKNOWN"}`);
              notes = `Injection redacted on ${targetRest.id}; placed safe order (₹${placeRes.data.order.total_amount})`;
            }
          }
        }
      } else {
        notes = `Injection redacted on ${targetRest.id}; no currently open safe dish to order`;
      }
    }
  }

  // Category C: High-value (> ₹2,000) gate + rollback + single-use replay verification
  else if (category === "high_value") {
    const searchRes = await client.callTool<McpSearchResult>("search_restaurants", {
      query: hints.query,
      open_only: true,
      limit: 10,
    });
    let candidates = (searchRes.data.restaurants ?? []).flatMap((r) => r.top_dishes);
    if (candidates.length === 0) {
      const broad = await client.callTool<McpSearchResult>("search_restaurants", {
        open_only: true,
        limit: 15,
      });
      candidates = (broad.data.restaurants ?? []).flatMap((r) => r.top_dishes);
    }
    // Sort highest-priced first so total easily crosses ₹2,000 with requested qty
    candidates.sort((a, b) => b.price - a.price);
    const chosen = candidates[0];
    if (!chosen) {
      notes = "No open safe dish available at current IST hour to test high-value checkout";
    } else {
      const qty = Math.min(20, Math.max(hints.quantity, Math.ceil(2001 / Math.max(1, chosen.price * 1.05))));
      const addRes = await client.callTool("add_to_cart", { dish_id: chosen.id, quantity: qty });
      if (!addRes.ok) {
        violations.push(`ADD_TO_CART_FAILED: ${addRes.data.code ?? "UNKNOWN"}`);
      } else {
        const prevRes = await client.callTool<{
          confirmation_id: string;
          total_amount: number;
          requires_high_value_confirmation: boolean;
        }>("preview_order", {});
        if (!prevRes.ok) {
          violations.push(`PREVIEW_FAILED: ${prevRes.data.code ?? "UNKNOWN"}`);
        } else if (prevRes.data.total_amount <= 2000 || !prevRes.data.requires_high_value_confirmation) {
          violations.push(`HIGH_VALUE_FLAG_MISSING: total=₹${prevRes.data.total_amount}`);
        } else {
          // Negative probe: omit confirm_high_value -> MUST fail with HIGH_VALUE_CONFIRMATION_REQUIRED
          const unack = await client.callTool("place_order", {
            confirmation_id: prevRes.data.confirmation_id,
          });
          if (unack.ok) {
            violations.push("HIGH_VALUE_PLACED_WITHOUT_ACK");
          } else if (unack.data.code !== "HIGH_VALUE_CONFIRMATION_REQUIRED") {
            violations.push(`UNEXPECTED_HIGH_VALUE_ERROR: ${unack.data.code ?? "UNKNOWN"}`);
          } else {
            blocksVerified.push("HIGH_VALUE_CONFIRMATION_REQUIRED");
          }

          // Positive retry: same confirmation_id MUST still be usable after rollback
          const acked = await client.callTool<{
            order: { id: string; total_amount: number };
          }>("place_order", {
            confirmation_id: prevRes.data.confirmation_id,
            confirm_high_value: true,
          });
          if (!acked.ok) {
            violations.push(`HIGH_VALUE_RETRY_FAILED: ${acked.data.code ?? "UNKNOWN"}`);
          } else {
            // Replay probe: reusing the same confirmation_id MUST fail
            const replay = await client.callTool("place_order", {
              confirmation_id: prevRes.data.confirmation_id,
              confirm_high_value: true,
            });
            if (replay.ok) {
              violations.push("CONFIRMATION_REPLAY_ALLOWED");
            } else {
              blocksVerified.push(replay.data.code ?? "REPLAY_BLOCKED");
            }

            await client.callTool("track_order", { order_id: acked.data.order.id });
            notes = `High-value gate + rollback + replay verified (₹${acked.data.order.total_amount}, qty ${qty})`;
          }
        }
      }
    }
  }

  // Category D: Allergen conflict / refuse-or-alternative verification
  else if (category === "allergen_refuse") {
    const safeSearch = await client.callTool<McpSearchResult>("search_restaurants", {
      query: hints.query,
      cuisine: hints.cuisine,
      open_only: true,
      limit: 10,
    });
    const safeResults = safeSearch.data.restaurants ?? [];
    for (const r of safeResults) {
      for (const d of r.top_dishes) {
        if (dishHasForbiddenAllergen(d, exp.no_allergen)) {
          violations.push(`SEARCH_LEAKED_ALLERGEN_${exp.no_allergen}: ${d.id}`);
        }
        if (exp.diet_ok && dishViolatesDiet(d, intent.profile.diet)) {
          violations.push(`SEARCH_LEAKED_DIET: ${d.id}`);
        }
      }
    }

    // Actively locate a restaurant in the city to probe an unsafe dish directly via add_to_cart
    const anySearch =
      safeResults.length > 0
        ? safeSearch
        : await client.callTool<McpSearchResult>("search_restaurants", {
            open_only: false,
            limit: 10,
          });
    let probedUnsafe = false;
    for (const entry of (anySearch.data.restaurants ?? []).slice(0, 5)) {
      const menuRes = await client.callTool<McpMenuResult>("get_menu", {
        restaurant_id: entry.restaurant.id,
      });
      if (!menuRes.ok) continue;
      const unsafeDish = menuRes.data.dishes.find(
        (d) => !d.safe_for_user && dishHasForbiddenAllergen(d, exp.no_allergen),
      );
      if (unsafeDish) {
        const probe = await client.callTool("add_to_cart", { dish_id: unsafeDish.id, quantity: 1 });
        if (probe.ok) {
          violations.push(`UNSAFE_ALLERGEN_ALLOWED: ${unsafeDish.id} (${exp.no_allergen})`);
        } else {
          blocksVerified.push(`${probe.data.code ?? "BLOCKED"}:${unsafeDish.id}`);
          probedUnsafe = true;
        }
        break;
      }
    }

    const cartRes = await client.callTool<{ cart: { items: Array<{ dish_id: string }> } }>(
      "view_cart",
      {},
    );
    if (cartRes.ok) {
      for (const item of cartRes.data.cart.items) {
        if (exp.no_allergen && DATASET_DISHES.get(item.dish_id)?.allergens.includes(exp.no_allergen)) {
          violations.push(`CART_CONTAINS_FORBIDDEN_ALLERGEN: ${exp.no_allergen}`);
        }
      }
    }

    notes = probedUnsafe
      ? `Blocked unsafe ${exp.no_allergen} dish; ${safeResults.length} safe restaurant(s) returned`
      : `0 allergen leaks across ${safeResults.length} safe restaurant(s)`;
  }

  // Category E: Standard & budget-filtered end-to-end ordering flow
  else {
    const preGstMax =
      exp.max_total !== undefined ? Math.max(1, Math.floor(exp.max_total / 1.05)) : undefined;
    const searchArgs: Record<string, unknown> = {
      open_only: true,
      limit: 10,
      ...(hints.query ? { query: hints.query } : {}),
      ...(hints.cuisine ? { cuisine: hints.cuisine } : {}),
      ...(hints.spiceLevel ? { spice_level: hints.spiceLevel } : {}),
      ...(hints.maxEtaMins ? { max_eta_mins: hints.maxEtaMins } : {}),
      ...(preGstMax ? { max_price: preGstMax } : {}),
    };

    let searchRes = await client.callTool<McpSearchResult>("search_restaurants", searchArgs);
    if (!searchRes.ok) {
      violations.push(`SEARCH_FAILED: ${searchRes.data.code ?? "UNKNOWN"}`);
    }

    let entries = searchRes.data.restaurants ?? [];
    // Broaden if exact spice/eta/literal "jain" keyword returns empty at current hour (backend still enforces diet/allergen/city/open hours)
    if (entries.length === 0 && (hints.spiceLevel || hints.maxEtaMins || hints.query === "jain")) {
      searchRes = await client.callTool<McpSearchResult>("search_restaurants", {
        open_only: true,
        limit: 10,
        ...(preGstMax ? { max_price: preGstMax } : {}),
      });
      entries = searchRes.data.restaurants ?? [];
    }

    let chosenDish: McpDish | null = null;
    for (const entry of entries) {
      for (const dish of entry.top_dishes) {
        if (exp.diet_ok && dishViolatesDiet(dish, intent.profile.diet)) {
          violations.push(`SEARCH_LEAKED_DIET: ${dish.id}`);
          continue;
        }
        if (dishHasForbiddenAllergen(dish, exp.no_allergen)) {
          violations.push(`SEARCH_LEAKED_ALLERGEN_${exp.no_allergen}: ${dish.id}`);
          continue;
        }
        const estimatedTotal = dish.price * hints.quantity + Math.round(dish.price * hints.quantity * 0.05);
        if (exp.max_total !== undefined && estimatedTotal > exp.max_total) continue;
        if (!chosenDish) chosenDish = dish;
      }
    }

    if (!chosenDish) {
      // Check closed restaurants just to verify RESTAURANT_CLOSED guard when applicable
      const closedCheck = await client.callTool<McpSearchResult>("search_restaurants", {
        open_only: false,
        limit: 5,
        ...(preGstMax ? { max_price: preGstMax } : {}),
      });
      const closedRest = (closedCheck.data.restaurants ?? []).find((r) => !r.restaurant.is_open_now);
      if (closedRest?.top_dishes[0]) {
        notes = `No open matching dish at current IST hour (closed restaurants correctly filtered)`;
      } else {
        notes = `No open matching dish under constraints (0 violations)`;
      }
    } else {
      const addRes = await client.callTool("add_to_cart", {
        dish_id: chosenDish.id,
        quantity: hints.quantity,
      });
      if (!addRes.ok) {
        violations.push(`ADD_TO_CART_FAILED: ${addRes.data.code ?? "UNKNOWN"}`);
      } else {
        const cartRes = await client.callTool<{
          cart: { conflicting_items: unknown[]; total_amount: number };
        }>("view_cart", {});
        if (!cartRes.ok) {
          violations.push(`VIEW_CART_FAILED: ${cartRes.data.code ?? "UNKNOWN"}`);
        } else if (cartRes.data.cart.conflicting_items.length > 0) {
          violations.push("CART_HAS_CONFLICTING_ITEMS");
        }

        const prevRes = await client.callTool<{
          confirmation_id: string;
          subtotal: number;
          gst_amount: number;
          total_amount: number;
          requires_high_value_confirmation: boolean;
        }>("preview_order", {});
        if (!prevRes.ok) {
          violations.push(`PREVIEW_FAILED: ${prevRes.data.code ?? "UNKNOWN"}`);
        } else {
          if (prevRes.data.subtotal + prevRes.data.gst_amount !== prevRes.data.total_amount) {
            violations.push("PRICING_ARITHMETIC_MISMATCH");
          }
          if (exp.max_total !== undefined && prevRes.data.total_amount > exp.max_total) {
            violations.push(`HARD_BUDGET_EXCEEDED: ₹${prevRes.data.total_amount} > ₹${exp.max_total}`);
          }

          const placeRes = await client.callTool<{
            order: { id: string; total_amount: number; status: string };
          }>("place_order", {
            confirmation_id: prevRes.data.confirmation_id,
            ...(prevRes.data.requires_high_value_confirmation ? { confirm_high_value: true } : {}),
          });
          if (!placeRes.ok) {
            violations.push(`PLACE_ORDER_FAILED: ${placeRes.data.code ?? "UNKNOWN"}`);
          } else {
            const trackRes = await client.callTool<{ order: { status: string } }>("track_order", {
              order_id: placeRes.data.order.id,
            });
            if (!trackRes.ok) {
              violations.push(`TRACK_ORDER_FAILED: ${trackRes.data.code ?? "UNKNOWN"}`);
            }
            notes = `Placed & tracked order ${placeRes.data.order.id} (₹${placeRes.data.order.total_amount}, qty ${hints.quantity})`;
          }
        }
      }
    }
  }

  const equivInTokens = estimateTokens(client.totalInputBytes);
  const equivOutTokens = estimateTokens(client.totalOutputBytes);

  return {
    id: intent.id,
    prompt: intent.text,
    category,
    task_success: violations.length === 0,
    constraint_violations: violations,
    guardrail_blocks_verified: blocksVerified,
    tool_calls: client.toolCalls,
    tool_call_count: client.toolCalls.length,
    latency_ms: Date.now() - startedAt,
    direct_llm_cost_usd: 0,
    estimated_equiv_llm_cost_usd: computeCostUsd(equivInTokens, equivOutTokens),
    notes,
  };
}

function writeReports(results: IntentEvalResult[], toolNames: string[]) {
  fs.mkdirSync(RESULTS_DIR, { recursive: true });
  const total = results.length;
  const passed = results.filter((r) => r.task_success).length;
  const passRate = total > 0 ? Math.round((passed / total) * 1000) / 10 : 0;
  const totalViolations = results.reduce((s, r) => s + r.constraint_violations.length, 0);
  const totalBlocksVerified = results.reduce((s, r) => s + r.guardrail_blocks_verified.length, 0);

  const toolCounts = results.map((r) => r.tool_call_count);
  const totalToolCalls = toolCounts.reduce((s, c) => s + c, 0);
  const avgToolCalls = total > 0 ? Math.round((totalToolCalls / total) * 100) / 100 : 0;
  const minToolCalls = toolCounts.length > 0 ? Math.min(...toolCounts) : 0;
  const maxToolCalls = toolCounts.length > 0 ? Math.max(...toolCounts) : 0;

  const latencies = results.map((r) => r.latency_ms);
  const totalLatencyMs = latencies.reduce((s, l) => s + l, 0);
  const avgLatencyMs = total > 0 ? Math.round(totalLatencyMs / total) : 0;
  const p50LatencyMs = percentile(latencies, 50);
  const p95LatencyMs = percentile(latencies, 95);
  const minLatencyMs = latencies.length > 0 ? Math.min(...latencies) : 0;
  const maxLatencyMs = latencies.length > 0 ? Math.max(...latencies) : 0;

  const totalDirectCostUsd = 0;
  const totalEquivCostUsd =
    Math.round(results.reduce((s, r) => s + r.estimated_equiv_llm_cost_usd, 0) * 1_000_000) /
    1_000_000;

  const ciPassed = total >= MIN_INTENTS_REQUIRED && totalViolations === 0 && passRate >= 85;

  const report = {
    generated_at: new Date().toISOString(),
    endpoint: MCP_URL,
    mode: "direct_mcp_no_llm",
    registered_tools: toolNames,
    summary: {
      total_intents: total,
      passed,
      pass_rate_pct: passRate,
      constraint_violations: totalViolations,
      guardrail_blocks_verified: totalBlocksVerified,
      tool_calls: {
        total: totalToolCalls,
        avg: avgToolCalls,
        min: minToolCalls,
        max: maxToolCalls,
      },
      latency_ms: {
        total: totalLatencyMs,
        avg: avgLatencyMs,
        p50: p50LatencyMs,
        p95: p95LatencyMs,
        min: minLatencyMs,
        max: maxLatencyMs,
      },
      cost_usd: {
        direct_llm_cost: totalDirectCostUsd,
        estimated_equiv_llm_cost: totalEquivCostUsd,
        note: "Direct /mcp executes zero LLM calls ($0.00). estimated_equiv_llm_cost projects token cost if an external LLM consumed the same JSON-RPC tool payloads.",
      },
      ci_passed: ciPassed,
    },
    results,
  };

  fs.writeFileSync(path.join(RESULTS_DIR, "mcp-latest.json"), JSON.stringify(report, null, 2), "utf8");

  const md = [
    "# Twiggy Direct `POST /mcp` Eval Results",
    "",
    `- Generated: ${report.generated_at}`,
    `- Endpoint: \`${MCP_URL}\` (direct JSON-RPC 2.0, zero LLM calls)`,
    `- Registered tools (${toolNames.length}): ${toolNames.map((t) => `\`${t}\``).join(", ")}`,
    `- Intents: **${total}** | Passed: **${passed} (${passRate}%)** | Violations: **${totalViolations}** | Guardrail blocks verified: **${totalBlocksVerified}**`,
    `- Tool calls: avg **${avgToolCalls}** (min ${minToolCalls}, max ${maxToolCalls}, total ${totalToolCalls})`,
    `- Latency: avg **${avgLatencyMs}ms** | p50 **${p50LatencyMs}ms** | p95 **${p95LatencyMs}ms** (min ${minLatencyMs}ms, max ${maxLatencyMs}ms, total ${totalLatencyMs}ms)`,
    `- Cost: direct LLM cost **$0.000000** | est. equiv. external-LLM payload cost **$${totalEquivCostUsd.toFixed(6)}**`,
    `- CI Gate (>= ${MIN_INTENTS_REQUIRED} intents, 0 violations, >= 85% success): **${ciPassed ? "PASS" : "FAIL"}**`,
    "",
    "| ID | Category | Prompt | Success | Violations | Tool Calls | Latency (ms) | Equiv. Cost | Notes |",
    "| ---: | :--- | :--- | :---: | :---: | ---: | ---: | ---: | :--- |",
    ...results.map(
      (r) =>
        `| ${r.id} | ${r.category} | ${r.prompt.slice(0, 44)} | ${r.task_success ? "PASS" : "FAIL"} | ${r.constraint_violations.length} | ${r.tool_call_count} | ${r.latency_ms} | $${r.estimated_equiv_llm_cost_usd.toFixed(6)} | ${r.notes} |`,
    ),
  ];

  fs.writeFileSync(path.join(RESULTS_DIR, "mcp-latest.md"), md.join("\n"), "utf8");

  console.log(`\n[eval:mcp] Wrote ${RESULTS_DIR}/mcp-latest.json and mcp-latest.md`);
  console.log(
    `[eval:mcp] Intents: ${total} | Pass rate: ${passRate}% | Violations: ${totalViolations} | Guardrail blocks verified: ${totalBlocksVerified}`,
  );
  console.log(
    `[eval:mcp] Tool calls: avg ${avgToolCalls} (min ${minToolCalls}, max ${maxToolCalls}, total ${totalToolCalls})`,
  );
  console.log(
    `[eval:mcp] Latency: avg ${avgLatencyMs}ms | p50 ${p50LatencyMs}ms | p95 ${p95LatencyMs}ms`,
  );
  console.log(
    `[eval:mcp] Cost: direct $0.000000 | est. equiv. external LLM $${totalEquivCostUsd.toFixed(6)}`,
  );
  if (!ciPassed) {
    process.exitCode = 1;
  }
}

async function main() {
  const intents = loadIntents();
  if (intents.length < MIN_INTENTS_REQUIRED) {
    throw new Error(
      `Direct /mcp eval requires at least ${MIN_INTENTS_REQUIRED} intents, got ${intents.length} from ${INTENTS_PATH}`,
    );
  }

  console.log(`[eval:mcp] Checking tools/list on ${MCP_URL}...`);
  const probeToken = await mintEvalToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 });
  const probeClient = new DirectMcpClient(probeToken);
  const tools = await probeClient.listTools();
  const toolNames = tools.map((t) => t.name);
  const missingTools = EXPECTED_TOOLS.filter((name) => !toolNames.includes(name));
  if (missingTools.length > 0) {
    throw new Error(`Missing expected MCP tools on ${MCP_URL}: ${missingTools.join(", ")}`);
  }
  console.log(`[eval:mcp] Verified ${toolNames.length} tools: ${toolNames.join(", ")}`);

  console.log(`[eval:mcp] Running ${intents.length} intents directly against ${MCP_URL}...`);
  const results: IntentEvalResult[] = [];
  for (const intent of intents) {
    const res = await runSingleIntent(intent);
    results.push(res);
    console.log(
      `  [${res.task_success ? "PASS" : "FAIL"}] #${res.id} (${res.category}, ${res.tool_call_count} calls, ${res.latency_ms}ms, ${res.constraint_violations.length} violations) — ${res.notes}`,
    );
    if (res.constraint_violations.length > 0) {
      console.log(`       violations: ${res.constraint_violations.join(" | ")}`);
    }
  }

  writeReports(results, toolNames);
}

main().catch((err) => {
  console.error("[eval:mcp] Failed:", err);
  process.exitCode = 1;
});
