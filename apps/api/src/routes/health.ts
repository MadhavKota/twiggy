import { Router } from "express";
import { pingDb } from "../db/client.js";

export const healthRouter: Router = Router();

// Keep-alive target: no database work, no body.
healthRouter.get("/ping", (_req, res) => {
  res.status(204).end();
});

healthRouter.get("/health", async (_req, res) => {
  try {
    await pingDb();
    res.status(200).json({
      ok: true,
      service: "twiggy-api",
      db: "connected",
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.error("[health] DB ping failed:", err);
    res.status(503).json({
      ok: false,
      service: "twiggy-api",
      db: "disconnected",
      timestamp: new Date().toISOString(),
    });
  }
});
