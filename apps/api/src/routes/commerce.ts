import { and, eq } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import {
  CancelOrderBodySchema,
  ChatRoleSchema,
  GroupAddItemRequestSchema,
} from "@twiggy/shared";
import { getDb } from "../db/client.js";
import { orders } from "../db/schema.js";
import { requireAuth, type AuthenticatedRequest } from "../middleware/auth.js";
import { groupGuestRateLimiter, orderStreamRateLimiter } from "../middleware/rateLimit.js";
import {
  addGroupOrderItem,
  appendChatMessage,
  cancelOrderForUser,
  clearCartForUser,
  clearChatHistoryForUser,
  createOrRotateShareToken,
  getCartDTOForUser,
  getChatHistoryForUser,
  getGroupOrderView,
  getOrderByIdForUser,
  getOrderPreferencesForUser,
  listOrdersForUser,
  removeCartItemForUser,
  revokeShareToken,
} from "../services/commerce.js";
import { GuardrailError } from "../services/guardrails.js";
import { syncOrderStatus } from "../services/simulator.js";
import { getCityWeather, getIstTimeContext } from "../services/weather.js";

const AppendChatMessageSchema = z.object({
  conversation_id: z.string().uuid(),
  role: ChatRoleSchema,
  content: z.string().max(16_000),
  tool_traces: z.array(z.any()).nullable().optional(),
});

const UuidParamSchema = z.string().uuid();

export const commerceRouter: Router = Router();

// --- Cart Routes ---

commerceRouter.get("/api/cart", requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const cart = await getCartDTOForUser(req.user!);
    res.status(200).json({ ok: true, cart });
  } catch (err) {
    next(err);
  }
});

commerceRouter.delete(
  "/api/cart/items/:id",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const itemId = String(req.params.id ?? "");
      if (!UuidParamSchema.safeParse(itemId).success) {
        res.status(400).json({
          ok: false,
          code: "VALIDATION_ERROR",
          message: "Invalid cart item ID.",
        });
        return;
      }
      const cart = await removeCartItemForUser(req.user!, itemId);
      res.status(200).json({ ok: true, cart });
    } catch (err) {
      next(err);
    }
  },
);

commerceRouter.delete("/api/cart", requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const cart = await clearCartForUser(req.user!);
    res.status(200).json({ ok: true, cart });
  } catch (err) {
    next(err);
  }
});

commerceRouter.post("/api/cart/share", requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const result = await createOrRotateShareToken(req.user!);
    res.status(200).json({ ok: true, ...result });
  } catch (err) {
    next(err);
  }
});

commerceRouter.delete(
  "/api/cart/share",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      await revokeShareToken(req.user!);
      res.status(200).json({ ok: true });
    } catch (err) {
      next(err);
    }
  },
);

// --- Group Order Guest Routes (unauthenticated, rate-limited, host-guardrailed) ---

commerceRouter.get("/api/group/:token", groupGuestRateLimiter, async (req, res, next) => {
  try {
    const token = String(req.params.token ?? "");
    if (!UuidParamSchema.safeParse(token).success) {
      res.status(404).json({
        ok: false,
        code: "VALIDATION_ERROR",
        message: "Group order link is invalid.",
      });
      return;
    }
    const group = await getGroupOrderView(token);
    res.status(200).json({ ok: true, group });
  } catch (err) {
    next(err);
  }
});

commerceRouter.post(
  "/api/group/:token/items",
  groupGuestRateLimiter,
  async (req, res, next) => {
    try {
      const token = String(req.params.token ?? "");
      if (!UuidParamSchema.safeParse(token).success) {
        res.status(404).json({
          ok: false,
          code: "VALIDATION_ERROR",
          message: "Group order link is invalid.",
        });
        return;
      }
      const parsed = GroupAddItemRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          ok: false,
          code: "VALIDATION_ERROR",
          message: "Invalid group item payload.",
          issues: parsed.error.issues,
        });
        return;
      }
      const group = await addGroupOrderItem(token, parsed.data);
      res.status(200).json({ ok: true, group });
    } catch (err) {
      next(err);
    }
  },
);

// --- Order Routes ---

commerceRouter.get("/api/orders", requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const list = await listOrdersForUser(req.user!);
    res.status(200).json({ ok: true, orders: list });
  } catch (err) {
    next(err);
  }
});

commerceRouter.get("/api/orders/:id", requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const orderId = String(req.params.id ?? "");
    const order = await getOrderByIdForUser(req.user!, orderId);
    res.status(200).json({ ok: true, order });
  } catch (err) {
    next(err);
  }
});

const activeOrderStreamClosers = new Set<() => void>();

export function closeAllOrderStreams(): void {
  for (const close of Array.from(activeOrderStreamClosers)) {
    close();
  }
}

export function getActiveOrderStreamCount(): number {
  return activeOrderStreamClosers.size;
}

/**
 * Stateless Fetch-Based SSE Order Tracker:
 * - Authenticated via Authorization: Bearer <token> (no JWT in query params)
 * - Syncs initial status BEFORE flushing SSE headers so DB errors return clean JSON
 * - Emits `id:` + `retry:` and honors `Last-Event-ID` on reconnect
 * - Tracks active streams for graceful SIGTERM/SIGINT shutdown
 * - Cleans up interval reliably on disconnect or terminal status (DELIVERED/CANCELLED)
 */
commerceRouter.get(
  "/api/orders/:id/stream",
  orderStreamRateLimiter,
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const orderId = String(req.params.id ?? "");
      const userId = req.user!.id;
      const db = getDb();

      const [initialRow] = await db
        .select()
        .from(orders)
        .where(and(eq(orders.id, orderId), eq(orders.user_id, userId)))
        .limit(1);

      if (!initialRow) {
        throw new GuardrailError("ORDER_NOT_FOUND", `Order "${orderId}" was not found.`);
      }

      // Sync BEFORE flushing SSE headers so errors propagate to Express JSON error handler
      const initialSynced = await syncOrderStatus(initialRow, db);
      const lastEventIdHeader = req.get("last-event-id")?.trim() ?? "";

      res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.setHeader("X-Accel-Buffering", "no");
      res.flushHeaders?.();

      let closed = false;
      let inFlight = false;
      let timer: NodeJS.Timeout | undefined;

      const canWrite = () => !closed && !res.writableEnded && !res.destroyed;

      const cleanup = () => {
        if (!closed) {
          closed = true;
          if (timer) {
            clearInterval(timer);
            timer = undefined;
          }
          activeOrderStreamClosers.delete(endStream);
        }
      };

      const endStream = () => {
        cleanup();
        if (!res.writableEnded && !res.destroyed) {
          res.end();
        }
      };

      const sendEvent = (eventName: string, payload: unknown, eventId?: string) => {
        if (!canWrite()) return;
        if (eventId) {
          res.write(`id: ${eventId}\n`);
        }
        res.write(`event: ${eventName}\n`);
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      };

      // Attach disconnect handlers immediately after headers are flushed (no await in between)
      // Use res "close" and req "aborted" — never req "close", which fires immediately on GET in Node 18+
      res.on("close", cleanup);
      req.on("aborted", cleanup);
      activeOrderStreamClosers.add(endStream);

      if (!canWrite()) {
        cleanup();
        return;
      }

      res.write("retry: 3000\n\n");

      let lastSentStatus = initialSynced.dto.status;
      const initialEventId = `${orderId}:${lastSentStatus}`;
      if (lastEventIdHeader !== initialEventId) {
        sendEvent("order", initialSynced.dto, initialEventId);
      }

      if (lastSentStatus === "DELIVERED" || lastSentStatus === "CANCELLED") {
        sendEvent("done", { status: lastSentStatus }, `${initialEventId}:done`);
        endStream();
        return;
      }

      timer = setInterval(async () => {
        if (!canWrite()) {
          cleanup();
          return;
        }
        if (inFlight) return;
        inFlight = true;
        try {
          const [row] = await db
            .select()
            .from(orders)
            .where(and(eq(orders.id, orderId), eq(orders.user_id, userId)))
            .limit(1);

          if (!canWrite()) {
            cleanup();
            return;
          }

          if (!row) {
            sendEvent("error", {
              ok: false,
              code: "ORDER_NOT_FOUND",
              message: `Order "${orderId}" was not found.`,
            });
            endStream();
            return;
          }

          const synced = await syncOrderStatus(row, db);
          if (!canWrite()) {
            cleanup();
            return;
          }

          if (synced.dto.status !== lastSentStatus || synced.transitioned) {
            lastSentStatus = synced.dto.status;
            const eventId = `${orderId}:${lastSentStatus}`;
            sendEvent("order", synced.dto, eventId);
          } else {
            // Lightweight heartbeat so proxies keep the SSE connection alive
            res.write(`: heartbeat ${Date.now()}\n\n`);
          }

          if (lastSentStatus === "DELIVERED" || lastSentStatus === "CANCELLED") {
            sendEvent("done", { status: lastSentStatus }, `${orderId}:${lastSentStatus}:done`);
            endStream();
          }
        } catch (err) {
          console.error("[sse] order stream error:", err);
          sendEvent("error", {
            ok: false,
            code: "INTERNAL_ERROR",
            message: "Order stream encountered an error.",
          });
          endStream();
        } finally {
          inFlight = false;
        }
      }, 1000);
    } catch (err) {
      next(err);
    }
  },
);

commerceRouter.post(
  "/api/orders/:id/cancel",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const orderId = String(req.params.id ?? "");
      const parsed = CancelOrderBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          ok: false,
          code: "VALIDATION_ERROR",
          message: "Invalid cancel order payload.",
        });
        return;
      }
      const order = await cancelOrderForUser(req.user!, orderId, parsed.data.reason);
      res.status(200).json({ ok: true, order });
    } catch (err) {
      next(err);
    }
  },
);

// --- Chat History Routes ---

commerceRouter.get(
  "/api/chat/history",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const rawConvId =
        typeof req.query.conversation_id === "string"
          ? req.query.conversation_id.trim()
          : undefined;
      if (rawConvId && !UuidParamSchema.safeParse(rawConvId).success) {
        res.status(400).json({
          ok: false,
          code: "VALIDATION_ERROR",
          message: "Invalid conversation_id query param.",
        });
        return;
      }
      const history = await getChatHistoryForUser(req.user!.id, rawConvId);
      res.status(200).json({ ok: true, ...history });
    } catch (err) {
      next(err);
    }
  },
);

commerceRouter.post(
  "/api/chat/history",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = AppendChatMessageSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          ok: false,
          code: "VALIDATION_ERROR",
          message: "Invalid chat message payload.",
          issues: parsed.error.issues,
        });
        return;
      }
      const msg = await appendChatMessage({
        userId: req.user!.id,
        conversationId: parsed.data.conversation_id,
        role: parsed.data.role,
        content: parsed.data.content,
        toolTraces: parsed.data.tool_traces ?? null,
      });
      res.status(201).json({ ok: true, message: msg });
    } catch (err) {
      next(err);
    }
  },
);

commerceRouter.delete(
  "/api/chat/history",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const rawConvId =
        typeof req.query.conversation_id === "string"
          ? req.query.conversation_id.trim()
          : undefined;
      if (rawConvId && !UuidParamSchema.safeParse(rawConvId).success) {
        res.status(400).json({
          ok: false,
          code: "VALIDATION_ERROR",
          message: "Invalid conversation_id query param.",
        });
        return;
      }
      await clearChatHistoryForUser(req.user!.id, rawConvId);
      res.status(200).json({ ok: true });
    } catch (err) {
      next(err);
    }
  },
);

// --- Genie Context Route (Past-Order Memory + Open-Meteo Weather + IST Time) ---

commerceRouter.get("/api/context", requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const [weather, preferences] = await Promise.all([
      getCityWeather(req.user!.city),
      getOrderPreferencesForUser(req.user!, { include_other_cities: false, limit: 5 }),
    ]);
    res.status(200).json({
      ok: true,
      weather,
      ist_time: getIstTimeContext(),
      preferences,
    });
  } catch (err) {
    next(err);
  }
});
