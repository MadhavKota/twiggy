import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startKeepAlive } from "../src/services/keepAlive.js";

const TEN_MINUTES = 10 * 60 * 1000;

describe("startKeepAlive", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    fetchMock.mockReset().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("pings the public URL every 10 minutes until stopped", async () => {
    const stop = startKeepAlive("https://api.example.com");
    await vi.advanceTimersByTimeAsync(TEN_MINUTES * 2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("https://api.example.com/ping");

    stop();
    await vi.advanceTimersByTimeAsync(TEN_MINUTES);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("keeps pinging after a failure", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    fetchMock.mockRejectedValueOnce(new Error("network down"));
    const stop = startKeepAlive("https://api.example.com");
    await vi.advanceTimersByTimeAsync(TEN_MINUTES * 2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    stop();
  });

  it("does nothing without a public URL", async () => {
    startKeepAlive("");
    await vi.advanceTimersByTimeAsync(TEN_MINUTES);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
