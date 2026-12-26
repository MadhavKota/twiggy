import http from "node:http";
import express from "express";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

vi.mock("../src/env.js", () => ({
  getEnv: () => ({ JWT_SECRET: "test-jwt-secret-that-is-at-least-32-chars" }),
}));

import { signUserToken } from "../src/middleware/auth.js";
import { mcpRateLimiter } from "../src/middleware/rateLimit.js";

let server: http.Server;
let url: string;

beforeAll(async () => {
  const app = express();
  app.post("/mcp", mcpRateLimiter, (_req, res) => void res.json({ ok: true }));
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as { port: number }).port}/mcp`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));

async function remaining(token?: string): Promise<number> {
  const res = await fetch(url, {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  return Number(/remaining=(\d+)/.exec(res.headers.get("ratelimit") ?? "")?.[1]);
}

it("counts each user separately on one IP, and pools invalid tokens by IP", async () => {
  const a = signUserToken("11111111-1111-4111-8111-111111111111");
  const b = signUserToken("22222222-2222-4222-8222-222222222222");
  expect(await remaining(a)).toBe(179);
  expect(await remaining(a)).toBe(178);
  expect(await remaining(b)).toBe(179);
  expect(await remaining()).toBe(179);
  expect(await remaining("made-up-1")).toBe(178);
  expect(await remaining("made-up-2")).toBe(177);
});
