import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";
import { closeDb } from "./db/client.js";
import { getAllowedCorsOrigins, getEnv } from "./env.js";
import { authRouter } from "./routes/auth.js";
import { closeAllOrderStreams, commerceRouter } from "./routes/commerce.js";
import { evalTokenRouter } from "./routes/evalToken.js";
import { healthRouter } from "./routes/health.js";
import { mcpRouter } from "./routes/mcp.js";
import { GuardrailError } from "./services/guardrails.js";
import { startKeepAlive } from "./services/keepAlive.js";
import { startOrderSimulatorWorker } from "./services/simulator.js";

const env = getEnv();
const app = express();

app.set("trust proxy", 1);

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
  }),
);

const allowedOrigins = getAllowedCorsOrigins();
app.use(
  cors({
    origin(origin, callback) {
      if (!origin) return callback(null, true);
      if (allowedOrigins.includes("*") || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(null, false);
    },
    methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "X-Eval-Key",
      "Accept",
      "mcp-session-id",
      "mcp-protocol-version",
      "last-event-id",
    ],
    exposedHeaders: ["mcp-session-id", "mcp-protocol-version", "WWW-Authenticate"],
  }),
);

app.use(express.json({ limit: "1mb" }));

// Routes
app.use(healthRouter);
app.use(authRouter);
app.use(evalTokenRouter);
app.use(commerceRouter);
app.use(mcpRouter);

// 404 fallback
app.use((_req: Request, res: Response) => {
  res.status(404).json({
    ok: false,
    code: "VALIDATION_ERROR",
    message: "Route not found.",
  });
});

// Centralized error handler
app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
  if (
    err instanceof SyntaxError &&
    typeof err === "object" &&
    err !== null &&
    (err as { type?: unknown }).type === "entity.parse.failed"
  ) {
    if (req.path === "/mcp") {
      res.status(400).json({
        jsonrpc: "2.0",
        error: { code: -32700, message: "Parse error: invalid JSON payload." },
        id: null,
      });
      return;
    }
    res.status(400).json({
      ok: false,
      code: "VALIDATION_ERROR",
      message: "Invalid JSON body.",
    });
    return;
  }

  if (err instanceof GuardrailError) {
    res.status(err.httpStatus).json(err.toPayload());
    return;
  }

  console.error("[api] Unhandled error:", err);
  res.status(500).json({
    ok: false,
    code: "INTERNAL_ERROR",
    message: "Internal server error.",
  });
});

const stopSimulatorWorker = startOrderSimulatorWorker();
const stopKeepAlive = startKeepAlive();

const server = app.listen(env.PORT, () => {
  console.log(`[twiggy-api] Listening on http://localhost:${env.PORT} (${env.NODE_ENV})`);
  if (env.NODE_ENV === "production" && !env.EVAL_TOKEN_SECRET?.trim()) {
    console.warn(
      "[twiggy-api] POST /api/eval/token is open to anyone. Set EVAL_TOKEN_SECRET to require an X-Eval-Key header.",
    );
  }
});

function shutdown(signal: string) {
  console.log(`[twiggy-api] Received ${signal}, shutting down...`);
  stopSimulatorWorker();
  stopKeepAlive();
  closeAllOrderStreams();
  server.close(async () => {
    await closeDb().catch(() => undefined);
    process.exit(0);
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
