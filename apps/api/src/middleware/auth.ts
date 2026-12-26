import { eq } from "drizzle-orm";
import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { getDb } from "../db/client.js";
import { users, type UserRow } from "../db/schema.js";
import { getEnv } from "../env.js";

export interface AuthenticatedRequest extends Request {
  user?: UserRow;
}

export function signUserToken(userId: string): string {
  const env = getEnv();
  return jwt.sign({ sub: userId }, env.JWT_SECRET, {
    algorithm: "HS256",
    expiresIn: "24h",
  });
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Returns the user ID from a correctly signed, unexpired Bearer token, without a DB lookup. */
export function verifyBearerUserId(authHeader: string | undefined): string | null {
  if (!authHeader) return null;
  const match = /^bearer\s+(.+)$/i.exec(authHeader.trim());
  const token = match?.[1]?.trim();
  if (!token) return null;

  try {
    const env = getEnv();
    const payload = jwt.verify(token, env.JWT_SECRET, {
      algorithms: ["HS256"],
    }) as { sub?: unknown };
    if (typeof payload.sub !== "string" || !UUID_REGEX.test(payload.sub)) {
      return null;
    }
    return payload.sub;
  } catch {
    return null;
  }
}

export async function resolveUserFromBearerHeader(
  authHeader: string | undefined,
): Promise<UserRow | null> {
  const userId = verifyBearerUserId(authHeader);
  if (!userId) return null;

  try {
    const db = getDb();
    const rows = await db
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    return rows[0] ?? null;
  } catch {
    return null;
  }
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const user = await resolveUserFromBearerHeader(req.headers.authorization);
    if (!user) {
      res.setHeader("WWW-Authenticate", "Bearer");
      res.status(401).json({
        ok: false,
        code: "UNAUTHORIZED",
        message: "Missing or invalid Bearer token.",
      });
      return;
    }
    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}
