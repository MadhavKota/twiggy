import type {
  CartDTO,
  ChatMessageDTO,
  OrderDTO,
  OrderPreferencesMemoryDTO,
  UserProfileDTO,
} from "@twiggy/shared";

export const API_URL =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") ?? "http://localhost:4000";

const TOKEN_STORAGE_KEY = "twiggy_jwt";

export function getStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (token) {
      window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export class ApiError extends Error {
  status: number;
  code?: string;
  data?: Record<string, unknown>;

  constructor(message: string, status: number, code?: string, data?: Record<string, unknown>) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

async function apiFetch<T>(
  path: string,
  options: RequestInit & { token?: string | null } = {},
): Promise<T> {
  const { token, headers, ...rest } = options;
  const effectiveToken = token === undefined ? getStoredToken() : token;

  const res = await fetch(`${API_URL}${path}`, {
    ...rest,
    headers: {
      "Content-Type": "application/json",
      ...(effectiveToken ? { Authorization: `Bearer ${effectiveToken}` } : {}),
      ...(headers ?? {}),
    },
  });

  let payload: Record<string, unknown> = {};
  try {
    payload = (await res.json()) as Record<string, unknown>;
  } catch {
    // Empty or non-JSON response
  }

  if (!res.ok) {
    const message =
      typeof payload.message === "string"
        ? payload.message
        : `Request failed with status ${res.status}`;
    const code = typeof payload.code === "string" ? payload.code : undefined;
    throw new ApiError(message, res.status, code, payload);
  }

  return payload as T;
}

export interface ContextResponse {
  ok: true;
  weather: {
    city: string;
    temperature_c: number;
    condition: string;
    is_rainy: boolean;
    is_hot: boolean;
  } | null;
  ist_time: {
    hour: number;
    label: string;
    formatted: string;
  };
  preferences?: OrderPreferencesMemoryDTO;
}

export interface GroupOrderView {
  share_token: string;
  expires_at: string | null;
  host_profile_badges: {
    city: string;
    diet: string;
    allergens: string[];
  };
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisines: string[];
    rating: number;
    is_open_now: boolean;
    merchant_description: string;
  } | null;
  items: Array<{
    id: string;
    dish_id: string;
    name: string;
    unit_price: number;
    quantity: number;
    added_by_name: string;
    line_total: number;
  }>;
  subtotal: number;
  gst_amount: number;
  total_amount: number;
  menu: Array<{
    id: string;
    name: string;
    merchant_description: string;
    price: number;
    prep_time_mins: number;
    diet_type: string;
    is_jain_friendly: boolean;
    spice_level: string;
    allergens: string[];
    is_available: boolean;
    safe_for_user: boolean;
    conflict_reason: string | null;
  }>;
}

export const twiggyApi = {
  signup(body: {
    email: string;
    password: string;
    name: string;
    city: string;
    address_text: string;
    diet: string;
    allergens: string[];
    default_budget: number;
  }) {
    return apiFetch<{ token: string; user: UserProfileDTO }>("/api/auth/signup", {
      method: "POST",
      body: JSON.stringify(body),
      token: null,
    });
  },
  login(body: { email: string; password: string }) {
    return apiFetch<{ token: string; user: UserProfileDTO }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(body),
      token: null,
    });
  },
  getProfile() {
    return apiFetch<{ user: UserProfileDTO }>("/api/profile");
  },
  updateProfile(body: Partial<{
    name: string;
    city: string;
    address_text: string;
    diet: string;
    allergens: string[];
    default_budget: number;
  }>) {
    return apiFetch<{ user: UserProfileDTO }>("/api/profile", {
      method: "PATCH",
      body: JSON.stringify(body),
    });
  },
  getCart() {
    return apiFetch<{ ok: true; cart: CartDTO }>("/api/cart");
  },
  removeCartItem(cartItemId: string) {
    return apiFetch<{ ok: true; cart: CartDTO }>(`/api/cart/items/${cartItemId}`, {
      method: "DELETE",
    });
  },
  clearCart() {
    return apiFetch<{ ok: true; cart: CartDTO }>("/api/cart", {
      method: "DELETE",
    });
  },
  createShareToken() {
    return apiFetch<{ ok: true; share_token: string; expires_at: string }>(
      "/api/cart/share",
      { method: "POST" },
    );
  },
  revokeShareToken() {
    return apiFetch<{ ok: true }>("/api/cart/share", { method: "DELETE" });
  },
  getGroupOrder(shareToken: string) {
    return apiFetch<{ ok: true; group: GroupOrderView }>(`/api/group/${shareToken}`, {
      token: null,
    });
  },
  addGroupOrderItem(
    shareToken: string,
    body: { dish_id: string; quantity: number; added_by_name: string },
  ) {
    return apiFetch<{ ok: true; group: GroupOrderView }>(`/api/group/${shareToken}/items`, {
      method: "POST",
      body: JSON.stringify(body),
      token: null,
    });
  },
  listOrders() {
    return apiFetch<{ ok: true; orders: OrderDTO[] }>("/api/orders");
  },
  cancelOrder(orderId: string, reason?: string) {
    return apiFetch<{ ok: true; order: OrderDTO }>(`/api/orders/${orderId}/cancel`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    });
  },
  getChatHistory(conversationId?: string) {
    const query = conversationId ? `?conversation_id=${encodeURIComponent(conversationId)}` : "";
    return apiFetch<{ ok: true; conversation_id: string | null; messages: ChatMessageDTO[] }>(
      `/api/chat/history${query}`,
    );
  },
  clearChatHistory(conversationId?: string) {
    const query = conversationId ? `?conversation_id=${encodeURIComponent(conversationId)}` : "";
    return apiFetch<{ ok: true }>(`/api/chat/history${query}`, { method: "DELETE" });
  },
  getContext() {
    return apiFetch<ContextResponse>("/api/context");
  },
};

export type OrderStreamState =
  | "idle"
  | "connecting"
  | "live"
  | "reconnecting"
  | "closed"
  | "error";

export interface StreamOrderEventsOptions {
  maxRetries?: number;
  baseRetryDelayMs?: number;
  maxRetryDelayMs?: number;
  initialLastEventId?: string;
}

function waitWithAbort(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function parseSseChunk(rawChunk: string): {
  eventName: string;
  data: string | null;
  id: string | null;
  retryMs: number | null;
} {
  let eventName = "message";
  let id: string | null = null;
  let retryMs: number | null = null;
  const dataLines: string[] = [];

  for (const line of rawChunk.split(/\r?\n/)) {
    if (!line || line.startsWith(":")) continue;

    const colonIdx = line.indexOf(":");
    const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
    let value = colonIdx === -1 ? "" : line.slice(colonIdx + 1);
    if (value.startsWith(" ")) value = value.slice(1);

    if (field === "event") {
      eventName = value.trim() || "message";
    } else if (field === "data") {
      dataLines.push(value);
    } else if (field === "id") {
      if (!value.includes("\0")) id = value;
    } else if (field === "retry") {
      if (/^\d+$/.test(value.trim())) {
        retryMs = Number.parseInt(value.trim(), 10);
      }
    }
  }

  return {
    eventName,
    data: dataLines.length > 0 ? dataLines.join("\n") : null,
    id,
    retryMs,
  };
}

/**
 * Fetch-based SSE order stream consumer.
 * Sends Authorization: Bearer <token> header — never puts the JWT in the URL.
 * Handles CRLF framing, trailing EOF flush, `id:`/`Last-Event-ID`, `retry:`,
 * `event: error`, clean abort guarding, and exponential backoff reconnects.
 */
export async function streamOrderEvents(
  orderId: string,
  token: string,
  callbacks: {
    onOrder: (order: OrderDTO) => void;
    onDone?: (status: string) => void;
    onError?: (err: Error) => void;
    onConnectionStateChange?: (state: OrderStreamState) => void;
  },
  signal?: AbortSignal,
  options: StreamOrderEventsOptions = {},
): Promise<void> {
  const maxRetries = options.maxRetries ?? 8;
  const baseRetryDelayMs = options.baseRetryDelayMs ?? 1_000;
  const maxRetryDelayMs = options.maxRetryDelayMs ?? 15_000;

  let lastEventId = options.initialLastEventId ?? "";
  let serverRetryMs = baseRetryDelayMs;
  let attempt = 0;

  const setState = (state: OrderStreamState) => {
    if (!signal?.aborted) {
      callbacks.onConnectionStateChange?.(state);
    }
  };

  while (!signal?.aborted) {
    setState(attempt === 0 ? "connecting" : "reconnecting");

    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
    let receivedDone = false;
    let terminalError: Error | null = null;

    try {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
        Accept: "text/event-stream",
      };
      if (lastEventId) {
        headers["Last-Event-ID"] = lastEventId;
      }

      const res = await fetch(`${API_URL}/api/orders/${encodeURIComponent(orderId)}/stream`, {
        method: "GET",
        headers,
        signal,
      });

      if (signal?.aborted) return;

      if (!res.ok || !res.body) {
        const nonRetryable = res.status === 401 || res.status === 403 || res.status === 404;
        const err = new ApiError(
          `Order stream failed with HTTP ${res.status}`,
          res.status,
        );
        if (nonRetryable) {
          terminalError = err;
          throw err;
        }
        throw err;
      }

      setState("live");
      attempt = 0;

      reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      const processChunk = (rawChunk: string) => {
        if (signal?.aborted || !rawChunk.trim()) return;
        const parsedChunk = parseSseChunk(rawChunk);
        if (parsedChunk.retryMs !== null) {
          serverRetryMs = Math.min(Math.max(parsedChunk.retryMs, 250), maxRetryDelayMs);
        }
        if (parsedChunk.id !== null) {
          lastEventId = parsedChunk.id;
        }
        if (parsedChunk.data === null) return;

        let parsed: unknown;
        try {
          parsed = JSON.parse(parsedChunk.data) as unknown;
        } catch {
          return;
        }

        if (signal?.aborted) return;

        if (parsedChunk.eventName === "order") {
          callbacks.onOrder(parsed as OrderDTO);
        } else if (parsedChunk.eventName === "done") {
          receivedDone = true;
          const status = (parsed as { status?: string }).status ?? "DELIVERED";
          setState("closed");
          callbacks.onDone?.(status);
        } else if (parsedChunk.eventName === "error") {
          const payload = parsed as { code?: string; message?: string };
          const code = typeof payload.code === "string" ? payload.code : "STREAM_ERROR";
          const message =
            typeof payload.message === "string"
              ? payload.message
              : "Order tracking stream encountered an error.";
          const err = new ApiError(message, code === "ORDER_NOT_FOUND" ? 404 : 500, code);
          if (code === "ORDER_NOT_FOUND" || code === "UNAUTHORIZED") {
            terminalError = err;
          }
          throw err;
        }
      };

      while (!signal?.aborted) {
        const { value, done } = await reader.read();
        if (done) {
          buffer += decoder.decode();
          if (buffer.trim()) {
            processChunk(buffer);
            buffer = "";
          }
          break;
        }
        buffer += decoder.decode(value, { stream: true });

        const chunks = buffer.split(/\r?\n\r?\n/);
        buffer = chunks.pop() ?? "";

        for (const chunk of chunks) {
          processChunk(chunk);
          if (receivedDone || signal?.aborted) break;
        }

        if (receivedDone) break;
      }

      if (signal?.aborted) return;

      if (receivedDone) {
        return;
      }

      // Premature EOF without receiving `event: done` — treat as transient disconnect
      throw new Error("Order stream closed unexpectedly before order completed.");
    } catch (err) {
      if (signal?.aborted) return;
      const errorObj = err instanceof Error ? err : new Error("SSE stream disconnected");

      if (terminalError || attempt >= maxRetries) {
        setState("error");
        callbacks.onError?.(errorObj);
        return;
      }

      attempt += 1;
      const delayMs = Math.min(
        serverRetryMs * Math.pow(1.5, attempt - 1),
        maxRetryDelayMs,
      );
      setState("reconnecting");
      const shouldContinue = await waitWithAbort(delayMs, signal);
      if (!shouldContinue) return;
    } finally {
      if (reader) {
        await reader.cancel().catch(() => undefined);
      }
    }
  }
}
