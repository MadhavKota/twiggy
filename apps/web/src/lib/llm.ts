import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { APICallError } from "ai";

type ProviderLanguageModel = Omit<
  ReturnType<ReturnType<typeof createGoogleGenerativeAI>>,
  "~providerOptions"
>;
type StreamResult = Awaited<ReturnType<ProviderLanguageModel["doStream"]>>;
type StreamPart = StreamResult["stream"] extends ReadableStream<infer T> ? T : never;
type CallOptions = Parameters<ProviderLanguageModel["doStream"]>[0];

export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
export const DEFAULT_GEMINI_FALLBACK_MODELS = [
  "gemini-3.1-flash-lite",
  "gemini-3.6-flash",
  "gemini-3.8-flash",
  "gemini-4-hydrogen",
  "gemini-helium",
  "gemma-4-31b-it",
  "gemma-4-26b-a4b-it",
] as const;
const DEFAULT_MAX_ATTEMPTS = 1 + DEFAULT_GEMINI_FALLBACK_MODELS.length;
const DEFAULT_ATTEMPT_TIMEOUT_MS = 15_000;
const RETRY_BASE_DELAY_MS = 350;
const RETRY_MAX_DELAY_MS = 2_000;

export const LLM_EXHAUSTED_MESSAGE =
  "Genie is temporarily unavailable after multiple attempts. Please try again later.";

export class LlmUnavailableError extends Error {
  constructor(message = LLM_EXHAUSTED_MESSAGE, cause?: unknown) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.name = "LlmUnavailableError";
  }
}

interface ModelCandidate {
  label: string;
  provider: "google";
  modelId: string;
  model: ProviderLanguageModel;
}

export interface ResolvedChatModel {
  model: ProviderLanguageModel;
  primary: { provider: "google"; modelId: string };
  fallback: { provider: "google"; modelId: string } | null;
  fallbacks: Array<{ provider: "google"; modelId: string }>;
  hasFallback: boolean;
  maxAttempts: number;
  attemptTimeoutMs: number;
  candidates: Array<{ provider: "google"; modelId: string }>;
}

function readClampedInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const num = Number(raw?.trim());
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.min(max, Math.max(min, Math.floor(num)));
}

function readConfiguredSecret(raw: string | undefined, placeholders: string[]): string | null {
  const value = raw?.trim();
  if (!value) return null;
  if (placeholders.includes(value.toLowerCase())) return null;
  return value;
}

function createAttemptTimeoutError(label: string, timeoutMs: number): Error {
  const err = new Error(`Model ${label} timed out after ${timeoutMs}ms`);
  err.name = "TimeoutError";
  return err;
}

function createAttemptController(
  parentSignal: AbortSignal | undefined,
  label: string,
  timeoutMs: number,
): {
  signal: AbortSignal;
  didTimeout: () => boolean;
  cleanup: () => void;
} {
  const controller = new AbortController();
  let timedOut = false;

  const onParentAbort = () => {
    if (!controller.signal.aborted) {
      controller.abort(parentSignal?.reason);
    }
  };

  if (parentSignal?.aborted) {
    controller.abort(parentSignal.reason);
  } else if (parentSignal) {
    parentSignal.addEventListener("abort", onParentAbort, { once: true });
  }

  const timer = setTimeout(() => {
    if (!controller.signal.aborted) {
      timedOut = true;
      controller.abort(createAttemptTimeoutError(label, timeoutMs));
    }
  }, timeoutMs);

  const cleanup = () => {
    clearTimeout(timer);
    if (parentSignal) {
      parentSignal.removeEventListener("abort", onParentAbort);
    }
  };

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup,
  };
}

function raceWithSignal<T>(promise: PromiseLike<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(signal.reason ?? new Error("Request aborted"));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(signal.reason ?? new Error("Request aborted"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    Promise.resolve(promise).then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function summarizeError(error: unknown): string {
  if (error instanceof Error) {
    return `${error.name}: ${error.message}`.slice(0, 200);
  }
  if (typeof error === "string") return error.slice(0, 200);
  try {
    return JSON.stringify(error ?? "").slice(0, 200);
  } catch {
    return String(error).slice(0, 200);
  }
}

export function isFallbackableError(error: unknown): boolean {
  if (error instanceof Error && error.name === "TimeoutError") {
    return true;
  }

  if (APICallError.isInstance(error)) {
    const status = error.statusCode;
    if (status === 429 || status === 408 || (typeof status === "number" && status >= 500)) {
      return true;
    }
    if (error.isRetryable && (status === undefined || status >= 500 || status === 429 || status === 408)) {
      return true;
    }
  }

  const message =
    error instanceof Error
      ? `${error.name} ${error.message}`
      : typeof error === "string"
        ? error
        : JSON.stringify(error ?? "");

  return /\b(429|502|503|504|408)\b|resource_exhausted|rate[\s_-]*limit|too many requests|quota|limit[\s_-]*exceeded|daily[\s_-]*limit|exceeds|overloaded|capacity|temporarily unavailable|service unavailable|timed?\s*out|timeouterror|etimedout|econnreset|econnrefused|socket hang up|fetch failed/i.test(
    message,
  );
}

function createResilientLanguageModel(
  candidates: ModelCandidate[],
  options: {
    maxAttempts: number;
    attemptTimeoutMs: number;
    onRetry?: (info: {
      attempt: number;
      maxAttempts: number;
      from: ModelCandidate;
      to: ModelCandidate | null;
      error: unknown;
      timedOut: boolean;
      elapsedMs: number;
    }) => void;
  },
): ProviderLanguageModel {
  const primary = candidates[0]!;
  const { maxAttempts, attemptTimeoutMs, onRetry } = options;

  return {
    specificationVersion: primary.model.specificationVersion,
    provider: primary.model.provider,
    modelId: primary.model.modelId,
    supportedUrls: primary.model.supportedUrls,

    async doGenerate(callOptions: CallOptions) {
      let lastError: unknown;
      const skippedIndices = new Set<number>();

      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        if (callOptions.abortSignal?.aborted) {
          throw callOptions.abortSignal.reason ?? new Error("Request aborted");
        }

        const candidateIdx = pickNextCandidateIndex(candidates.length, attempt, skippedIndices);
        if (candidateIdx === null) break;
        const candidate = candidates[candidateIdx]!;

        const startedAt = Date.now();
        const attemptCtrl = createAttemptController(
          callOptions.abortSignal,
          candidate.label,
          attemptTimeoutMs,
        );

        try {
          const result = await raceWithSignal(
            candidate.model.doGenerate({
              ...callOptions,
              abortSignal: attemptCtrl.signal,
            }),
            attemptCtrl.signal,
          );
          attemptCtrl.cleanup();
          return result;
        } catch (error) {
          const timedOut = attemptCtrl.didTimeout();
          attemptCtrl.cleanup();
          lastError = timedOut
            ? createAttemptTimeoutError(candidate.label, attemptTimeoutMs)
            : error;

          if (callOptions.abortSignal?.aborted) {
            throw error;
          }

          const retryable = timedOut || isFallbackableError(error);
          if (!retryable) {
            skippedIndices.add(candidateIdx);
          }

          const nextIdx =
            attempt + 1 < maxAttempts
              ? pickNextCandidateIndex(candidates.length, attempt + 1, skippedIndices)
              : null;

          if (nextIdx === null) {
            if (!retryable && skippedIndices.size === candidates.length) {
              throw error;
            }
            break;
          }

          onRetry?.({
            attempt: attempt + 1,
            maxAttempts,
            from: candidate,
            to: candidates[nextIdx]!,
            error: lastError,
            timedOut,
            elapsedMs: Date.now() - startedAt,
          });

          const delayMs =
            candidates[nextIdx] === candidate
              ? Math.min(RETRY_BASE_DELAY_MS * 2 ** attempt, RETRY_MAX_DELAY_MS)
              : RETRY_BASE_DELAY_MS;
          await sleepWithAbort(delayMs, callOptions.abortSignal);
        }
      }

      throw new LlmUnavailableError(LLM_EXHAUSTED_MESSAGE, lastError);
    },

    async doStream(callOptions: CallOptions) {
      let lastError: unknown;
      const skippedIndices = new Set<number>();

      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        if (callOptions.abortSignal?.aborted) {
          throw callOptions.abortSignal.reason ?? new Error("Request aborted");
        }

        const candidateIdx = pickNextCandidateIndex(candidates.length, attempt, skippedIndices);
        if (candidateIdx === null) break;
        const candidate = candidates[candidateIdx]!;

        const startedAt = Date.now();
        const attemptCtrl = createAttemptController(
          callOptions.abortSignal,
          candidate.label,
          attemptTimeoutMs,
        );

        let result: StreamResult;
        try {
          result = await raceWithSignal(
            candidate.model.doStream({
              ...callOptions,
              abortSignal: attemptCtrl.signal,
            }),
            attemptCtrl.signal,
          );
        } catch (error) {
          const timedOut = attemptCtrl.didTimeout();
          attemptCtrl.cleanup();
          lastError = timedOut
            ? createAttemptTimeoutError(candidate.label, attemptTimeoutMs)
            : error;

          if (callOptions.abortSignal?.aborted) {
            throw error;
          }

          const retryable = timedOut || isFallbackableError(error);
          if (!retryable) {
            skippedIndices.add(candidateIdx);
          }

          const nextIdx =
            attempt + 1 < maxAttempts
              ? pickNextCandidateIndex(candidates.length, attempt + 1, skippedIndices)
              : null;

          if (nextIdx === null) {
            if (!retryable && skippedIndices.size === candidates.length) {
              throw error;
            }
            break;
          }

          onRetry?.({
            attempt: attempt + 1,
            maxAttempts,
            from: candidate,
            to: candidates[nextIdx]!,
            error: lastError,
            timedOut,
            elapsedMs: Date.now() - startedAt,
          });

          const delayMs =
            candidates[nextIdx] === candidate
              ? Math.min(RETRY_BASE_DELAY_MS * 2 ** attempt, RETRY_MAX_DELAY_MS)
              : RETRY_BASE_DELAY_MS;
          await sleepWithAbort(delayMs, callOptions.abortSignal);
          continue;
        }

        const reader = result.stream.getReader();
        const buffered: StreamPart[] = [];
        let shouldRetry = false;
        let retryableError = true;
        let timedOutBeforeFirstChunk = false;
        let firstCommittedChunk: { done: true } | { done: false; value: StreamPart } | null = null;

        try {
          while (true) {
            const read = await raceWithSignal(reader.read(), attemptCtrl.signal);
            if (read.done) {
              firstCommittedChunk = { done: true };
              break;
            }
            const part = read.value;
            if (part.type === "stream-start" || part.type === "raw") {
              buffered.push(part);
              continue;
            }
            if (part.type === "error" && !callOptions.abortSignal?.aborted) {
              lastError = part.error;
              retryableError = isFallbackableError(part.error);
              shouldRetry = true;
              break;
            }
            firstCommittedChunk = { done: false, value: part };
            break;
          }
        } catch (error) {
          timedOutBeforeFirstChunk = attemptCtrl.didTimeout();
          if (callOptions.abortSignal?.aborted) {
            attemptCtrl.cleanup();
            await reader.cancel().catch(() => undefined);
            throw error;
          }
          lastError = timedOutBeforeFirstChunk
            ? createAttemptTimeoutError(candidate.label, attemptTimeoutMs)
            : error;
          retryableError = timedOutBeforeFirstChunk || isFallbackableError(error);
          shouldRetry = true;
        }

        if (shouldRetry) {
          attemptCtrl.cleanup();
          await reader.cancel().catch(() => undefined);

          if (!retryableError) {
            skippedIndices.add(candidateIdx);
          }

          const nextIdx =
            attempt + 1 < maxAttempts
              ? pickNextCandidateIndex(candidates.length, attempt + 1, skippedIndices)
              : null;

          if (nextIdx === null) {
            if (!retryableError && skippedIndices.size === candidates.length) {
              throw lastError;
            }
            break;
          }

          onRetry?.({
            attempt: attempt + 1,
            maxAttempts,
            from: candidate,
            to: candidates[nextIdx]!,
            error: lastError,
            timedOut: timedOutBeforeFirstChunk,
            elapsedMs: Date.now() - startedAt,
          });

          const delayMs =
            candidates[nextIdx] === candidate
              ? Math.min(RETRY_BASE_DELAY_MS * 2 ** attempt, RETRY_MAX_DELAY_MS)
              : RETRY_BASE_DELAY_MS;
          await sleepWithAbort(delayMs, callOptions.abortSignal);
          continue;
        }

        // First meaningful chunk arrived — stop the per-attempt timeout timer.
        attemptCtrl.cleanup();

        const wrappedStream = new ReadableStream<StreamPart>({
          start(controller) {
            for (const part of buffered) {
              controller.enqueue(part);
            }
            if (firstCommittedChunk && !firstCommittedChunk.done) {
              controller.enqueue(firstCommittedChunk.value);
            } else if (firstCommittedChunk?.done) {
              controller.close();
            }
          },
          async pull(controller) {
            if (firstCommittedChunk?.done) return;
            try {
              const read = await reader.read();
              if (read.done) {
                controller.close();
                return;
              }
              controller.enqueue(read.value);
            } catch (error) {
              controller.error(error);
            }
          },
          async cancel(reason) {
            await reader.cancel(reason).catch(() => undefined);
          },
        });

        return {
          ...result,
          stream: wrappedStream,
        };
      }

      throw new LlmUnavailableError(LLM_EXHAUSTED_MESSAGE, lastError);
    },
  };
}

function pickNextCandidateIndex(
  count: number,
  startAttempt: number,
  skipped: Set<number>,
): number | null {
  for (let offset = 0; offset < count; offset++) {
    const idx = (startAttempt + offset) % count;
    if (!skipped.has(idx)) return idx;
  }
  return null;
}

function parseFallbackModels(raw: string | undefined): string[] {
  const trimmed = raw?.trim();
  if (!trimmed) {
    return [...DEFAULT_GEMINI_FALLBACK_MODELS];
  }
  return trimmed
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
}

export function resolveChatModel(): ResolvedChatModel | null {
  const googleApiKey = readConfiguredSecret(process.env.GOOGLE_GENERATIVE_AI_API_KEY, [
    "your-gemini-api-key",
    "your-google-api-key",
  ]);
  if (!googleApiKey) {
    return null;
  }

  const primaryModelId = process.env.LLM_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const fallbackModelIds = parseFallbackModels(process.env.LLM_FALLBACK_MODELS);

  const orderedModelIds: string[] = [];
  const seen = new Set<string>();
  for (const id of [primaryModelId, ...fallbackModelIds]) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    orderedModelIds.push(id);
  }

  const google = createGoogleGenerativeAI({ apiKey: googleApiKey });
  const candidates: ModelCandidate[] = orderedModelIds.map((modelId) => ({
    label: `google/${modelId}`,
    provider: "google",
    modelId,
    model: google(modelId),
  }));

  if (candidates.length === 0) {
    return null;
  }

  const primary = candidates[0]!;
  const fallbacks = candidates.slice(1).map(({ provider, modelId }) => ({ provider, modelId }));
  const fallback = fallbacks[0] ?? null;
  const maxAttempts = readClampedInt(
    process.env.LLM_MAX_ATTEMPTS,
    Math.max(DEFAULT_MAX_ATTEMPTS, candidates.length),
    1,
    20,
  );
  const attemptTimeoutMs = readClampedInt(
    process.env.LLM_ATTEMPT_TIMEOUT_MS,
    DEFAULT_ATTEMPT_TIMEOUT_MS,
    1_000,
    120_000,
  );

  const model = createResilientLanguageModel(candidates, {
    maxAttempts,
    attemptTimeoutMs,
    onRetry: ({ attempt, maxAttempts: total, from, to, error, timedOut, elapsedMs }) => {
      console.warn(
        `[llm] Attempt ${attempt}/${total} (${from.label}) ${timedOut ? "timed out" : "failed"} after ${elapsedMs}ms: ${summarizeError(error)}${to ? ` -> retrying with ${to.label}` : ""}`,
      );
    },
  });

  return {
    model,
    primary: { provider: primary.provider, modelId: primary.modelId },
    fallback,
    fallbacks,
    hasFallback: fallback !== null,
    maxAttempts,
    attemptTimeoutMs,
    candidates: candidates.map(({ provider, modelId }) => ({ provider, modelId })),
  };
}
