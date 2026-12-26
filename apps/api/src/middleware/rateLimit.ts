import rateLimit from "express-rate-limit";
import { verifyBearerUserId } from "./auth.js";

export const evalTokenRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 240,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: {
    ok: false,
    code: "RATE_LIMITED",
    message: "Too many eval token requests. Please retry shortly.",
  },
});

export const groupGuestRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: {
    ok: false,
    code: "RATE_LIMITED",
    message: "Too many group-order requests. Please slow down.",
  },
});

export const authRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: {
    ok: false,
    code: "RATE_LIMITED",
    message: "Too many authentication attempts. Please retry shortly.",
  },
});

// Per user, because Genie's server calls /mcp for everyone from one IP. Requests without a valid token count per IP.
export const mcpRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 180,
  keyGenerator: (req) => {
    const userId = verifyBearerUserId(req.headers.authorization);
    return userId ? `user:${userId}` : `ip:${req.ip ?? "unknown"}`;
  },
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: {
    ok: false,
    code: "RATE_LIMITED",
    message: "Too many MCP requests. Please slow down.",
  },
});

export const orderStreamRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: {
    ok: false,
    code: "RATE_LIMITED",
    message: "Too many order stream connections. Please retry shortly.",
  },
});
