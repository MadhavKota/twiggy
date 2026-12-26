import crypto from "node:crypto";
import http from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { GetProfileOutputSchema } from "@twiggy/shared";
import express from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UserRow } from "../src/db/schema.js";

const insertedUsers: UserRow[] = [];
let mockEnv = {
  DATABASE_URL: "postgresql://localhost:5432/test",
  JWT_SECRET: "test-jwt-secret-that-is-at-least-32-chars",
  PORT: 4000,
  NODE_ENV: "test" as const,
  CORS_ORIGIN: "http://localhost:3000",
  ALLOWED_HOSTS: "",
  EVAL_TOKEN_SECRET: undefined as string | undefined,
  EVAL_USER_TTL_HOURS: 48,
  DEV_FIXED_IST_HOUR: undefined as string | undefined,
};

vi.mock("../src/env.js", () => ({
  getEnv: () => mockEnv,
  getAllowedCorsOrigins: () => ["http://localhost:3000"],
  getAllowedHosts: () => [],
}));

vi.mock("../src/db/client.js", () => ({
  getDb: () => ({
    insert: () => ({
      values: (values: Omit<UserRow, "id" | "created_at">) => ({
        returning: async () => {
          const row: UserRow = {
            id: crypto.randomUUID(),
            created_at: new Date(),
            ...values,
          };
          insertedUsers.push(row);
          return [{ id: row.id }];
        },
      }),
    }),
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => {
            const latest = insertedUsers[insertedUsers.length - 1];
            return latest ? [latest] : [];
          },
        }),
      }),
    }),
  }),
}));

import { resolveUserFromBearerHeader } from "../src/middleware/auth.js";
import { evalTokenRouter } from "../src/routes/evalToken.js";
import { buildMcpServerForUser } from "../src/routes/mcp.js";

function createTestServer() {
  const app = express();
  app.use(express.json());
  app.use(evalTokenRouter);
  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      res.status(500).json({
        ok: false,
        code: "INTERNAL_ERROR",
        message: err instanceof Error ? err.message : "Internal error",
      });
    },
  );
  return http.createServer(app);
}

describe("POST /api/eval/token", () => {
  let server: http.Server;
  let baseUrl: string;

  beforeEach(async () => {
    insertedUsers.length = 0;
    mockEnv = {
      ...mockEnv,
      EVAL_TOKEN_SECRET: undefined,
    };
    server = createTestServer();
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("Failed to bind server");
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("creates a fresh eval user, normalizes city/allergens, sets no-store, and mints a usable MCP bearer token", async () => {
    const res = await fetch(`${baseUrl}/api/eval/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        diet: "jain",
        allergens: ["peanuts", "milk", "nuts"],
        city: "  Bangalore  ",
        budget: 750,
        is_eval_user: false, // must be stripped by Zod
      }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");

    const body = (await res.json()) as { token?: string };
    expect(typeof body.token).toBe("string");
    expect(body.token!.split(".")).toHaveLength(3);

    expect(insertedUsers).toHaveLength(1);
    const created = insertedUsers[0]!;
    expect(created.is_eval_user).toBe(true);
    expect(created.email).toMatch(/^eval_[0-9a-f-]{36}@twiggy\.local$/);
    expect(created.city).toBe("Bengaluru");
    expect(created.diet).toBe("jain");
    expect(created.allergens.sort()).toEqual(["dairy", "peanut", "tree_nut"]);
    expect(created.default_budget).toBe(750);

    // Verify Bearer resolution & MCP get_profile round-trip
    const resolved = await resolveUserFromBearerHeader(`Bearer ${body.token}`);
    expect(resolved?.id).toBe(created.id);

    const mcpServer = buildMcpServerForUser(resolved!);
    const client = new Client({ name: "eval-token-test", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([mcpServer.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const result = await client.callTool({ name: "get_profile", arguments: {} });
      expect(result.isError).toBeFalsy();
      const parsed = GetProfileOutputSchema.parse(result.structuredContent);
      expect(parsed.profile.city).toBe("Bengaluru");
      expect(parsed.profile.diet).toBe("jain");
      expect(parsed.profile.allergens.sort()).toEqual(["dairy", "peanut", "tree_nut"]);
      expect(parsed.profile.default_budget).toBe(750);
    } finally {
      await client.close();
      await mcpServer.close();
    }
  });

  it("creates distinct users on repeated calls and defaults allergens=[] / budget=500", async () => {
    const reqInit: RequestInit = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ diet: "veg", city: "Mumbai" }),
    };

    const [r1, r2] = await Promise.all([
      fetch(`${baseUrl}/api/eval/token`, reqInit),
      fetch(`${baseUrl}/api/eval/token`, reqInit),
    ]);

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(insertedUsers).toHaveLength(2);
    expect(insertedUsers[0]!.id).not.toBe(insertedUsers[1]!.id);
    expect(insertedUsers[0]!.email).not.toBe(insertedUsers[1]!.email);
    expect(insertedUsers[0]!.allergens).toEqual([]);
    expect(insertedUsers[0]!.default_budget).toBe(500);
  });

  it("accepts edge budgets 0 and 100000", async () => {
    for (const budget of [0, 100_000]) {
      const res = await fetch(`${baseUrl}/api/eval/token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ diet: "nonveg", allergens: [], city: "Delhi", budget }),
      });
      expect(res.status).toBe(200);
    }
    expect(insertedUsers.map((u) => u.default_budget)).toEqual([0, 100_000]);
  });

  it("rejects invalid payloads, unknown cities, unknown allergens, and negated allergens with 400", async () => {
    const badPayloads = [
      {},
      { diet: "vegan", allergens: [], city: "Bengaluru", budget: 500 },
      { diet: "veg", allergens: [], city: "Atlantis", budget: 500 },
      { diet: "veg", allergens: ["celery"], city: "Bengaluru", budget: 500 },
      { diet: "veg", allergens: ["peanut-free"], city: "Bengaluru", budget: 500 },
      { diet: "veg", allergens: ["no dairy"], city: "Bengaluru", budget: 500 },
      { diet: "veg", allergens: [], city: "Bengaluru", budget: -10 },
      { diet: "veg", allergens: [], city: "Bengaluru", budget: 499.5 },
    ];

    for (const payload of badPayloads) {
      const res = await fetch(`${baseUrl}/api/eval/token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      expect(res.status, `Expected 400 for ${JSON.stringify(payload)}`).toBe(400);
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
    expect(insertedUsers).toHaveLength(0);
  });

  it("enforces trimmed X-Eval-Key safely without crashing on multi-byte UTF-8 input", async () => {
    mockEnv.EVAL_TOKEN_SECRET = "  abcd  ";

    const missing = await fetch(`${baseUrl}/api/eval/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ diet: "veg", allergens: [], city: "Pune", budget: 500 }),
    });
    expect(missing.status).toBe(401);

    // Same JS string length (4) as "abcd", different UTF-8 byte length (8)
    const multibyte = await fetch(`${baseUrl}/api/eval/token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Eval-Key": "éééé",
      },
      body: JSON.stringify({ diet: "veg", allergens: [], city: "Pune", budget: 500 }),
    });
    expect(multibyte.status).toBe(401);

    const valid = await fetch(`${baseUrl}/api/eval/token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Eval-Key": "abcd",
      },
      body: JSON.stringify({ diet: "veg", allergens: [], city: "Pune", budget: 500 }),
    });
    expect(valid.status).toBe(200);
    expect(insertedUsers).toHaveLength(1);
  });
});
