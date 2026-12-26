import crypto from "node:crypto";
import { Router } from "express";
import {
  ALLERGEN_KEYS,
  EvalTokenRequestSchema,
  getSupportedCityNames,
  normalizeCity,
  parseStrictAllergens,
} from "@twiggy/shared";
import { getDb } from "../db/client.js";
import { users } from "../db/schema.js";
import { getEnv } from "../env.js";
import { signUserToken } from "../middleware/auth.js";
import { evalTokenRateLimiter } from "../middleware/rateLimit.js";

export const evalTokenRouter: Router = Router();

/**
 * Creates a fresh test user with the given profile and returns a bearer token for /mcp.
 * Open by default (rate-limited). Requires an X-Eval-Key header when EVAL_TOKEN_SECRET is set.
 */
evalTokenRouter.post("/api/eval/token", evalTokenRateLimiter, async (req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const env = getEnv();
    const expected = env.EVAL_TOKEN_SECRET?.trim() ?? "";
    if (expected.length > 0) {
      const provided = req.header("x-eval-key") ?? "";
      const providedBuf = Buffer.from(provided, "utf8");
      const expectedBuf = Buffer.from(expected, "utf8");
      const match =
        providedBuf.length === expectedBuf.length &&
        crypto.timingSafeEqual(providedBuf, expectedBuf);
      if (!match) {
        res.status(401).json({
          ok: false,
          code: "UNAUTHORIZED",
          message: "Invalid or missing X-Eval-Key header.",
        });
        return;
      }
    }

    const parsed = EvalTokenRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        ok: false,
        code: "VALIDATION_ERROR",
        message: "Invalid eval token payload.",
        issues: parsed.error.issues,
      });
      return;
    }

    const cityDef = normalizeCity(parsed.data.city);
    if (!cityDef) {
      res.status(400).json({
        ok: false,
        code: "VALIDATION_ERROR",
        message: `Unknown city "${parsed.data.city}". Supported cities: ${getSupportedCityNames().join(", ")}.`,
      });
      return;
    }

    const allergenResult = parseStrictAllergens(parsed.data.allergens);
    if (allergenResult.unknown.length > 0) {
      res.status(400).json({
        ok: false,
        code: "VALIDATION_ERROR",
        message: `Unsupported allergen(s): ${allergenResult.unknown.join(", ")}. Supported allergens: ${ALLERGEN_KEYS.join(", ")}.`,
      });
      return;
    }
    const canonicalAllergens = allergenResult.allergens;
    const evalUuid = crypto.randomUUID();
    const db = getDb();

    const [created] = await db
      .insert(users)
      .values({
        email: `eval_${evalUuid}@twiggy.local`,
        password_hash: "EVAL_USER_NO_PASSWORD_LOGIN",
        name: `Eval User ${evalUuid.slice(0, 8)}`,
        city: cityDef.canonical,
        address_text: `${cityDef.canonical} Center`,
        lat: cityDef.lat,
        lng: cityDef.lng,
        diet: parsed.data.diet,
        allergens: canonicalAllergens,
        default_budget: parsed.data.budget,
        is_eval_user: true,
      })
      .returning({ id: users.id });

    if (!created) {
      throw new Error("Failed to create eval user");
    }

    const token = signUserToken(created.id);
    res.status(200).json({ token });
  } catch (err) {
    next(err);
  }
});
