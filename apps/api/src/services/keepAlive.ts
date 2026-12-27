const PING_INTERVAL_MS = 10 * 60 * 1000;

/**
 * Render's free plan sleeps after 15 minutes without inbound traffic, so the API requests its own public URL.
 * It must be the public URL: localhost requests do not pass through Render's proxy and are not counted.
 * Render sets RENDER_EXTERNAL_URL itself; anywhere else this does nothing.
 */
export function startKeepAlive(baseUrl = process.env.RENDER_EXTERNAL_URL): () => void {
  if (!baseUrl) return () => undefined;

  const timer = setInterval(() => {
    fetch(new URL("/ping", baseUrl), { signal: AbortSignal.timeout(30_000) })
      .then((res) => {
        if (!res.ok) console.warn(`[keep-alive] Ping returned ${res.status}`);
      })
      .catch((err: unknown) => console.warn("[keep-alive] Ping failed:", err));
  }, PING_INTERVAL_MS);
  timer.unref();

  return () => clearInterval(timer);
}
