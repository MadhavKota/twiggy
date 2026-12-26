import http from "node:http";
import express from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OrderRow, UserRow } from "../src/db/schema.js";
import { GuardrailError } from "../src/services/guardrails.js";

const mockUser: UserRow = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "stream-tester@twiggy.local",
  password_hash: "unused",
  name: "Stream Tester",
  city: "Bengaluru",
  address_text: "12 Indiranagar, Bengaluru",
  lat: 12.9716,
  lng: 77.5946,
  diet: "veg",
  allergens: [],
  default_budget: 500,
  is_eval_user: true,
  created_at: new Date("2026-01-01T00:00:00.000Z"),
};

function makeOrderRow(overrides: Partial<OrderRow> = {}): OrderRow {
  const placedAt = overrides.placed_at ?? new Date();
  return {
    id: "ord_stream_1",
    user_id: mockUser.id,
    restaurant_id: "R001",
    restaurant_name: "Spice Garden",
    delivery_address: mockUser.address_text,
    confirmation_id: "conf_stream_1",
    items_snapshot: [
      {
        dish_id: "D001",
        name: "Paneer Tikka",
        unit_price: 250,
        quantity: 1,
        added_by_name: "Host",
        line_total: 250,
      },
    ],
    subtotal: 250,
    gst_amount: 13,
    total_amount: 263,
    eta_mins: 30,
    status: "PLACED",
    delivery_instructions: null,
    cancellation_reason: null,
    cancelled_at: null,
    placed_at: placedAt,
    accepted_at: null,
    preparing_at: null,
    out_for_delivery_at: null,
    delivered_at: null,
    updated_at: placedAt,
    ...overrides,
  };
}

let currentDbRow: OrderRow | null = null;
let syncThrows = false;
let currentSyncStatus: OrderRow["status"] | null = null;

vi.mock("../src/middleware/auth.js", async () => {
  const actual = await vi.importActual<typeof import("../src/middleware/auth.js")>(
    "../src/middleware/auth.js",
  );
  return {
    ...actual,
    requireAuth: (req: express.Request & { user?: UserRow }, _res: express.Response, next: express.NextFunction) => {
      req.user = mockUser;
      next();
    },
  };
});

vi.mock("../src/db/client.js", () => ({
  getDb: () => ({
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => (currentDbRow ? [currentDbRow] : []),
        }),
      }),
    }),
  }),
}));

vi.mock("../src/services/simulator.js", async () => {
  const actual = await vi.importActual<typeof import("../src/services/simulator.js")>(
    "../src/services/simulator.js",
  );
  return {
    ...actual,
    syncOrderStatus: async (row: OrderRow) => {
      if (syncThrows) {
        throw new Error("Simulated DB outage during sync");
      }
      const nextStatus = currentSyncStatus ?? row.status;
      const effectiveRow: OrderRow = { ...row, status: nextStatus };
      const dto = actual.toOrderDTO(effectiveRow, new Date());
      return {
        row: effectiveRow,
        dto,
        transitioned: nextStatus !== row.status,
        previousStatus: row.status,
      };
    },
  };
});

import {
  closeAllOrderStreams,
  commerceRouter,
  getActiveOrderStreamCount,
} from "../src/routes/commerce.js";

function createTestServer() {
  const app = express();
  app.use(express.json());
  app.use(commerceRouter);
  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      if (err instanceof GuardrailError) {
        res.status(err.httpStatus).json(err.toPayload());
        return;
      }
      res.status(500).json({ ok: false, code: "INTERNAL_ERROR", message: "Internal error" });
    },
  );
  return http.createServer(app);
}

describe("GET /api/orders/:id/stream (SSE)", () => {
  let server: http.Server;
  let baseUrl: string;

  beforeEach(async () => {
    currentDbRow = makeOrderRow();
    syncThrows = false;
    currentSyncStatus = null;
    server = createTestServer();
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("Failed to bind server");
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    closeAllOrderStreams();
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("returns clean JSON 404 before flushing SSE headers when order is missing", async () => {
    currentDbRow = null;
    const res = await fetch(`${baseUrl}/api/orders/missing/stream`);
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toContain("application/json");
    const body = (await res.json()) as { code?: string };
    expect(body.code).toBe("ORDER_NOT_FOUND");
  });

  it("returns clean JSON 500 before flushing SSE headers when initial syncOrderStatus throws", async () => {
    syncThrows = true;
    const res = await fetch(`${baseUrl}/api/orders/ord_stream_1/stream`);
    expect(res.status).toBe(500);
    expect(res.headers.get("content-type")).toContain("application/json");
    const body = (await res.json()) as { code?: string };
    expect(body.code).toBe("INTERNAL_ERROR");
  });

  it("sets SSE headers, emits retry/id/order/done, and closes cleanly on terminal status", async () => {
    currentDbRow = makeOrderRow({
      status: "DELIVERED",
      placed_at: new Date(Date.now() - 120_000),
    });
    const res = await fetch(`${baseUrl}/api/orders/ord_stream_1/stream`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    expect(res.headers.get("x-accel-buffering")).toBe("no");
    expect(res.headers.get("cache-control")).toContain("no-cache");

    const text = await res.text();
    expect(text).toContain("retry: 3000");
    expect(text).toContain("id: ord_stream_1:DELIVERED");
    expect(text).toContain("event: order");
    expect(text).toContain("event: done");
    expect(getActiveOrderStreamCount()).toBe(0);
  });

  it("skips duplicate initial order event when Last-Event-ID matches current status", async () => {
    currentDbRow = makeOrderRow({
      status: "DELIVERED",
      placed_at: new Date(Date.now() - 120_000),
    });
    const res = await fetch(`${baseUrl}/api/orders/ord_stream_1/stream`, {
      headers: { "Last-Event-ID": "ord_stream_1:DELIVERED" },
    });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain("event: order");
    expect(text).toContain("event: done");
  });

  it("streams live transitions, closes on terminal status, and cleans up active stream count", async () => {
    currentDbRow = makeOrderRow({ status: "PLACED" });
    currentSyncStatus = "PLACED";

    const res = await fetch(`${baseUrl}/api/orders/ord_stream_1/stream`);
    expect(res.status).toBe(200);
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let collected = "";

    const first = await reader.read();
    collected += decoder.decode(first.value, { stream: true });
    expect(collected).toContain("id: ord_stream_1:PLACED");
    expect(getActiveOrderStreamCount()).toBe(1);

    // Advance order to CANCELLED so the next 1s interval pushes update + done and ends stream
    currentDbRow = makeOrderRow({ status: "CANCELLED" });
    currentSyncStatus = "CANCELLED";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      collected += decoder.decode(value, { stream: true });
    }

    expect(collected).toContain("id: ord_stream_1:CANCELLED");
    expect(collected).toContain("event: done");
    expect(getActiveOrderStreamCount()).toBe(0);
  });

  it("emits event: error and closes cleanly if order disappears mid-stream", async () => {
    currentDbRow = makeOrderRow({ status: "PLACED" });
    const res = await fetch(`${baseUrl}/api/orders/ord_stream_1/stream`);
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let collected = "";

    const first = await reader.read();
    collected += decoder.decode(first.value, { stream: true });
    expect(collected).toContain("event: order");

    currentDbRow = null;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      collected += decoder.decode(value, { stream: true });
    }

    expect(collected).toContain("event: error");
    expect(collected).toContain("ORDER_NOT_FOUND");
    expect(getActiveOrderStreamCount()).toBe(0);
  });

  it("closes active SSE streams immediately via closeAllOrderStreams()", async () => {
    currentDbRow = makeOrderRow({ status: "PLACED" });
    const res = await fetch(`${baseUrl}/api/orders/ord_stream_1/stream`);
    const reader = res.body!.getReader();
    await reader.read();
    expect(getActiveOrderStreamCount()).toBe(1);

    closeAllOrderStreams();

    const end = await reader.read();
    expect(end.done).toBe(true);
    expect(getActiveOrderStreamCount()).toBe(0);
  });
});
