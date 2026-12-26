import { NextRequest, NextResponse } from "next/server";
import {
  GEMINI_API_BASE,
  getGeminiApiKey,
  getTtsModels,
  getTtsVoice,
  parseSampleRate,
  parseVoiceLang,
  pcmToWav,
  requireAuthenticatedRequest,
  sanitizeTextForTts,
} from "@/lib/speech";

export const maxDuration = 60;

const MAX_TTS_CHARS = 2_000;
const TTS_TIMEOUT_MS = 25_000;

interface GeminiTtsResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string;
        inlineData?: {
          mimeType?: string;
          data?: string;
        };
      }>;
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
        message: "GOOGLE_GENERATIVE_AI_API_KEY is not configured for server speech synthesis.",
      },
      { status: 503 },
    );
  }

  let body: { text?: unknown; lang?: unknown };
  try {
    body = (await req.json()) as { text?: unknown; lang?: unknown };
  } catch {
    return NextResponse.json(
      { ok: false, code: "VALIDATION_ERROR", message: "Invalid JSON body." },
      { status: 400 },
    );
  }

  if (typeof body.text !== "string") {
    return NextResponse.json(
      { ok: false, code: "VALIDATION_ERROR", message: "text string is required." },
      { status: 400 },
    );
  }

  const cleaned = sanitizeTextForTts(body.text).slice(0, MAX_TTS_CHARS);
  if (!cleaned) {
    return NextResponse.json(
      { ok: false, code: "EMPTY_TEXT", message: "No speakable text provided." },
      { status: 400 },
    );
  }

  const lang = parseVoiceLang(body.lang);
  const models = getTtsModels();
  const voiceName = getTtsVoice();
  const primaryModel = models[0]!;
  const fallbackModels = models.slice(1);

  let lastStatus = 502;
  let lastCode = "TTS_UPSTREAM_ERROR";
  let lastMessage = "Speech synthesis failed.";

  for (let attempt = 0; attempt < models.length; attempt++) {
    if (req.signal.aborted) {
      return NextResponse.json(
        { ok: false, code: "ABORTED", message: "Speech synthesis request aborted." },
        { status: 499 },
      );
    }

    const model = models[attempt]!;
    const nextModel = models[attempt + 1] ?? null;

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
                parts: [{ text: cleaned }],
              },
            ],
            generationConfig: {
              responseModalities: ["AUDIO"],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: {
                    voiceName,
                  },
                },
              },
            },
          }),
          signal: AbortSignal.any([req.signal, AbortSignal.timeout(TTS_TIMEOUT_MS)]),
        },
      );
    } catch (err) {
      if (req.signal.aborted) {
        return NextResponse.json(
          { ok: false, code: "ABORTED", message: "Speech synthesis request aborted." },
          { status: 499 },
        );
      }
      lastStatus = 504;
      lastCode = "TTS_UPSTREAM_ERROR";
      lastMessage = "Speech synthesis timed out or could not reach Gemini.";
      console.warn(
        `[api/speech/tts] Attempt ${attempt + 1}/${models.length} failed (model=${model})${nextModel ? ` -> retrying with ${nextModel}` : ""}:`,
        err,
      );
      continue;
    }

    let payload: GeminiTtsResponse = {};
    try {
      payload = (await geminiRes.json()) as GeminiTtsResponse;
    } catch {
      // Non-JSON error response
    }

    if (!geminiRes.ok) {
      lastStatus = geminiRes.status === 429 ? 429 : 502;
      lastCode = "TTS_UPSTREAM_ERROR";
      lastMessage = payload.error?.message || "Speech synthesis failed.";
      console.warn(
        `[api/speech/tts] Attempt ${attempt + 1}/${models.length} Gemini error ${geminiRes.status} (model=${model}): ${payload.error?.message ?? "unknown error"}${nextModel ? ` -> retrying with ${nextModel}` : ""}`,
      );
      continue;
    }

    const audioPart = payload.candidates?.[0]?.content?.parts?.find(
      (part) => part.inlineData?.data,
    );
    const base64Audio = audioPart?.inlineData?.data;
    if (!base64Audio) {
      lastStatus = 502;
      lastCode = "TTS_EMPTY_AUDIO";
      lastMessage = "Model did not return audio data.";
      console.warn(
        `[api/speech/tts] Attempt ${attempt + 1}/${models.length} empty audio (model=${model})${nextModel ? ` -> retrying with ${nextModel}` : ""}`,
      );
      continue;
    }

    const rawMime = (audioPart.inlineData?.mimeType || "audio/L16;codec=pcm;rate=24000").toLowerCase();
    const decoded = Buffer.from(base64Audio, "base64");

    const isRawPcm =
      rawMime.startsWith("audio/l16") ||
      rawMime.startsWith("audio/pcm") ||
      rawMime === "audio/raw";

    const outputBuffer = isRawPcm
      ? pcmToWav(decoded, parseSampleRate(rawMime, 24_000))
      : decoded;
    const outputMime = isRawPcm ? "audio/wav" : rawMime.split(";")[0]?.trim() || "audio/wav";

    return new NextResponse(new Uint8Array(outputBuffer), {
      status: 200,
      headers: {
        "Content-Type": outputMime,
        "Content-Length": String(outputBuffer.length),
        "Cache-Control": "no-store",
        "X-TTS-Model": model,
        "X-TTS-Primary": primaryModel,
        ...(fallbackModels.length > 0 ? { "X-TTS-Fallbacks": fallbackModels.join(",") } : {}),
        "X-TTS-Attempts": String(attempt + 1),
        "X-TTS-Voice": voiceName,
        "X-TTS-Lang": lang,
      },
    });
  }

  return NextResponse.json(
    {
      ok: false,
      code: lastCode,
      message: lastMessage,
    },
    { status: lastStatus },
  );
}
