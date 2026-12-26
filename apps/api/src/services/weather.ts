import { getCityCoords, normalizeCity } from "@twiggy/shared";

interface WeatherCacheEntry {
  data: WeatherContext;
  expiresAt: number;
}

export interface WeatherContext {
  city: string;
  temperature_c: number;
  condition: string;
  is_rainy: boolean;
  is_hot: boolean;
  source: "open-meteo";
}

const CACHE_TTL_MS = 30 * 60 * 1000;
const FETCH_TIMEOUT_MS = 2000;
const weatherCache = new Map<string, WeatherCacheEntry>();

function describeWmoCode(code: number): { condition: string; is_rainy: boolean } {
  if (code === 0) return { condition: "Clear sky", is_rainy: false };
  if (code >= 1 && code <= 3) return { condition: "Partly cloudy", is_rainy: false };
  if (code === 45 || code === 48) return { condition: "Foggy", is_rainy: false };
  if (code >= 51 && code <= 67) return { condition: "Rainy / drizzle", is_rainy: true };
  if (code >= 80 && code <= 82) return { condition: "Rain showers", is_rainy: true };
  if (code >= 95) return { condition: "Thunderstorm", is_rainy: true };
  return { condition: "Cloudy", is_rainy: false };
}

/**
 * Fetches current weather for a supported Indian city from Open-Meteo.
 * Cached for 30 minutes per city with a strict 2-second fail-open timeout.
 */
export async function getCityWeather(cityInput: string): Promise<WeatherContext | null> {
  const canonicalCity = normalizeCity(cityInput)?.canonical ?? cityInput.trim();
  const coords = getCityCoords(canonicalCity);
  if (!coords) return null;

  const cacheKey = canonicalCity.toLowerCase();
  const cached = weatherCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${coords.lat}&longitude=${coords.lng}&current=temperature_2m,weather_code&timezone=Asia%2FKolkata`;
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;

    const json = (await res.json()) as {
      current?: { temperature_2m?: number; weather_code?: number };
    };
    const temp = json.current?.temperature_2m;
    const code = json.current?.weather_code ?? 0;
    if (typeof temp !== "number") return null;

    const { condition, is_rainy } = describeWmoCode(code);
    const data: WeatherContext = {
      city: canonicalCity,
      temperature_c: Math.round(temp * 10) / 10,
      condition,
      is_rainy,
      is_hot: temp >= 32,
      source: "open-meteo",
    };

    weatherCache.set(cacheKey, {
      data,
      expiresAt: Date.now() + CACHE_TTL_MS,
    });
    return data;
  } catch {
    // Fail-open on timeout or network failure
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function getIstTimeContext(): { hour: number; label: string; formatted: string } {
  const now = new Date();
  const formatted = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(now);
  const hourStr = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    hour12: false,
  }).format(now);
  const hour = Number(hourStr) % 24;

  let label = "Late night";
  if (hour >= 5 && hour < 11) label = "Morning / Breakfast";
  else if (hour >= 11 && hour < 16) label = "Afternoon / Lunch";
  else if (hour >= 16 && hour < 19) label = "Evening / Snacks";
  else if (hour >= 19 && hour < 23) label = "Dinner";

  return { hour, label, formatted };
}
