import { NextRequest, NextResponse } from "next/server";
import {
  ALLOWED_AUDIO_MIME_TYPES,
  GEMINI_API_BASE,
  getGeminiApiKey,
  getSttModel,
  normalizeAudioMimeType,
  parseVoiceLang,
  requireAuthenticatedRequest,
} from "@/lib/speech";

export const maxDuration = 60;

const MAX_AUDIO_BYTES = 10 * 1024 * 1024; // 10 MB
const STT_TIMEOUT_MS = 25_000;

interface GeminiGenerateContentResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
  }>;
  error?: { message?: string };
}

export async function POST(req: NextRequest) {
  const auth = await requireAuthenticatedRequest(req);
  if (!auth.ok) return auth.response;

  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    return NextResponse.json(
      {
        ok: false,
        code: "SPEECH_NOT_CONFIGURED",
        message: "GOOGLE_GENERATIVE_AI_API_KEY is not configured for server speech transcription.",
      },
      { status: 503 },
    );
  }

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return NextResponse.json(
      { ok: false, code: "VALIDATION_ERROR", message: "Expected multipart/form-data upload." },
      { status: 400 },
    );
  }

  const audio = formData.get("audio");
  if (!(audio instanceof Blob)) {
    return NextResponse.json(
      { ok: false, code: "VALIDATION_ERROR", message: "audio file field is required." },
      { status: 400 },
    );
  }

  if (audio.size === 0) {
    return NextResponse.json(
      { ok: false, code: "EMPTY_AUDIO", message: "Recorded audio is empty." },
      { status: 400 },
    );
  }

  if (audio.size > MAX_AUDIO_BYTES) {
    return NextResponse.json(
      { ok: false, code: "PAYLOAD_TOO_LARGE", message: "Audio clip exceeds 10 MB limit." },
      { status: 413 },
    );
  }

  const normalizedMime = normalizeAudioMimeType(audio.type || "audio/webm");
  if (!ALLOWED_AUDIO_MIME_TYPES.has(normalizedMime)) {
    return NextResponse.json(
      {
        ok: false,
        code: "UNSUPPORTED_MEDIA_TYPE",
        message: `Unsupported audio format: ${audio.type || "unknown"}.`,
      },
      { status: 415 },
    );
  }

  const lang = parseVoiceLang(formData.get("lang"));
  const model = getSttModel();

  const arrayBuffer = await audio.arrayBuffer();
  const base64Audio = Buffer.from(arrayBuffer).toString("base64");

  const prompt =
    lang === "hi-IN"
      ? "Transcribe this food-ordering voice message accurately in Roman-script Hinglish (Latin alphabet only, do not use Devanagari script). Preserve English food/restaurant names, numbers, and rupee prices as digits. Return ONLY the spoken transcript with no quotes or extra commentary. If there is no intelligible speech, return an empty string."
      : "Transcribe this food-ordering voice message accurately. The speaker may use Indian English or occasional Hinglish food terms; keep Hinglish words in Roman script (Latin alphabet) and preserve restaurant/dish names, numbers, and rupee prices as digits. Return ONLY the spoken transcript with no quotes or extra commentary. If there is no intelligible speech, return an empty string.";

  let geminiRes: Response;
  try {
    geminiRes = await fetch(
      `${GEMINI_API_BASE}/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: prompt },
                {
                  inlineData: {
                    mimeType: normalizedMime,
                    data: base64Audio,
                  },
                },
              ],
            },
          ],
          generationConfig: {
            temperature: 0,
            maxOutputTokens: 512,
          },
        }),
        signal: AbortSignal.any([req.signal, AbortSignal.timeout(STT_TIMEOUT_MS)]),
      },
    );
  } catch (err) {
    console.error(`[api/speech/transcribe] Request failed (model=${model}):`, err);
    return NextResponse.json(
      {
        ok: false,
        code: "STT_UPSTREAM_ERROR",
        message: "Speech transcription timed out or could not reach Gemini.",
      },
      { status: 504 },
    );
  }

  let payload: GeminiGenerateContentResponse = {};
  try {
    payload = (await geminiRes.json()) as GeminiGenerateContentResponse;
  } catch {
    // Non-JSON error response
  }

  if (!geminiRes.ok) {
    console.error(
      `[api/speech/transcribe] Gemini error ${geminiRes.status} (model=${model}):`,
      payload.error?.message ?? "unknown error",
    );
    return NextResponse.json(
      {
        ok: false,
        code: "STT_UPSTREAM_ERROR",
        message: payload.error?.message || "Transcription failed.",
      },
      { status: geminiRes.status === 429 ? 429 : 502 },
    );
  }

  const text =
    payload.candidates?.[0]?.content?.parts
      ?.map((part) => part.text ?? "")
      .join(" ")
      .replace(/^["'`]+|["'`]+$/g, "")
      .trim() ?? "";

  return NextResponse.json(
    { ok: true, text, model, lang },
    { headers: { "Cache-Control": "no-store" } },
  );
}
