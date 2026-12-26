"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, getToolName, isToolUIPart, type UIMessage } from "ai";
import {
  CloudRain,
  LogOut,
  Plus,
  Send,
  ShoppingBag,
  Square,
  Sun,
  UserCircle2,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { readPendingCheckout } from "@twiggy/shared";
import type {
  AllergenKey,
  CartDTO,
  Diet,
  OrderDTO,
  ToolTraceDTO,
  UserProfileDTO,
} from "@twiggy/shared";
import { CartPanel } from "@/components/CartPanel";
import { ChatMarkdown } from "@/components/ChatMarkdown";
import {
  OrderPreviewCard,
  type OrderPreviewPayload,
} from "@/components/OrderPreviewCard";
import { OrderTracker } from "@/components/OrderTracker";
import { ProfileDrawer } from "@/components/ProfileDrawer";
import { ToolTraceCard } from "@/components/ToolTraceCard";
import {
  VoiceMicButton,
  VoiceStatus,
  VoiceWaveform,
  formatTextForSpeech,
  pickSpeechVoice,
  splitTextForSpeech,
  useVoiceInput,
  type VoiceLang,
} from "@/components/VoiceButton";
import {
  ApiError,
  getStoredToken,
  setStoredToken,
  streamOrderEvents,
  twiggyApi,
  type ContextResponse,
  type OrderStreamState,
} from "@/lib/api";

function formatDietLabel(diet: Diet): string {
  if (diet === "nonveg") return "Non-Veg";
  if (diet === "jain") return "Jain";
  if (diet === "eggetarian") return "Eggetarian";
  return "Veg";
}

function parseToolOutput(output: unknown): {
  summary: string;
  isError: boolean;
  parsed: unknown;
} {
  let rawText: string | null = null;
  let isError = false;
  if (output && typeof output === "object") {
    const obj = output as Record<string, unknown>;
    if (obj.isError === true) isError = true;
    if (Array.isArray(obj.content)) {
      const textItem = obj.content.find(
        (c): c is { type: "text"; text: string } =>
          Boolean(
            c &&
              typeof c === "object" &&
              (c as { type?: unknown }).type === "text" &&
              typeof (c as { text?: unknown }).text === "string",
          ),
      );
      if (textItem) rawText = textItem.text;
    }
  }
  let parsed: unknown = output;
  if (rawText) {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = rawText;
    }
  }
  if (parsed && typeof parsed === "object") {
    const p = parsed as Record<string, unknown>;
    if (p.ok === false) {
      return {
        summary: `${String(p.code ?? "ERROR")}: ${String(p.message ?? "Blocked")}`.slice(0, 110),
        isError: true,
        parsed,
      };
    }
    if (Array.isArray(p.top_restaurants)) {
      const usualCount = Array.isArray(p.usual_items) ? p.usual_items.length : 0;
      return {
        summary: `${p.top_restaurants.length} favorite(s) · ${usualCount} usual item(s)`,
        isError,
        parsed,
      };
    }
    if (Array.isArray(p.restaurants)) {
      return { summary: `${p.restaurants.length} restaurant(s)`, isError, parsed };
    }
    if (Array.isArray(p.dishes)) {
      return { summary: `${p.dishes.length} dish(es)`, isError, parsed };
    }
    if (typeof p.confirmation_id === "string") {
      return {
        summary: `Preview ₹${String(p.total_amount ?? "?")} · ${String(p.eta_mins ?? "?")}m`,
        isError,
        parsed,
      };
    }
    if (p.order && typeof p.order === "object") {
      const ord = p.order as Record<string, unknown>;
      return {
        summary: `Order ${String(ord.status ?? "")} · ₹${String(ord.total_amount ?? "?")}`,
        isError,
        parsed,
      };
    }
    if (p.cart && typeof p.cart === "object") {
      const c = p.cart as Record<string, unknown>;
      const count = Array.isArray(c.items) ? c.items.length : 0;
      return { summary: `Cart: ${count} item(s) · ₹${String(c.total_amount ?? 0)}`, isError, parsed };
    }
  }
  return { summary: isError ? "Blocked" : "Done", isError, parsed };
}

function isOrderPreviewPayload(val: unknown): val is OrderPreviewPayload {
  return Boolean(
    val &&
      typeof val === "object" &&
      typeof (val as Record<string, unknown>).confirmation_id === "string" &&
      Array.isArray((val as Record<string, unknown>).items) &&
      typeof (val as Record<string, unknown>).total_amount === "number",
  );
}

function isOrderDTO(val: unknown): val is OrderDTO {
  return Boolean(
    val &&
      typeof val === "object" &&
      typeof (val as Record<string, unknown>).id === "string" &&
      typeof (val as Record<string, unknown>).status === "string" &&
      typeof (val as Record<string, unknown>).placed_at === "string" &&
      typeof (val as Record<string, unknown>).total_amount === "number" &&
      Array.isArray((val as Record<string, unknown>).timeline),
  );
}

function isTerminalOrderStatus(status: OrderDTO["status"]): boolean {
  return status === "DELIVERED" || status === "CANCELLED";
}

function pickPreferredOrder(orders: OrderDTO[]): OrderDTO | null {
  const active = orders.find((o) => !isTerminalOrderStatus(o.status));
  return active ?? orders[0] ?? null;
}

function extractPlacedOrderFromTraces(traces: ToolTraceDTO[]): OrderDTO | null {
  for (let i = traces.length - 1; i >= 0; i -= 1) {
    const tr = traces[i];
    if (tr?.toolName !== "place_order" || tr.isError) continue;
    const raw = tr.rawResult;
    if (raw && typeof raw === "object") {
      const obj = raw as Record<string, unknown>;
      if (obj.ok === true && isOrderDTO(obj.order)) {
        return obj.order;
      }
    }
  }
  return null;
}

const DEFAULT_VOICE_LANG: VoiceLang = "en-IN";

const STARTER_PROMPTS = [
  "Find me a high-rated dinner under ₹400 arriving in 35 mins",
  "Bhai kuch teekha aur jaldi bhej do under ₹350",
  "Show Jain-safe options near me",
  "Track my latest order",
];

export default function HomePage() {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [profile, setProfile] = useState<UserProfileDTO | null>(null);
  const [cart, setCart] = useState<CartDTO | null>(null);
  const [activeOrder, setActiveOrder] = useState<OrderDTO | null>(null);
  const [context, setContext] = useState<ContextResponse | null>(null);
  const [conversationId, setConversationId] = useState<string>(() =>
    typeof crypto !== "undefined" ? crypto.randomUUID() : "00000000-0000-4000-8000-000000000001",
  );
  const [input, setInput] = useState("");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [mobileRailOpen, setMobileRailOpen] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [cancellingOrder, setCancellingOrder] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [orderStreamState, setOrderStreamState] = useState<OrderStreamState>("idle");
  const [dismissedPreviews, setDismissedPreviews] = useState<Set<string>>(new Set());
  const [hydratedHistory, setHydratedHistory] = useState(false);
  const [hydrateError, setHydrateError] = useState<string | null>(null);
  const [historicalTraces, setHistoricalTraces] = useState<Record<string, ToolTraceDTO[]>>({});
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef("");
  const cartRefreshedForRef = useRef("");
  const sseAbortRef = useRef<AbortController | null>(null);
  const streamingOrderIdRef = useRef<string | null>(null);
  const lastSpokenIdRef = useRef<string>("");
  const usedVoiceForInputRef = useRef(false);
  const replyInSpeechRef = useRef(false);
  const speechSessionRef = useRef(0);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const activeAudioRef = useRef<HTMLAudioElement | null>(null);
  const activeAudioUrlRef = useRef<string | null>(null);
  const preferBrowserTtsRef = useRef(false);

  // Check stored JWT on mount
  useEffect(() => {
    const stored = getStoredToken();
    if (!stored) {
      router.replace("/login");
      return;
    }
    setToken(stored);
    setAuthChecked(true);
  }, [router]);

  const refreshContext = useCallback(async () => {
    if (!token) return;
    try {
      const res = await twiggyApi.getContext();
      setContext(res);
    } catch {
      // Ignore transient errors
    }
  }, [token]);

  const refreshCart = useCallback(async () => {
    if (!token) return;
    try {
      const res = await twiggyApi.getCart();
      setCart(res.cart);
    } catch {
      // Ignore transient errors
    }
  }, [token]);

  const stopOrderStream = useCallback((nextState: OrderStreamState = "idle") => {
    sseAbortRef.current?.abort();
    sseAbortRef.current = null;
    streamingOrderIdRef.current = null;
    setOrderStreamState(nextState);
  }, []);

  const startOrderStream = useCallback(
    (orderId: string, bearer: string, options?: { force?: boolean }) => {
      if (
        !options?.force &&
        streamingOrderIdRef.current === orderId &&
        sseAbortRef.current &&
        !sseAbortRef.current.signal.aborted
      ) {
        return;
      }

      sseAbortRef.current?.abort();
      const controller = new AbortController();
      sseAbortRef.current = controller;
      streamingOrderIdRef.current = orderId;
      setOrderStreamState("connecting");

      void streamOrderEvents(
        orderId,
        bearer,
        {
          onOrder: (updated) => {
            if (controller.signal.aborted || streamingOrderIdRef.current !== orderId) return;
            setActiveOrder(updated);
            if (isTerminalOrderStatus(updated.status)) {
              setCancelError(null);
            }
          },
          onDone: () => {
            if (controller.signal.aborted || streamingOrderIdRef.current !== orderId) return;
            streamingOrderIdRef.current = null;
            sseAbortRef.current = null;
            setOrderStreamState("closed");
          },
          onError: () => {
            if (controller.signal.aborted || streamingOrderIdRef.current !== orderId) return;
            streamingOrderIdRef.current = null;
            sseAbortRef.current = null;
            setOrderStreamState("error");
          },
          onConnectionStateChange: (state) => {
            if (controller.signal.aborted || streamingOrderIdRef.current !== orderId) return;
            setOrderStreamState(state);
          },
        },
        controller.signal,
      );
    },
    [],
  );

  const refreshOrders = useCallback(async () => {
    if (!token) return;
    try {
      const res = await twiggyApi.listOrders();
      const preferred = pickPreferredOrder(res.orders);
      setActiveOrder(preferred);
      if (preferred && !isTerminalOrderStatus(preferred.status)) {
        startOrderStream(preferred.id, token);
      } else {
        stopOrderStream(preferred ? "closed" : "idle");
      }
    } catch {
      // Ignore transient errors
    }
  }, [token, startOrderStream, stopOrderStream]);

  const handleRetryOrderStream = useCallback(() => {
    if (!token || !activeOrder || isTerminalOrderStatus(activeOrder.status)) return;
    startOrderStream(activeOrder.id, token, { force: true });
  }, [token, activeOrder, startOrderStream]);

  const releaseActiveAudio = useCallback(() => {
    const audio = activeAudioRef.current;
    activeAudioRef.current = null;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    }
    const url = activeAudioUrlRef.current;
    activeAudioUrlRef.current = null;
    if (url) {
      URL.revokeObjectURL(url);
    }
  }, []);

  const stopSpeaking = useCallback(() => {
    speechSessionRef.current += 1;
    ttsAbortRef.current?.abort();
    ttsAbortRef.current = null;
    releaseActiveAudio();
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
  }, [releaseActiveAudio]);

  const speakWithBrowserTts = useCallback(
    (cleaned: string, lang: VoiceLang, sessionId: number) => {
      if (typeof window === "undefined" || !("speechSynthesis" in window)) {
        setIsSpeaking(false);
        return;
      }
      const chunks = splitTextForSpeech(cleaned);
      if (chunks.length === 0) {
        setIsSpeaking(false);
        return;
      }

      window.speechSynthesis.cancel();
      const voice = pickSpeechVoice(lang);
      setIsSpeaking(true);

      const speakChunk = (index: number) => {
        if (speechSessionRef.current !== sessionId) return;
        const chunk = chunks[index];
        if (!chunk) {
          setIsSpeaking(false);
          return;
        }
        const utter = new SpeechSynthesisUtterance(chunk);
        utter.lang = lang;
        if (voice) utter.voice = voice;
        utter.onend = () => {
          if (speechSessionRef.current !== sessionId) return;
          if (index + 1 < chunks.length) {
            speakChunk(index + 1);
          } else {
            setIsSpeaking(false);
          }
        };
        utter.onerror = () => {
          if (speechSessionRef.current !== sessionId) return;
          setIsSpeaking(false);
        };
        window.speechSynthesis.speak(utter);
      };

      speakChunk(0);
    },
    [],
  );

  const speakText = useCallback(
    async (rawText: string, lang: VoiceLang) => {
      const cleaned = formatTextForSpeech(rawText);
      if (!cleaned) return;

      const sessionId = speechSessionRef.current + 1;
      speechSessionRef.current = sessionId;
      ttsAbortRef.current?.abort();
      ttsAbortRef.current = null;
      releaseActiveAudio();
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }

      const bearer = getStoredToken();
      if (!bearer || preferBrowserTtsRef.current) {
        speakWithBrowserTts(cleaned, lang, sessionId);
        return;
      }

      const controller = new AbortController();
      ttsAbortRef.current = controller;
      setIsSpeaking(true);

      try {
        const res = await fetch("/api/speech/tts", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${bearer}`,
          },
          body: JSON.stringify({ text: cleaned, lang }),
          signal: controller.signal,
        });

        if (speechSessionRef.current !== sessionId) return;

        if (!res.ok) {
          if (res.status === 503) {
            const payload = (await res.json().catch(() => ({}))) as { code?: string };
            if (payload.code === "SPEECH_NOT_CONFIGURED") {
              preferBrowserTtsRef.current = true;
            }
          }
          speakWithBrowserTts(cleaned, lang, sessionId);
          return;
        }

        const audioBlob = await res.blob();
        if (speechSessionRef.current !== sessionId) return;

        const objectUrl = URL.createObjectURL(audioBlob);
        const audio = new Audio(objectUrl);
        activeAudioUrlRef.current = objectUrl;
        activeAudioRef.current = audio;

        audio.onended = () => {
          if (speechSessionRef.current !== sessionId) return;
          releaseActiveAudio();
          setIsSpeaking(false);
        };
        audio.onerror = () => {
          if (speechSessionRef.current !== sessionId) return;
          releaseActiveAudio();
          speakWithBrowserTts(cleaned, lang, sessionId);
        };

        await audio.play();
      } catch (err) {
        if ((err instanceof Error && err.name === "AbortError") || speechSessionRef.current !== sessionId) {
          return;
        }
        releaseActiveAudio();
        speakWithBrowserTts(cleaned, lang, sessionId);
      } finally {
        if (ttsAbortRef.current === controller) {
          ttsAbortRef.current = null;
        }
      }
    },
    [releaseActiveAudio, speakWithBrowserTts],
  );

  useEffect(() => {
    return () => {
      sseAbortRef.current?.abort();
      stopSpeaking();
    };
  }, [stopSpeaking]);

  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: "/api/chat",
        headers: () => {
          const t = getStoredToken();
          return t ? { Authorization: `Bearer ${t}` } : ({} as Record<string, string>);
        },
        body: { conversationId },
      }),
    [conversationId],
  );

  const { messages, setMessages, sendMessage, status, stop, error } = useChat({
    id: conversationId,
    transport,
    onFinish: ({ message }) => {
      void refreshCart();
      void refreshOrders();
      const orderMutated = message.parts.some(
        (p) => isToolUIPart(p) && ["place_order", "cancel_order"].includes(getToolName(p)),
      );
      if (orderMutated) {
        void refreshContext();
      }
      const shouldSpeak = replyInSpeechRef.current;
      replyInSpeechRef.current = false;
      if (shouldSpeak && message.id !== lastSpokenIdRef.current) {
        const text = message.parts
          .filter((p): p is { type: "text"; text: string } => p.type === "text")
          .map((p) => p.text)
          .join(" ")
          .trim();
        if (text) {
          lastSpokenIdRef.current = message.id;
          void speakText(text, DEFAULT_VOICE_LANG);
        }
      }
    },
  });

  // Initial hydration of profile, cart, orders, context, and persisted chat history
  useEffect(() => {
    if (!token || hydratedHistory) return;
    let cancelled = false;

    async function hydrate() {
      try {
        setHydrateError(null);
        const [profRes, ctxRes, histRes] = await Promise.all([
          twiggyApi.getProfile(),
          twiggyApi.getContext().catch(() => null),
          twiggyApi.getChatHistory().catch(() => null),
        ]);
        if (cancelled) return;
        setProfile(profRes.user);
        if (ctxRes) setContext(ctxRes);
        if (histRes && histRes.conversation_id && histRes.messages.length > 0) {
          setConversationId(histRes.conversation_id);
          const traceMap: Record<string, ToolTraceDTO[]> = {};
          const uiMsgs: UIMessage[] = histRes.messages.map((m) => {
            if (m.tool_traces && m.tool_traces.length > 0) {
              traceMap[m.id] = m.tool_traces;
            }
            return {
              id: m.id,
              role: m.role === "assistant" ? "assistant" : "user",
              parts: [{ type: "text", text: m.content }],
            };
          });
          setHistoricalTraces(traceMap);
          setMessages(uiMsgs);
        }
        await Promise.all([refreshCart(), refreshOrders()]);
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) {
          setStoredToken(null);
          router.replace("/login");
          return;
        }
        setHydrateError(
          err instanceof Error
            ? err.message
            : "Could not reach Twiggy API. Please retry.",
        );
      } finally {
        if (!cancelled) setHydratedHistory(true);
      }
    }

    void hydrate();
    return () => {
      cancelled = true;
    };
  }, [token, hydratedHistory, refreshCart, refreshOrders, router, setMessages]);

  // Refetch cart and start live order stream immediately when tool invocations finish mid-stream
  useEffect(() => {
    if (status === "streaming") {
      const last = messages[messages.length - 1];
      if (last?.role === "assistant") {
        let completedTools = 0;
        let placedOrder: OrderDTO | null = null;
        for (const p of last.parts) {
          if (isToolUIPart(p) && p.state === "output-available") {
            completedTools += 1;
            if (getToolName(p) === "place_order") {
              const info = parseToolOutput(p.output);
              if (
                !info.isError &&
                info.parsed &&
                typeof info.parsed === "object" &&
                (info.parsed as Record<string, unknown>).ok === true &&
                isOrderDTO((info.parsed as Record<string, unknown>).order)
              ) {
                placedOrder = (info.parsed as Record<string, unknown>).order as OrderDTO;
              }
            }
          }
        }
        // This effect runs on every streamed token, so only refetch when another tool has finished.
        const toolProgress = `${last.id}:${completedTools}`;
        if (completedTools > 0 && cartRefreshedForRef.current !== toolProgress) {
          cartRefreshedForRef.current = toolProgress;
          void refreshCart();
        }
        if (placedOrder && token && streamingOrderIdRef.current !== placedOrder.id) {
          const placed = placedOrder;
          setCancelError(null);
          setActiveOrder((prev) => (prev?.id === placed.id ? prev : placed));
          if (!isTerminalOrderStatus(placed.status)) {
            startOrderStream(placed.id, token);
          }
        }
      }
    }
  }, [messages, status, token, refreshCart, startOrderStream]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, status]);

  useEffect(() => {
    inputRef.current = input;
  }, [input]);

  const isStreaming = status === "submitted" || status === "streaming";

  const primeSpeechSynthesis = useCallback(() => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      // Prime speech synthesis inside a user gesture for mobile/Safari autoplay policies
      const unlock = new SpeechSynthesisUtterance("");
      unlock.volume = 0;
      window.speechSynthesis.speak(unlock);
      window.speechSynthesis.cancel();
    }
  }, []);

  const sendVoiceMessage = useCallback(
    async (content: string) => {
      const trimmed = content.trim();
      if (!trimmed || isStreaming) return;
      usedVoiceForInputRef.current = false;
      replyInSpeechRef.current = true;
      stopSpeaking();
      primeSpeechSynthesis();
      setInput("");
      await sendMessage({ text: trimmed });
    },
    [isStreaming, primeSpeechSynthesis, sendMessage, stopSpeaking],
  );

  const voice = useVoiceInput({
    onTranscript: (text, { autoSend }) => {
      const existing = inputRef.current.trim();
      const combined = existing ? `${existing} ${text}` : text;
      if (autoSend) {
        void sendVoiceMessage(combined);
      } else {
        usedVoiceForInputRef.current = true;
        setInput(combined);
      }
    },
    lang: DEFAULT_VOICE_LANG,
    disabled: isStreaming,
    onStartListening: stopSpeaking,
    onBeforeSendVoice: primeSpeechSynthesis,
  });

  const handleSend = async (textOverride?: string) => {
    const content = (textOverride ?? input).trim();
    if (!content || isStreaming) return;
    const shouldSpeakReply = !textOverride && usedVoiceForInputRef.current;
    usedVoiceForInputRef.current = false;
    replyInSpeechRef.current = shouldSpeakReply;
    stopSpeaking();
    if (shouldSpeakReply) {
      primeSpeechSynthesis();
    }
    setInput("");
    await sendMessage({ text: content });
  };

  const handleNewChat = async () => {
    stop();
    stopSpeaking();
    usedVoiceForInputRef.current = false;
    replyInSpeechRef.current = false;
    lastSpokenIdRef.current = "";
    setCancelError(null);
    await twiggyApi.clearChatHistory().catch(() => undefined);
    setHistoricalTraces({});
    setDismissedPreviews(new Set());
    setConversationId(crypto.randomUUID());
    setMessages([]);
  };

  const handleLogout = () => {
    stopSpeaking();
    usedVoiceForInputRef.current = false;
    replyInSpeechRef.current = false;
    setCancelError(null);
    stopOrderStream("idle");
    setActiveOrder(null);
    setStoredToken(null);
    router.replace("/login");
  };

  const handleSaveProfile = async (updates: {
    name: string;
    city: string;
    address_text: string;
    diet: Diet;
    allergens: AllergenKey[];
    default_budget: number;
  }) => {
    try {
      const res = await twiggyApi.updateProfile(updates);
      setProfile(res.user);
      await refreshCart();
      twiggyApi.getContext().then(setContext).catch(() => undefined);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setStoredToken(null);
        router.replace("/login");
      }
      throw err;
    }
  };

  const handleRemoveCartItem = async (cartItemId: string) => {
    const res = await twiggyApi.removeCartItem(cartItemId);
    setCart(res.cart);
  };

  const handleClearCart = async () => {
    const res = await twiggyApi.clearCart();
    setCart(res.cart);
  };

  const handleStartGroupOrder = async () => {
    const res = await twiggyApi.createShareToken();
    await refreshCart();
    return res.share_token;
  };

  const handleRevokeShare = async () => {
    await twiggyApi.revokeShareToken();
    await refreshCart();
  };

  const handleCancelOrder = async (orderId: string) => {
    setCancellingOrder(true);
    setCancelError(null);
    try {
      const res = await twiggyApi.cancelOrder(orderId, "Cancelled by user from tracker");
      setActiveOrder(res.order);
      stopOrderStream("closed");
      void refreshContext();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        stopOrderStream("idle");
        setStoredToken(null);
        router.replace("/login");
        return;
      }
      setCancelError(
        err instanceof Error ? err.message : "Could not cancel order. Please try again.",
      );
      if (err instanceof ApiError && err.code === "ORDER_CANNOT_BE_CANCELLED") {
        void refreshOrders();
      }
    } finally {
      setCancellingOrder(false);
    }
  };

  const handleConfirmPreview = async (
    preview: OrderPreviewPayload,
    confirmHighValue: boolean,
  ) => {
    setDismissedPreviews((prev) => new Set(prev).add(preview.confirmation_id));
    const msg = confirmHighValue
      ? `Yes, I explicitly confirm placing this high-value order (confirmation_id: ${preview.confirmation_id}, confirm_high_value: true).`
      : `Yes, please confirm and place the order (confirmation_id: ${preview.confirmation_id}).`;
    await handleSend(msg);
  };

  const handleCancelPreview = (previewId: string) => {
    setDismissedPreviews((prev) => new Set(prev).add(previewId));
    void handleSend("Cancel that order preview for now — I want to edit my cart.");
  };

  if (!authChecked || !profile) {
    if (hydrateError) {
      return (
        <main className="flex min-h-screen items-center justify-center bg-canvas px-4">
          <div className="w-full max-w-sm rounded-2xl border border-[#e7e0d6] bg-white p-6 text-center shadow-[0_8px_30px_rgba(28,25,23,0.06)]">
            <h1 className="font-serif text-xl font-medium text-[#1c1917]">
              Unable to load your profile
            </h1>
            <p className="mt-2 text-xs text-[#57534e]">{hydrateError}</p>
            <div className="mt-4 flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setHydrateError(null);
                  setHydratedHistory(false);
                }}
                className="rounded-lg bg-[#c2410c] px-4 py-2 text-xs font-semibold text-white hover:bg-[#9a3412]"
              >
                Retry
              </button>
              <button
                type="button"
                onClick={handleLogout}
                className="rounded-lg border border-[#d6ccc0] bg-white px-4 py-2 text-xs font-medium text-[#57534e] hover:bg-[#faf7f2]"
              >
                Sign out
              </button>
            </div>
          </div>
        </main>
      );
    }
    return (
      <main className="flex min-h-screen items-center justify-center bg-canvas">
        <p className="text-sm text-[#57534e]">Loading Twiggy…</p>
      </main>
    );
  }

  const cartItemCount = cart?.items.reduce((sum, i) => sum + i.quantity, 0) ?? 0;

  const reorderableFavorite = context?.preferences?.top_restaurants.find(
    (r) => r.matches_user_city && r.usual_reorderable,
  );
  const starterPrompts = reorderableFavorite
    ? [
        `Order my usual from ${reorderableFavorite.restaurant_name}`,
        ...STARTER_PROMPTS.slice(0, 3),
      ]
    : STARTER_PROMPTS;
  const hasActiveOrder = Boolean(activeOrder && !isTerminalOrderStatus(activeOrder.status));

  // Anchor the single live-updating OrderTracker card inside the chat to the message that placed activeOrder.
  // If activeOrder is still in transit and wasn't placed in this chat (e.g. after New Chat), pin it at the bottom.
  let anchoredChatOrderMessageId: string | null = null;
  if (activeOrder) {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const msg = messages[i];
      if (!msg || msg.role !== "assistant") continue;
      let matched = false;
      for (const part of msg.parts) {
        if (
          isToolUIPart(part) &&
          getToolName(part) === "place_order" &&
          part.state === "output-available"
        ) {
          const info = parseToolOutput(part.output);
          if (
            !info.isError &&
            info.parsed &&
            typeof info.parsed === "object" &&
            (info.parsed as Record<string, unknown>).ok === true &&
            isOrderDTO((info.parsed as Record<string, unknown>).order) &&
            ((info.parsed as Record<string, unknown>).order as OrderDTO).id === activeOrder.id
          ) {
            matched = true;
            break;
          }
        }
      }
      if (!matched) {
        const histOrder = extractPlacedOrderFromTraces(historicalTraces[msg.id] ?? []);
        if (histOrder?.id === activeOrder.id) {
          matched = true;
        }
      }
      if (matched) {
        anchoredChatOrderMessageId = msg.id;
        break;
      }
    }
  }
  // Only the newest preview can still be ordered, and none once it is placed or the cart changes.
  const openPreviewId = readPendingCheckout(
    messages.flatMap((msg) => {
      const live = msg.parts.flatMap((part) =>
        isToolUIPart(part) && part.state === "output-available"
          ? [{ toolName: getToolName(part), args: part.input, result: parseToolOutput(part.output).parsed }]
          : [],
      );
      return live.length > 0
        ? live
        : (historicalTraces[msg.id] ?? []).map((t) => ({
            toolName: t.toolName,
            args: t.args,
            result: t.rawResult,
          }));
    }),
  ).confirmationId;
  const showPinnedActiveOrderInChat = Boolean(
    hasActiveOrder && !anchoredChatOrderMessageId,
  );

  return (
    <div className="flex h-screen flex-col bg-canvas">
      {/* Top Bar */}
      <header className="shrink-0 border-b border-[#e7e0d6] bg-white px-4 py-2.5 sm:px-6">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#c2410c] text-white">
              <UtensilsCrossed className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-serif text-lg font-medium tracking-tight text-[#1c1917]">
                  Twiggy
                </span>
                <span className="hidden rounded-full bg-[#fff1e6] px-2 py-0.5 text-[10px] font-semibold text-[#c2410c] sm:inline">
                  Genie
                </span>
              </div>
            </div>

            {context?.weather && (
              <div className="hidden items-center gap-1.5 rounded-full border border-[#e7e0d6] bg-[#faf7f2] px-2.5 py-1 text-[11px] text-[#57534e] md:flex">
                {context.weather.is_rainy ? (
                  <CloudRain className="h-3.5 w-3.5 text-[#c2410c]" />
                ) : (
                  <Sun className="h-3.5 w-3.5 text-[#c2410c]" />
                )}
                <span className="font-medium text-[#1c1917]">{context.weather.city}</span>
                <span className="tabular-nums">{context.weather.temperature_c}°C</span>
                <span className="text-[#78716c]">· {context.ist_time.label}</span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#d6ccc0] bg-[#faf7f2] px-2.5 py-1.5 text-xs font-medium text-[#1c1917] hover:bg-[#f3ede4]"
            >
              <UserCircle2 className="h-3.5 w-3.5 text-[#c2410c]" />
              <span className="hidden sm:inline">{profile.city} ·</span>
              <span>{formatDietLabel(profile.diet)}</span>
              <span className="hidden tabular-nums text-[#57534e] sm:inline">
                · ₹{profile.default_budget}
              </span>
              {profile.allergens.length > 0 && (
                <span className="rounded bg-[#fef2f2] px-1.5 py-0.5 text-[10px] font-semibold text-[#b91c1c]">
                  {profile.allergens.length} blocked
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={handleNewChat}
              className="inline-flex items-center gap-1 rounded-lg border border-[#d6ccc0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#57534e] hover:bg-[#faf7f2]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">New Chat</span>
            </button>

            <button
              type="button"
              onClick={() => setMobileRailOpen((prev) => !prev)}
              className="relative inline-flex items-center justify-center rounded-lg border border-[#d6ccc0] bg-white p-1.5 text-[#1c1917] lg:hidden"
              aria-label="Toggle cart and order panel"
            >
              <ShoppingBag className="h-4 w-4" />
              {cartItemCount > 0 ? (
                <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#c2410c] px-1 text-[9px] font-bold text-white">
                  {cartItemCount}
                </span>
              ) : hasActiveOrder ? (
                <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-[#c2410c] ring-2 ring-white animate-pulse" />
              ) : null}
            </button>

            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center justify-center rounded-lg border border-[#d6ccc0] bg-white p-1.5 text-[#57534e] hover:bg-[#fef2f2] hover:text-[#b91c1c]"
              title="Sign out"
              aria-label="Sign out"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="mx-auto flex w-full max-w-[1440px] flex-1 min-h-0">
        {/* Left: Chat Stream */}
        <section className="flex flex-1 flex-col min-w-0">
          <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
            <div className="mx-auto max-w-2xl space-y-5">
              {messages.length === 0 ? (
                <div className="py-12">
                  <h1 className="font-serif text-3xl font-medium tracking-tight text-[#1c1917] sm:text-4xl">
                    What are you craving, {profile.name.split(" ")[0]}?
                  </h1>
                  <p className="mt-2 max-w-[60ch] text-sm text-[#57534e]">
                    Ask in English or Hinglish. Genie checks your{" "}
                    <strong className="font-semibold text-[#1c1917]">{formatDietLabel(profile.diet)}</strong>{" "}
                    diet, city ({profile.city}), open restaurants, and allergens in code on every
                    order step.
                  </p>
                  <div className="mt-6 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {starterPrompts.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => handleSend(prompt)}
                        className="rounded-xl border border-[#e7e0d6] bg-white px-4 py-3 text-left text-xs font-medium text-[#1c1917] transition-colors hover:border-[#c2410c] hover:bg-[#fff1e6]/40"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((msg) => {
                  const isUser = msg.role === "user";
                  const histTraces = historicalTraces[msg.id] ?? [];
                  const previewPayloads: OrderPreviewPayload[] = [];
                  const liveTraces: ToolTraceDTO[] = [];

                  for (const part of msg.parts) {
                    if (!isToolUIPart(part) || part.state !== "output-available") continue;
                    const toolName = getToolName(part);
                    const info = parseToolOutput(part.output);
                    liveTraces.push({
                      id: part.toolCallId,
                      toolName,
                      args: (part.input && typeof part.input === "object"
                        ? part.input
                        : {}) as Record<string, unknown>,
                      resultSummary: info.summary,
                      isError: info.isError,
                      latencyMs: 0,
                      rawResult: info.parsed,
                    });
                    if (toolName === "preview_order" && isOrderPreviewPayload(info.parsed)) {
                      previewPayloads.push(info.parsed);
                    }
                  }

                  // After a page refresh the reply only has its saved traces
                  if (liveTraces.length === 0) {
                    for (const { rawResult } of histTraces) {
                      if (isOrderPreviewPayload(rawResult) && Date.parse(rawResult.expires_at) > Date.now()) {
                        previewPayloads.push(rawResult);
                      }
                    }
                  }

                  const textContent = msg.parts
                    .filter((p): p is { type: "text"; text: string } => p.type === "text")
                    .map((p) => p.text)
                    .join("\n")
                    .trim();

                  const tracesToRender = liveTraces.length > 0 ? liveTraces : histTraces;

                  return (
                    <div
                      key={msg.id}
                      className={`animate-appear flex flex-col gap-2 ${
                        isUser ? "items-end" : "items-start"
                      }`}
                    >
                      {!isUser && tracesToRender.length > 0 && (
                        <div className="w-full max-w-[92%] space-y-1.5">
                          {tracesToRender.map((trace, i) => (
                            <ToolTraceCard
                              key={trace.id ?? `${msg.id}-tr-${i}`}
                              trace={trace}
                            />
                          ))}
                        </div>
                      )}

                      {textContent && (
                        <div
                          className={`max-w-[88%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                            isUser
                              ? "whitespace-pre-wrap bg-[#1c1917] text-[#faf7f2]"
                              : "border border-[#e7e0d6] bg-white text-[#1c1917]"
                          }`}
                        >
                          {isUser ? textContent : <ChatMarkdown content={textContent} />}
                        </div>
                      )}

                      {!isUser &&
                        previewPayloads.map((preview) =>
                          preview.confirmation_id !== openPreviewId ||
                          dismissedPreviews.has(preview.confirmation_id) ? null : (
                            <div key={preview.confirmation_id} className="w-full max-w-md">
                              <OrderPreviewCard
                                preview={preview}
                                disabled={isStreaming}
                                onConfirm={handleConfirmPreview}
                                onCancel={() => handleCancelPreview(preview.confirmation_id)}
                              />
                            </div>
                          ),
                        )}

                      {!isUser &&
                        activeOrder &&
                        anchoredChatOrderMessageId === msg.id && (
                          <div className="w-full max-w-md">
                            <OrderTracker
                              order={activeOrder}
                              variant="chat"
                              connectionState={orderStreamState}
                              cancelling={cancellingOrder}
                              cancelError={cancelError}
                              onCancelOrder={handleCancelOrder}
                              onRetryStream={handleRetryOrderStream}
                            />
                          </div>
                        )}
                    </div>
                  );
                })
              )}

              {showPinnedActiveOrderInChat && activeOrder && (
                <div className="flex flex-col items-start">
                  <div className="w-full max-w-md">
                    <OrderTracker
                      order={activeOrder}
                      variant="chat"
                      connectionState={orderStreamState}
                      cancelling={cancellingOrder}
                      cancelError={cancelError}
                      onCancelOrder={handleCancelOrder}
                      onRetryStream={handleRetryOrderStream}
                    />
                  </div>
                </div>
              )}

              {error && (
                <div className="rounded-xl border border-[#fecaca] bg-[#fef2f2] px-4 py-3 text-xs text-[#b91c1c]">
                  {error.message || "Something went wrong while contacting Genie."}
                </div>
              )}

              {status === "submitted" && (
                <p className="text-xs text-[#78716c]">Genie is checking restaurants…</p>
              )}

              <div ref={scrollEndRef} />
            </div>
          </div>

          {/* Composer */}
          <div className="shrink-0 border-t border-[#e7e0d6] bg-white px-4 py-3 sm:px-8">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSend();
              }}
              className="mx-auto flex max-w-2xl flex-col gap-2"
            >
              <div className="flex items-end gap-2">
                <div className="flex flex-1 items-center rounded-xl border border-[#d6ccc0] bg-[#faf7f2] pr-1.5 has-[textarea:focus]:outline-2 has-[textarea:focus]:outline-offset-2 has-[textarea:focus]:outline-[#c2410c]">
                  <textarea
                    rows={1}
                    value={input}
                    onChange={(e) => {
                      const nextVal = e.target.value;
                      if (!nextVal.trim()) {
                        usedVoiceForInputRef.current = false;
                      }
                      setInput(nextVal);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        void handleSend();
                      }
                    }}
                    placeholder="Ask Genie in English or Hinglish…"
                    className={`max-h-32 min-w-0 flex-1 resize-none bg-transparent py-2.5 pl-3.5 pr-2 text-sm text-[#1c1917] placeholder:text-[#78716c] focus:outline-none ${
                      voice.listening ? "hidden" : ""
                    }`}
                  />
                  {voice.listening && <VoiceWaveform stream={voice.mediaStream} />}
                  <VoiceMicButton
                    voice={voice}
                    lang={DEFAULT_VOICE_LANG}
                    disabled={isStreaming}
                    variant="inline"
                  />
                </div>
                {isStreaming ? (
                  <button
                    type="button"
                    onClick={() => {
                      replyInSpeechRef.current = false;
                      stopSpeaking();
                      stop();
                    }}
                    className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#1c1917] text-white hover:bg-[#44403c]"
                    aria-label="Stop generating"
                  >
                    <Square className="h-4 w-4" />
                  </button>
                ) : !voice.listening ? (
                  <button
                    type="submit"
                    disabled={!input.trim() || voice.transcribing}
                    className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#c2410c] text-white transition-colors hover:bg-[#9a3412] disabled:opacity-40"
                    aria-label="Send message"
                  >
                    <Send className="h-4 w-4" />
                  </button>
                ) : null}
              </div>
              <div className="flex min-h-[16px] items-center justify-between gap-2">
                <VoiceStatus
                  voice={voice}
                  isSpeaking={isSpeaking}
                  onStopSpeaking={stopSpeaking}
                />
                <span className="ml-auto hidden text-[11px] text-[#78716c] sm:inline">
                  {isStreaming ? "Stop response" : "Enter to send"}
                </span>
              </div>
            </form>
          </div>
        </section>

        {/* Right Rail: Cart + Order Tracker (Desktop) */}
        <aside className="hidden w-[340px] shrink-0 overflow-y-auto border-l border-[#e7e0d6] bg-[#faf7f2] p-4 space-y-4 lg:block">
          <CartPanel
            cart={cart}
            profile={profile}
            onRemoveItem={handleRemoveCartItem}
            onClearCart={handleClearCart}
            onStartGroupOrder={handleStartGroupOrder}
            onRevokeShare={handleRevokeShare}
            onRequestPreview={() =>
              void handleSend("Please preview my current order so I can confirm it.")
            }
          />
          <OrderTracker
            order={activeOrder}
            connectionState={orderStreamState}
            cancelling={cancellingOrder}
            cancelError={cancelError}
            onCancelOrder={handleCancelOrder}
            onRetryStream={handleRetryOrderStream}
          />
        </aside>
      </div>

      {/* Mobile Rail Overlay */}
      {mobileRailOpen && (
        <div className="fixed inset-0 z-40 flex justify-end bg-[#1c1917]/30 lg:hidden">
          <div className="flex h-full w-full max-w-sm flex-col bg-[#faf7f2] border-l border-[#e7e0d6]">
            <div className="flex items-center justify-between border-b border-[#e7e0d6] bg-white px-4 py-3">
              <span className="text-sm font-semibold text-[#1c1917]">Cart &amp; Order</span>
              <button
                type="button"
                onClick={() => setMobileRailOpen(false)}
                className="rounded-lg p-1 text-[#78716c] hover:bg-[#faf7f2]"
                aria-label="Close cart drawer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              <CartPanel
                cart={cart}
                profile={profile}
                onRemoveItem={handleRemoveCartItem}
                onClearCart={handleClearCart}
                onStartGroupOrder={handleStartGroupOrder}
                onRevokeShare={handleRevokeShare}
                onRequestPreview={() => {
                  setMobileRailOpen(false);
                  void handleSend("Please preview my current order so I can confirm it.");
                }}
              />
              <OrderTracker
                order={activeOrder}
                connectionState={orderStreamState}
                cancelling={cancellingOrder}
                cancelError={cancelError}
                onCancelOrder={handleCancelOrder}
                onRetryStream={handleRetryOrderStream}
              />
            </div>
          </div>
        </div>
      )}

      <ProfileDrawer
        open={drawerOpen}
        profile={profile}
        onClose={() => setDrawerOpen(false)}
        onSave={handleSaveProfile}
      />
    </div>
  );
}
