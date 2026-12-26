"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUp, Loader2, Mic, MicOff, Square } from "lucide-react";
import { getStoredToken } from "@/lib/api";

export type VoiceLang = "en-IN" | "hi-IN";

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex?: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

interface WindowWithSpeech extends Window {
  SpeechRecognition?: SpeechRecognitionCtor;
  webkitSpeechRecognition?: SpeechRecognitionCtor;
}

const MAX_RECORDING_SECONDS = 45;
const PREFERRED_MIME_TYPES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4",
  "audio/ogg;codecs=opus",
  "audio/ogg",
];

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const win = window as WindowWithSpeech;
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

function canUseMediaRecorder(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof MediaRecorder !== "undefined" &&
    typeof navigator !== "undefined" &&
    Boolean(navigator.mediaDevices?.getUserMedia)
  );
}

function pickRecorderMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return undefined;
  }
  return PREFERRED_MIME_TYPES.find((mime) => MediaRecorder.isTypeSupported(mime));
}

function extensionForMime(mime: string): string {
  const base = mime.split(";")[0]?.trim().toLowerCase() ?? "";
  if (base.includes("mp4")) return "m4a";
  if (base.includes("ogg")) return "ogg";
  if (base.includes("wav")) return "wav";
  if (base.includes("mpeg") || base.includes("mp3")) return "mp3";
  return "webm";
}

function mapRecognitionError(code: string | undefined): string | null {
  switch (code) {
    case "aborted":
      return null;
    case "not-allowed":
    case "service-not-allowed":
      return "Microphone permission denied.";
    case "no-speech":
      return "No speech detected.";
    case "audio-capture":
      return "No microphone found.";
    case "network":
      return "Network error during voice capture.";
    default:
      return "Voice capture interrupted.";
  }
}

function mapMediaError(err: unknown): string {
  const name = err instanceof Error ? err.name : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return "Microphone permission denied.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "No microphone found.";
  }
  if (name === "NotReadableError") {
    return "Microphone is busy in another app.";
  }
  return "Could not access microphone.";
}

export function formatTextForSpeech(raw: string): string {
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

export function splitTextForSpeech(text: string, maxChunkLen = 220): string[] {
  const cleaned = text.trim();
  if (!cleaned) return [];
  if (cleaned.length <= maxChunkLen) return [cleaned];

  const sentences = cleaned.match(/[^.!?\n]+[.!?\n]*/g) ?? [cleaned];
  const chunks: string[] = [];
  let current = "";

  for (const rawSentence of sentences) {
    const sentence = rawSentence.trim();
    if (!sentence) continue;

    if (current && current.length + 1 + sentence.length <= maxChunkLen) {
      current = `${current} ${sentence}`;
      continue;
    }

    if (current) {
      chunks.push(current);
      current = "";
    }

    if (sentence.length <= maxChunkLen) {
      current = sentence;
      continue;
    }

    const words = sentence.split(/\s+/);
    for (const word of words) {
      if (current && current.length + 1 + word.length > maxChunkLen) {
        chunks.push(current);
        current = word;
      } else {
        current = current ? `${current} ${word}` : word;
      }
    }
  }

  if (current) chunks.push(current);
  return chunks;
}

export function pickSpeechVoice(targetLang: VoiceLang): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;

  const lowerTarget = targetLang.toLowerCase();
  const baseLang = lowerTarget.split("-")[0] ?? lowerTarget;

  return (
    voices.find((v) => v.lang.toLowerCase() === lowerTarget) ??
    voices.find((v) => v.lang.toLowerCase().startsWith(`${baseLang}-`)) ??
    voices.find((v) => v.lang.toLowerCase() === baseLang) ??
    null
  );
}

export interface VoiceInputState {
  sttSupported: boolean | null;
  mounted: boolean;
  listening: boolean;
  captureMode: "cloud" | "browser" | null;
  mediaStream: MediaStream | null;
  transcribing: boolean;
  interimText: string;
  errorMsg: string | null;
  toggleListen: () => void;
  stopAndSend: () => void;
}

export interface TranscriptMeta {
  autoSend: boolean;
}

export interface UseVoiceInputOptions {
  onTranscript: (text: string, meta: TranscriptMeta) => void;
  lang: VoiceLang;
  disabled?: boolean;
  onStartListening?: () => void;
  onBeforeSendVoice?: () => void;
}

export function useVoiceInput({
  onTranscript,
  lang,
  disabled = false,
  onStartListening,
  onBeforeSendVoice,
}: UseVoiceInputOptions): VoiceInputState {
  const [sttSupported, setSttSupported] = useState<boolean | null>(null);
  const [mounted, setMounted] = useState(false);
  const [listening, setListening] = useState(false);
  const [captureMode, setCaptureMode] = useState<"cloud" | "browser" | null>(null);
  const [mediaStream, setMediaStream] = useState<MediaStream | null>(null);
  const [transcribing, setTranscribing] = useState(false);
  const [interimText, setInterimText] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const onTranscriptRef = useRef(onTranscript);
  const langRef = useRef(lang);

  // Cloud MediaRecorder refs
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const discardRecordingRef = useRef(false);
  const autoSendOnStopRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const transcribeAbortRef = useRef<AbortController | null>(null);
  const preferWebSpeechFallbackRef = useRef(false);

  // Browser Web Speech fallback refs
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const fallbackFinalChunksRef = useRef<string[]>([]);
  const fallbackInterimRef = useRef("");

  useEffect(() => {
    onTranscriptRef.current = onTranscript;
  }, [onTranscript]);

  useEffect(() => {
    langRef.current = lang;
  }, [lang]);

  const clearRecordingTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const stopMediaTracks = useCallback(() => {
    const stream = mediaStreamRef.current;
    mediaStreamRef.current = null;
    if (mountedRef.current) {
      setMediaStream(null);
    }
    if (stream) {
      for (const track of stream.getTracks()) {
        track.stop();
      }
    }
  }, []);

  const teardownMediaRecorder = useCallback(
    (discard: boolean) => {
      discardRecordingRef.current = discard;
      clearRecordingTimer();
      const recorder = mediaRecorderRef.current;
      mediaRecorderRef.current = null;
      if (recorder && recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          // Ignore invalid-state errors during teardown
        }
      }
      if (discard) {
        audioChunksRef.current = [];
        stopMediaTracks();
      }
    },
    [clearRecordingTimer, stopMediaTracks],
  );

  const teardownRecognition = useCallback((shouldAbort: boolean) => {
    const active = recognitionRef.current;
    recognitionRef.current = null;
    if (!active) return;
    active.onresult = null;
    active.onerror = null;
    active.onend = null;
    try {
      if (shouldAbort) {
        active.abort();
      } else {
        active.stop();
      }
    } catch {
      // Ignore invalid-state errors during teardown
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    setMounted(true);
    setSttSupported(canUseMediaRecorder() || Boolean(getSpeechRecognitionCtor()));

    return () => {
      mountedRef.current = false;
      transcribeAbortRef.current?.abort();
      teardownMediaRecorder(true);
      teardownRecognition(true);
    };
  }, [teardownMediaRecorder, teardownRecognition]);

  // Cancel active capture if the composer becomes disabled
  useEffect(() => {
    if (disabled && listening) {
      teardownMediaRecorder(true);
      teardownRecognition(true);
      setListening(false);
      setCaptureMode(null);
      setInterimText("");
    }
  }, [disabled, listening, teardownMediaRecorder, teardownRecognition]);

  const startWebSpeechFallback = useCallback(() => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setErrorMsg("Server voice transcription is unavailable.");
      return false;
    }

    teardownRecognition(true);

    const recognition = new Ctor();
    recognition.lang = langRef.current;
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    recognition.onresult = (event) => {
      if (!mountedRef.current) return;
      const startIndex = event.resultIndex ?? 0;
      const interimChunks: string[] = [];

      for (let i = startIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const transcript = result?.[0]?.transcript?.trim();
        if (!transcript) continue;
        if (result.isFinal) {
          fallbackFinalChunksRef.current.push(transcript);
        } else {
          interimChunks.push(transcript);
        }
      }

      const interimJoined = interimChunks.join(" ");
      fallbackInterimRef.current = interimJoined;
      setInterimText(interimJoined);
    };

    recognition.onerror = (event) => {
      if (!mountedRef.current) return;
      autoSendOnStopRef.current = false;
      fallbackFinalChunksRef.current = [];
      fallbackInterimRef.current = "";
      const friendly = mapRecognitionError(event.error);
      if (friendly) setErrorMsg(friendly);
      setInterimText("");
      setListening(false);
      setCaptureMode(null);
      teardownRecognition(true);
    };

    recognition.onend = () => {
      if (!mountedRef.current) return;
      recognitionRef.current = null;
      const shouldAutoSend = autoSendOnStopRef.current;
      autoSendOnStopRef.current = false;
      const finalText = fallbackFinalChunksRef.current.join(" ").trim();
      const interimFallback = fallbackInterimRef.current.trim();
      fallbackFinalChunksRef.current = [];
      fallbackInterimRef.current = "";
      setInterimText("");
      setListening(false);
      setCaptureMode(null);

      const transcript = finalText || (shouldAutoSend ? interimFallback : "");
      if (transcript) {
        onTranscriptRef.current(transcript, { autoSend: shouldAutoSend });
      } else if (shouldAutoSend) {
        setErrorMsg("No speech detected.");
      }
    };

    fallbackFinalChunksRef.current = [];
    fallbackInterimRef.current = "";
    autoSendOnStopRef.current = false;
    recognitionRef.current = recognition;
    setCaptureMode("browser");
    setListening(true);
    try {
      recognition.start();
      return true;
    } catch {
      teardownRecognition(true);
      setListening(false);
      setCaptureMode(null);
      setInterimText("");
      setErrorMsg("Could not start voice input.");
      return false;
    }
  }, [teardownRecognition]);

  const uploadAudioForTranscription = useCallback(async (blob: Blob, autoSend: boolean) => {
    if (!mountedRef.current) return;
    if (blob.size === 0) {
      setErrorMsg("No audio captured.");
      return;
    }

    const token = getStoredToken();
    if (!token) {
      setErrorMsg("Please sign in to use voice input.");
      return;
    }

    transcribeAbortRef.current?.abort();
    const controller = new AbortController();
    transcribeAbortRef.current = controller;

    setTranscribing(true);
    setErrorMsg(null);

    try {
      const formData = new FormData();
      const mime = blob.type || "audio/webm";
      formData.append("audio", blob, `voice.${extensionForMime(mime)}`);
      formData.append("lang", langRef.current);

      const res = await fetch("/api/speech/transcribe", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
        },
        body: formData,
        signal: controller.signal,
      });

      const payload = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        text?: string;
        code?: string;
        message?: string;
      };

      if (!mountedRef.current) return;

      if (res.status === 503 && payload.code === "SPEECH_NOT_CONFIGURED") {
        preferWebSpeechFallbackRef.current = true;
        setErrorMsg("Cloud STT not configured — using browser voice next.");
        return;
      }

      if (!res.ok || payload.ok === false) {
        setErrorMsg(payload.message || "Could not transcribe voice input.");
        return;
      }

      const transcript = payload.text?.trim();
      if (transcript) {
        onTranscriptRef.current(transcript, { autoSend });
      } else {
        setErrorMsg("No speech detected.");
      }
    } catch (err) {
      if ((err instanceof Error && err.name === "AbortError") || !mountedRef.current) {
        return;
      }
      setErrorMsg("Voice transcription failed.");
    } finally {
      if (transcribeAbortRef.current === controller) {
        transcribeAbortRef.current = null;
      }
      if (mountedRef.current) {
        setTranscribing(false);
      }
    }
  }, []);

  const startCloudRecording = useCallback(async () => {
    setErrorMsg(null);
    discardRecordingRef.current = false;
    autoSendOnStopRef.current = false;
    audioChunksRef.current = [];

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
        },
      });
    } catch (err) {
      if (!mountedRef.current) return;
      setErrorMsg(mapMediaError(err));
      return;
    }

    if (!mountedRef.current) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }

    const mimeType = pickRecorderMimeType();
    let recorder: MediaRecorder;
    try {
      recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    } catch {
      for (const track of stream.getTracks()) track.stop();
      setErrorMsg("Audio recording is not supported in this browser.");
      return;
    }

    mediaStreamRef.current = stream;
    mediaRecorderRef.current = recorder;
    setMediaStream(stream);

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        audioChunksRef.current.push(ev.data);
      }
    };

    recorder.onstop = () => {
      clearRecordingTimer();
      stopMediaTracks();
      const shouldDiscard = discardRecordingRef.current;
      const shouldAutoSend = autoSendOnStopRef.current;
      autoSendOnStopRef.current = false;
      const chunks = audioChunksRef.current;
      audioChunksRef.current = [];
      mediaRecorderRef.current = null;

      if (!mountedRef.current) return;
      setListening(false);
      setCaptureMode(null);

      if (shouldDiscard) return;
      const effectiveMime = recorder.mimeType || mimeType || "audio/webm";
      const audioBlob = new Blob(chunks, { type: effectiveMime });
      void uploadAudioForTranscription(audioBlob, shouldAutoSend);
    };

    recorder.onerror = () => {
      if (!mountedRef.current) return;
      teardownMediaRecorder(true);
      setListening(false);
      setCaptureMode(null);
      setErrorMsg("Audio recording interrupted.");
    };

    setCaptureMode("cloud");
    setListening(true);
    recorder.start();

    timerRef.current = setTimeout(() => {
      teardownMediaRecorder(false);
    }, MAX_RECORDING_SECONDS * 1000);
  }, [clearRecordingTimer, stopMediaTracks, teardownMediaRecorder, uploadAudioForTranscription]);

  const stopActiveCapture = (autoSend: boolean) => {
    autoSendOnStopRef.current = autoSend;
    if (mediaRecorderRef.current) {
      teardownMediaRecorder(false);
      return;
    }
    const recognition = recognitionRef.current;
    if (recognition) {
      try {
        recognition.stop();
      } catch {
        teardownRecognition(true);
        setListening(false);
        setCaptureMode(null);
        setInterimText("");
      }
      return;
    }
    setListening(false);
    setCaptureMode(null);
    setInterimText("");
  };

  const toggleListen = () => {
    if (!sttSupported || disabled || transcribing) return;
    setErrorMsg(null);

    if (listening) {
      stopActiveCapture(false);
      return;
    }

    if (canUseMediaRecorder() && !preferWebSpeechFallbackRef.current) {
      onStartListening?.();
      void startCloudRecording();
      return;
    }

    onStartListening?.();
    startWebSpeechFallback();
  };

  const stopAndSend = () => {
    if (!listening || disabled || transcribing) return;
    setErrorMsg(null);
    onBeforeSendVoice?.();
    stopActiveCapture(true);
  };

  return {
    sttSupported,
    mounted,
    listening,
    captureMode,
    mediaStream,
    transcribing,
    interimText,
    errorMsg,
    toggleListen,
    stopAndSend,
  };
}

interface VoiceWaveformProps {
  stream: MediaStream | null;
}

export function VoiceWaveform({ stream }: VoiceWaveformProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let rafId = 0;
    let width = 0;
    let height = 0;
    let smoothedLevel = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = rect.width;
      height = rect.height;
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    const resizeObserver =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    resizeObserver?.observe(canvas);

    let audioCtx: AudioContext | null = null;
    let analyser: AnalyserNode | null = null;
    let source: MediaStreamAudioSourceNode | null = null;
    let timeData: Uint8Array<ArrayBuffer> | null = null;
    let freqData: Uint8Array<ArrayBuffer> | null = null;

    if (stream && typeof AudioContext !== "undefined") {
      try {
        audioCtx = new AudioContext();
        if (audioCtx.state === "suspended") {
          void audioCtx.resume().catch(() => undefined);
        }
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 128;
        analyser.smoothingTimeConstant = 0.72;
        source = audioCtx.createMediaStreamSource(stream);
        source.connect(analyser);
        timeData = new Uint8Array(new ArrayBuffer(analyser.fftSize));
        freqData = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
      } catch {
        // Fallback gracefully to gentle animated wave if Web Audio is unavailable
        analyser = null;
      }
    }

    const barWidth = 2;
    const gap = 4;
    const step = barWidth + gap;
    const minBarHeight = 3;

    const draw = (now: number) => {
      if (width > 0 && height > 0) {
        ctx.clearRect(0, 0, width, height);

        const barCount = Math.max(12, Math.floor((width + gap) / step));
        const totalWidth = barCount * barWidth + (barCount - 1) * gap;
        const startX = (width - totalWidth) / 2;
        const centerY = height / 2;
        const centerIndex = (barCount - 1) / 2;
        const maxBarHeight = Math.max(minBarHeight + 2, height - 2);
        const maxAmplitude = maxBarHeight - minBarHeight;

        let targetLevel = 0;
        if (analyser && timeData) {
          analyser.getByteTimeDomainData(timeData);
          let sumSq = 0;
          for (let i = 0; i < timeData.length; i++) {
            const sample = ((timeData[i] ?? 128) - 128) / 128;
            sumSq += sample * sample;
          }
          const rms = Math.sqrt(sumSq / timeData.length);
          // Map speech RMS cleanly so quiet room stays near baseline ticks
          targetLevel = Math.min(1, Math.max(0, (rms - 0.012) * 5.2));
          if (freqData) {
            analyser.getByteFrequencyData(freqData);
          }
        } else if (!prefersReducedMotion) {
          // Gentle breathing wave when using browser Web Speech fallback
          targetLevel = 0.28 + 0.18 * Math.sin(now * 0.0055);
        } else {
          targetLevel = 0.25;
        }

        const alpha = targetLevel > smoothedLevel ? 0.34 : 0.16;
        smoothedLevel += (targetLevel - smoothedLevel) * alpha;

        // Sigma controls how tightly the bars bunch in the centre
        const sigma = Math.max(3.5, barCount * 0.095);
        const timePhase = prefersReducedMotion ? 0 : now * 0.007;

        for (let i = 0; i < barCount; i++) {
          const distFromCenter = Math.abs(i - centerIndex);
          const normDist = distFromCenter / sigma;
          const envelope = Math.exp(-(normDist * normDist));

          let binEnergy = 0.72 + 0.28 * Math.cos(distFromCenter * 0.65 - timePhase);
          if (freqData && freqData.length > 0) {
            const binIdx = Math.min(
              freqData.length - 1,
              Math.floor((distFromCenter / Math.max(1, centerIndex)) * (freqData.length * 0.45)),
            );
            const rawFreq = (freqData[binIdx] ?? 0) / 255;
            binEnergy = 0.45 + 0.55 * Math.min(1, rawFreq * 1.45);
          }

          const barHeight =
            minBarHeight + maxAmplitude * smoothedLevel * envelope * binEnergy;
          const x = startX + i * step;
          const y = centerY - barHeight / 2;

          // Blend smoothly from muted tick gray (#a8a29e) to crisp charcoal (#44403c)
          const intensity = Math.min(1, (barHeight - minBarHeight) / maxAmplitude);
          const r = Math.round(168 - intensity * 100);
          const g = Math.round(162 - intensity * 98);
          const b = Math.round(158 - intensity * 98);
          ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;

          ctx.beginPath();
          ctx.roundRect(x, y, barWidth, barHeight, barWidth / 2);
          ctx.fill();
        }
      }

      if (!prefersReducedMotion || analyser) {
        rafId = window.requestAnimationFrame(draw);
      }
    };

    rafId = window.requestAnimationFrame(draw);

    return () => {
      window.cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      source?.disconnect();
      analyser?.disconnect();
      if (audioCtx && audioCtx.state !== "closed") {
        void audioCtx.close().catch(() => undefined);
      }
    };
  }, [stream]);

  return (
    <div
      className="flex h-10 min-w-0 flex-1 items-center overflow-hidden pl-3.5 pr-2"
      role="status"
      aria-live="polite"
      aria-label="Listening to voice input"
    >
      <canvas ref={canvasRef} className="block h-6 w-full" aria-hidden="true" />
    </div>
  );
}

interface VoiceMicButtonProps {
  voice: VoiceInputState;
  lang: VoiceLang;
  disabled?: boolean;
  variant?: "inline" | "standalone";
}

export function VoiceMicButton({
  voice,
  lang,
  disabled = false,
  variant = "inline",
}: VoiceMicButtonProps) {
  if (voice.sttSupported !== true) return null;

  const { listening, transcribing, toggleListen, stopAndSend } = voice;

  if (variant === "inline" && listening) {
    return (
      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          onClick={toggleListen}
          disabled={disabled || transcribing}
          aria-label="Stop recording and transcribe to text box"
          title="Stop and edit text"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#e7e0d6] text-[#1c1917] transition-colors hover:bg-[#d6ccc0] disabled:opacity-45"
        >
          <Square className="h-3.5 w-3.5 fill-current" />
        </button>
        <button
          type="button"
          onClick={stopAndSend}
          disabled={disabled || transcribing}
          aria-label="Transcribe and send voice message"
          title="Send voice message"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#c2410c] text-white transition-colors hover:bg-[#9a3412] disabled:opacity-45"
        >
          <ArrowUp className="h-4 w-4" />
        </button>
      </div>
    );
  }

  const toneClass =
    variant === "inline"
      ? "rounded-lg text-[#57534e] hover:bg-[#e7e0d6]/60 hover:text-[#1c1917]"
      : listening
        ? "rounded-lg border border-[#b91c1c] bg-[#fef2f2] text-[#b91c1c]"
        : "rounded-lg border border-[#d6ccc0] bg-white text-[#57534e] hover:bg-[#faf7f2]";

  return (
    <button
      type="button"
      onClick={toggleListen}
      disabled={disabled || transcribing}
      aria-label={
        transcribing
          ? "Transcribing voice input"
          : listening
            ? "Stop voice input"
            : "Start voice input"
      }
      aria-pressed={listening}
      title={
        transcribing
          ? "Transcribing…"
          : listening
            ? "Stop recording"
            : `Voice input (${lang})`
      }
      className={`inline-flex h-8 w-8 shrink-0 items-center justify-center transition-colors disabled:opacity-45 ${toneClass}`}
    >
      {transcribing ? (
        <Loader2 className="h-4 w-4 animate-spin" />
      ) : listening ? (
        <MicOff className="h-4 w-4" />
      ) : (
        <Mic className="h-4 w-4" />
      )}
    </button>
  );
}

interface VoiceStatusProps {
  voice: VoiceInputState;
  isSpeaking?: boolean;
  onStopSpeaking?: () => void;
}

export function VoiceStatus({
  voice,
  isSpeaking = false,
  onStopSpeaking,
}: VoiceStatusProps) {
  const { sttSupported, interimText, errorMsg } = voice;

  if (
    sttSupported !== false &&
    !interimText &&
    !errorMsg &&
    !isSpeaking
  ) {
    return null;
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {sttSupported === false && (
        <span
          className="rounded-lg border border-[#e7e0d6] bg-[#faf7f2] px-2 py-1 text-[10px] text-[#78716c]"
          title="Audio recording is unavailable in this browser"
        >
          Voice unavailable in this browser
        </span>
      )}

      {interimText && (
        <span className="max-w-[200px] truncate text-[10px] italic text-[#78716c]">
          {interimText}
        </span>
      )}

      {errorMsg && <span className="text-[10px] text-[#b91c1c]">{errorMsg}</span>}

      {isSpeaking && (
        <span className="inline-flex items-center gap-1.5 text-[10px] font-medium text-[#c2410c]">
          <span className="animate-pulse">Speaking…</span>
          {onStopSpeaking && (
            <button
              type="button"
              onClick={onStopSpeaking}
              className="underline decoration-[#c2410c]/50 underline-offset-2 hover:text-[#9a3412]"
            >
              Stop
            </button>
          )}
        </span>
      )}
    </div>
  );
}

interface VoiceButtonProps {
  onTranscript: (text: string, meta: TranscriptMeta) => void;
  lang: VoiceLang;
  isSpeaking?: boolean;
  onStopSpeaking?: () => void;
  disabled?: boolean;
}

export function VoiceButton({
  onTranscript,
  lang,
  isSpeaking = false,
  onStopSpeaking,
  disabled = false,
}: VoiceButtonProps) {
  const voice = useVoiceInput({ onTranscript, lang, disabled });

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <VoiceMicButton
        voice={voice}
        lang={lang}
        disabled={disabled}
        variant="standalone"
      />
      <VoiceStatus
        voice={voice}
        isSpeaking={isSpeaking}
        onStopSpeaking={onStopSpeaking}
      />
    </div>
  );
}
