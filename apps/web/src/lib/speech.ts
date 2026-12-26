import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

export const DEFAULT_STT_MODEL = "gemini-3.5-flash-lite";
export const DEFAULT_TTS_MODEL = "gemini-3.8-flash-lite-tts";
export const DEFAULT_TTS_FALLBACK_MODELS = [
  "gemini-3.1-flash-tts-preview",
  "gemini-2.5-flash-preview-tts",
] as const;
export const DEFAULT_TTS_VOICE = "Kore";
export const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta";

const API_URL =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") ?? "http://localhost:4000";
const AUTH_TIMEOUT_MS = 8_000;

export const ALLOWED_AUDIO_MIME_TYPES = new Set([
  "audio/webm",
  "audio/mp4",
  "audio/mpeg",
  "audio/mp3",
  "audio/ogg",
  "audio/wav",
  "audio/x-wav",
  "audio/aac",
  "audio/flac",
  "audio/m4a",
  "audio/x-m4a",
]);

function readConfiguredSecret(raw: string | undefined, placeholders: string[]): string | null {
  const value = raw?.trim();
  if (!value) return null;
  if (placeholders.includes(value.toLowerCase())) return null;
  return value;
}

export function getGeminiApiKey(): string | null {
  return readConfiguredSecret(process.env.GOOGLE_GENERATIVE_AI_API_KEY, [
    "your-gemini-api-key",
    "your-google-api-key",
  ]);
}

export function getSttModel(): string {
  return process.env.STT_MODEL?.trim() || DEFAULT_STT_MODEL;
}

export function getTtsModel(): string {
  return process.env.TTS_MODEL?.trim() || DEFAULT_TTS_MODEL;
}

function parseTtsFallbackModels(raw: string | undefined): string[] {
  const trimmed = raw?.trim();
  if (!trimmed) {
    return [...DEFAULT_TTS_FALLBACK_MODELS];
  }
  return trimmed
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
}

export function getTtsModels(): string[] {
  const ordered: string[] = [];
  const seen = new Set<string>();
  for (const id of [getTtsModel(), ...parseTtsFallbackModels(process.env.TTS_FALLBACK_MODELS)]) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ordered.push(id);
  }
  return ordered;
}

export function getTtsVoice(): string {
  return process.env.TTS_VOICE?.trim() || DEFAULT_TTS_VOICE;
}

export function parseVoiceLang(raw: unknown): "en-IN" | "hi-IN" {
  return raw === "hi-IN" ? "hi-IN" : "en-IN";
}

export function normalizeAudioMimeType(rawMime: string): string {
  const base = rawMime.split(";")[0]?.trim().toLowerCase() ?? "";
  if (base === "audio/x-m4a" || base === "audio/m4a") return "audio/mp4";
  if (base === "audio/x-wav") return "audio/wav";
  if (base === "audio/mp3") return "audio/mpeg";
  return base;
}

export async function requireAuthenticatedRequest(
  req: NextRequest,
): Promise<{ ok: true; authHeader: string } | { ok: false; response: NextResponse }> {
  const authHeader = req.headers.get("authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, code: "UNAUTHORIZED", message: "Missing Bearer token." },
        { status: 401 },
      ),
    };
  }

  let profileRes: Response;
  try {
    profileRes = await fetch(`${API_URL}/api/profile`, {
      headers: { Authorization: authHeader },
      cache: "no-store",
      signal: AbortSignal.timeout(AUTH_TIMEOUT_MS),
    });
  } catch (err) {
    console.error("[api/speech] Failed to verify auth token:", err);
    return {
      ok: false,
      response: NextResponse.json(
        {
          ok: false,
          code: "UPSTREAM_TIMEOUT",
          message: "Could not verify session in time. Please try again.",
        },
        { status: 504 },
      ),
    };
  }

  if (!profileRes.ok) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, code: "UNAUTHORIZED", message: "Invalid or expired Bearer token." },
        { status: 401 },
      ),
    };
  }

  return { ok: true, authHeader };
}

export function parseSampleRate(mimeType: string, fallback = 24_000): number {
  const match = mimeType.match(/rate=(\d+)/i);
  const parsed = match?.[1] ? Number(match[1]) : NaN;
  if (!Number.isFinite(parsed) || parsed < 8_000 || parsed > 96_000) {
    return fallback;
  }
  return Math.floor(parsed);
}

export function pcmToWav(
  pcmData: Buffer,
  sampleRate = 24_000,
  numChannels = 1,
  bitsPerSample = 16,
): Buffer {
  // Already wrapped in a RIFF/WAVE container
  if (
    pcmData.length >= 12 &&
    pcmData.toString("ascii", 0, 4) === "RIFF" &&
    pcmData.toString("ascii", 8, 12) === "WAVE"
  ) {
    return pcmData;
  }

  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);

  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcmData.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16); // PCM sub-chunk size
  header.writeUInt16LE(1, 20); // AudioFormat = 1 (PCM)
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcmData.length, 40);

  return Buffer.concat([header, pcmData]);
}

export function sanitizeTextForTts(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^\s{0,3}(?:#{1,6}|>|[-*+])\s+/gm, "")
    .replace(/[*_~]{1,3}/g, "")
    .replace(/₹\s*(\d[\d,]*(?:\.\d+)?)/g, "$1 rupees")
    .replace(/\bINR\s*(\d[\d,]*(?:\.\d+)?)/gi, "$1 rupees")
    .replace(/\p{Extended_Pictographic}/gu, "")
    .replace(/[\uFE0E\uFE0F\u200D]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
