import bcrypt from "bcryptjs";
import { and, eq, gt, isNull } from "drizzle-orm";
import { Router } from "express";
import {
  ALLERGEN_KEYS,
  getSupportedCityNames,
  LoginRequestSchema,
  normalizeAllergens,
  normalizeCity,
  parseStrictAllergens,
  resolveDeliveryCoords,
  sanitizeText,
  SignupRequestSchema,
  UpdateProfileRequestSchema,
  type AllergenKey,
  type UserProfileDTO,
} from "@twiggy/shared";
import { getDb } from "../db/client.js";
import { orderConfirmations, users, type UserRow } from "../db/schema.js";
import {
  requireAuth,
  signUserToken,
  type AuthenticatedRequest,
} from "../middleware/auth.js";
import { authRateLimiter } from "../middleware/rateLimit.js";

function isPgUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const candidate = err as { code?: unknown; cause?: { code?: unknown } };
  return candidate.code === "23505" || candidate.cause?.code === "23505";
}

function validateUserProfileText(
  raw: string,
  fieldLabel: string,
  minLength: number,
): { ok: true; value: string } | { ok: false; message: string } {
  const result = sanitizeText(raw, "user");
  if (result.detected) {
    return {
      ok: false,
      message: `${fieldLabel} contains unsupported characters or disallowed instructions.`,
    };
  }
  const trimmed = result.sanitized.trim();
  if (trimmed.length < minLength) {
    return {
      ok: false,
      message: `${fieldLabel} must be at least ${minLength} character${minLength === 1 ? "" : "s"} long.`,
    };
  }
  return { ok: true, value: trimmed };
}

function formatZodIssues(issues: ReadonlyArray<{ path: (string | number)[]; message: string }>): string {
  if (issues.length === 0) return "Invalid request payload.";
  return issues
    .map((i) => (i.path.length > 0 ? `${i.path.join(".")}: ${i.message}` : i.message))
    .join("; ");
}

export function toUserProfileDTO(user: UserRow): UserProfileDTO {
  return {
    id: user.id,
    email: user.email,
    name: sanitizeText(user.name, "user").sanitized,
    city: user.city,
    address_text: sanitizeText(user.address_text, "user").sanitized,
    lat: user.lat,
    lng: user.lng,
    diet: user.diet,
    allergens: normalizeAllergens(user.allergens) as AllergenKey[],
    default_budget: user.default_budget,
    created_at: user.created_at.toISOString(),
  };
}

export const authRouter: Router = Router();

authRouter.post("/api/auth/signup", authRateLimiter, async (req, res, next) => {
  try {
    const parsed = SignupRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        ok: false,
        code: "VALIDATION_ERROR",
        message: formatZodIssues(parsed.error.issues),
        issues: parsed.error.issues,
      });
      return;
    }

    const cityDef = normalizeCity(parsed.data.city);
    if (!cityDef) {
      res.status(400).json({
        ok: false,
        code: "VALIDATION_ERROR",
        message: `Unsupported city "${parsed.data.city}". Supported cities: ${getSupportedCityNames().join(", ")}.`,
      });
      return;
    }

    const nameCheck = validateUserProfileText(parsed.data.name, "Name", 1);
    if (!nameCheck.ok) {
      res.status(400).json({
        ok: false,
        code: "VALIDATION_ERROR",
        message: nameCheck.message,
      });
      return;
    }

    const addressCheck = validateUserProfileText(parsed.data.address_text, "Delivery address", 3);
    if (!addressCheck.ok) {
      res.status(400).json({
        ok: false,
        code: "VALIDATION_ERROR",
        message: addressCheck.message,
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

    const db = getDb();
    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, parsed.data.email))
      .limit(1);

    if (existing.length > 0) {
      res.status(409).json({
        ok: false,
        code: "VALIDATION_ERROR",
        message: "An account with this email already exists.",
      });
      return;
    }

    const passwordHash = await bcrypt.hash(parsed.data.password, 10);

    const deliveryCoords =
      resolveDeliveryCoords(cityDef.canonical, addressCheck.value) ?? {
        lat: cityDef.lat,
        lng: cityDef.lng,
      };

    const [created] = await db
      .insert(users)
      .values({
        email: parsed.data.email,
        password_hash: passwordHash,
        name: nameCheck.value,
        city: cityDef.canonical,
        address_text: addressCheck.value,
        lat: deliveryCoords.lat,
        lng: deliveryCoords.lng,
        diet: parsed.data.diet,
        allergens: allergenResult.allergens,
        default_budget: parsed.data.default_budget,
        is_eval_user: false,
      })
      .returning();

    if (!created) {
      throw new Error("Failed to insert user");
    }

    const token = signUserToken(created.id);
    res.status(201).json({
      token,
      user: toUserProfileDTO(created),
    });
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      res.status(409).json({
        ok: false,
        code: "VALIDATION_ERROR",
        message: "An account with this email already exists.",
      });
      return;
    }
    next(err);
  }
});

authRouter.post("/api/auth/login", authRateLimiter, async (req, res, next) => {
  try {
    const parsed = LoginRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        ok: false,
        code: "VALIDATION_ERROR",
        message: "Invalid login payload.",
        issues: parsed.error.issues,
      });
      return;
    }

    const db = getDb();
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.email, parsed.data.email))
      .limit(1);

    if (!user) {
      res.status(401).json({
        ok: false,
        code: "UNAUTHORIZED",
        message: "Invalid email or password.",
      });
      return;
    }

    const valid = await bcrypt.compare(parsed.data.password, user.password_hash);
    if (!valid) {
      res.status(401).json({
        ok: false,
        code: "UNAUTHORIZED",
        message: "Invalid email or password.",
      });
      return;
    }

    const token = signUserToken(user.id);
    res.status(200).json({
      token,
      user: toUserProfileDTO(user),
    });
  } catch (err) {
    next(err);
  }
});

authRouter.get("/api/profile", requireAuth, async (req: AuthenticatedRequest, res) => {
  res.status(200).json({ user: toUserProfileDTO(req.user!) });
});

authRouter.patch("/api/profile", requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const parsed = UpdateProfileRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        ok: false,
        code: "VALIDATION_ERROR",
        message: formatZodIssues(parsed.error.issues),
        issues: parsed.error.issues,
      });
      return;
    }

    const updates: Partial<typeof users.$inferInsert> = {};
    let shouldInvalidateConfirmations = false;

    if (parsed.data.name !== undefined) {
      const nameCheck = validateUserProfileText(parsed.data.name, "Name", 1);
      if (!nameCheck.ok) {
        res.status(400).json({
          ok: false,
          code: "VALIDATION_ERROR",
          message: nameCheck.message,
        });
        return;
      }
      updates.name = nameCheck.value;
    }
    if (parsed.data.address_text !== undefined) {
      const addressCheck = validateUserProfileText(parsed.data.address_text, "Delivery address", 3);
      if (!addressCheck.ok) {
        res.status(400).json({
          ok: false,
          code: "VALIDATION_ERROR",
          message: addressCheck.message,
        });
        return;
      }
      updates.address_text = addressCheck.value;
      if (addressCheck.value !== req.user!.address_text) {
        shouldInvalidateConfirmations = true;
      }
    }
    if (parsed.data.city !== undefined) {
      const cityDef = normalizeCity(parsed.data.city);
      if (!cityDef) {
        res.status(400).json({
          ok: false,
          code: "VALIDATION_ERROR",
          message: `Unsupported city "${parsed.data.city}". Supported cities: ${getSupportedCityNames().join(", ")}.`,
        });
        return;
      }
      updates.city = cityDef.canonical;
      if (cityDef.canonical !== req.user!.city) {
        shouldInvalidateConfirmations = true;
      }
    }
    if (updates.city !== undefined || updates.address_text !== undefined) {
      const effectiveCity = updates.city ?? req.user!.city;
      const effectiveAddress = updates.address_text ?? req.user!.address_text;
      const resolved = resolveDeliveryCoords(effectiveCity, effectiveAddress);
      if (resolved) {
        updates.lat = resolved.lat;
        updates.lng = resolved.lng;
      }
    }
    if (parsed.data.diet !== undefined) {
      updates.diet = parsed.data.diet;
      if (parsed.data.diet !== req.user!.diet) {
        shouldInvalidateConfirmations = true;
      }
    }
    if (parsed.data.allergens !== undefined) {
      const allergenResult = parseStrictAllergens(parsed.data.allergens);
      if (allergenResult.unknown.length > 0) {
        res.status(400).json({
          ok: false,
          code: "VALIDATION_ERROR",
          message: `Unsupported allergen(s): ${allergenResult.unknown.join(", ")}. Supported allergens: ${ALLERGEN_KEYS.join(", ")}.`,
        });
        return;
      }
      updates.allergens = allergenResult.allergens;
      const prevSet = new Set(normalizeAllergens(req.user!.allergens));
      const nextSet = new Set(allergenResult.allergens);
      if (prevSet.size !== nextSet.size || [...nextSet].some((a) => !prevSet.has(a))) {
        shouldInvalidateConfirmations = true;
      }
    }
    if (parsed.data.default_budget !== undefined) {
      updates.default_budget = parsed.data.default_budget;
      if (parsed.data.default_budget !== req.user!.default_budget) {
        shouldInvalidateConfirmations = true;
      }
    }

    const db = getDb();
    const updated = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(users)
        .set(updates)
        .where(eq(users.id, req.user!.id))
        .returning();

      if (row && shouldInvalidateConfirmations) {
        const now = new Date();
        await tx
          .update(orderConfirmations)
          .set({ expires_at: now })
          .where(
            and(
              eq(orderConfirmations.user_id, req.user!.id),
              isNull(orderConfirmations.used_at),
              gt(orderConfirmations.expires_at, now),
            ),
          );
      }

      return row;
    });

    if (!updated) {
      res.status(404).json({
        ok: false,
        code: "UNAUTHORIZED",
        message: "User not found.",
      });
      return;
    }

    // Intentionally leaves existing cart untouched; Cart Panel surfaces warning badges,
    // pending order confirmations are invalidated above, and preview_order / place_order
    // re-validate all guardrails.
    res.status(200).json({ user: toUserProfileDTO(updated) });
  } catch (err) {
    next(err);
  }
});
