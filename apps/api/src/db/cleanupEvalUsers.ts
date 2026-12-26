import { and, eq, inArray, lt } from "drizzle-orm";
import { getEnv } from "../env.js";
import { closeDb, getDb } from "./client.js";
import { orders, users } from "./schema.js";

async function main() {
  const env = getEnv();
  const cutoff = new Date(Date.now() - env.EVAL_USER_TTL_HOURS * 60 * 60 * 1000);
  const db = getDb();

  const deleted = await db.transaction(async (tx) => {
    const expired = await tx
      .select({ id: users.id, email: users.email })
      .from(users)
      .where(and(eq(users.is_eval_user, true), lt(users.created_at, cutoff)));

    if (expired.length === 0) return [];

    const expiredIds = expired.map((u) => u.id);
    // Delete orders explicitly first for compatibility with databases prior to migration 0001
    // (which changed orders.confirmation_id FK from ON DELETE NO ACTION to ON DELETE CASCADE).
    await tx.delete(orders).where(inArray(orders.user_id, expiredIds));

    return tx
      .delete(users)
      .where(inArray(users.id, expiredIds))
      .returning({ id: users.id, email: users.email });
  });

  console.log(
    `[eval:cleanup] Deleted ${deleted.length} expired eval user(s) older than ${env.EVAL_USER_TTL_HOURS}h (cutoff: ${cutoff.toISOString()}).`,
  );
}

main()
  .catch((err) => {
    console.error("[eval:cleanup] Failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDb().catch(() => undefined);
  });
