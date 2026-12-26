import { expect, it, vi } from "vitest";

vi.mock("../src/env.js", () => ({
  getEnv: () => ({ DATABASE_URL: "postgresql://localhost:5432/test" }),
}));

import { getPool } from "../src/db/client.js";

it("survives a dropped idle database connection instead of crashing the process", () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  // pg-pool emits this when the server closes an idle connection; without a listener Node throws.
  expect(() => getPool().emit("error", new Error("Connection terminated unexpectedly"))).not.toThrow();
  expect(log).toHaveBeenCalled();
  log.mockRestore();
});
