/**
 * The six supported cities: spelling variants and city-centre coordinates.
 */

export interface CityDefinition {
  canonical: string;
  lat: number;
  lng: number;
  aliases: string[];
}

export const SUPPORTED_CITIES: readonly CityDefinition[] = [
  {
    canonical: "Bengaluru",
    lat: 12.9716,
    lng: 77.5946,
    aliases: ["bengaluru", "bangalore", "bangaluru", "blr", "bengaluru urban"],
  },
  {
    canonical: "Mumbai",
    lat: 19.076,
    lng: 72.8777,
    aliases: ["mumbai", "bombay", "bom", "navi mumbai"],
  },
  {
    canonical: "Delhi",
    lat: 28.6139,
    lng: 77.209,
    aliases: ["delhi", "new delhi", "del", "delhi ncr", "dilli"],
  },
  {
    canonical: "Hyderabad",
    lat: 17.385,
    lng: 78.4867,
    aliases: ["hyderabad", "hyd", "secunderabad"],
  },
  {
    canonical: "Chennai",
    lat: 13.0827,
    lng: 80.2707,
    aliases: ["chennai", "madras", "maa"],
  },
  {
    canonical: "Pune",
    lat: 18.5204,
    lng: 73.8567,
    aliases: ["pune", "poona", "pnq"],
  },
] as const;

const CITY_LOOKUP = new Map<string, CityDefinition>();
for (const city of SUPPORTED_CITIES) {
  CITY_LOOKUP.set(city.canonical.toLowerCase(), city);
  for (const alias of city.aliases) {
    CITY_LOOKUP.set(alias.toLowerCase(), city);
  }
}

export function normalizeCity(input: string): CityDefinition | null {
  const key = input.trim().toLowerCase().replace(/\s+/g, " ");
  if (!key) return null;
  return CITY_LOOKUP.get(key) ?? null;
}

export function getCityCoords(input: string): { lat: number; lng: number } | null {
  const city = normalizeCity(input);
  if (!city) return null;
  return { lat: city.lat, lng: city.lng };
}

/**
 * Curated neighborhood/locality coordinates per supported city so delivery
 * distance and ETA vary realistically with a user's address_text.
 * Falls back to city-center coordinates when no locality matches.
 */
const CITY_LOCALITY_COORDS: Record<string, ReadonlyArray<readonly [string, number, number]>> = {
  Bengaluru: [
    ["electronic city", 12.8456, 77.6603],
    ["marathahalli", 12.9591, 77.6974],
    ["koramangala", 12.9352, 77.6245],
    ["indiranagar", 12.9784, 77.6408],
    ["whitefield", 12.9698, 77.75],
    ["jayanagar", 12.9308, 77.5838],
    ["jp nagar", 12.9063, 77.5857],
    ["hsr layout", 12.9121, 77.6446],
    ["hsr", 12.9121, 77.6446],
    ["btm layout", 12.9166, 77.6101],
    ["btm", 12.9166, 77.6101],
    ["mg road", 12.9756, 77.6066],
    ["hebbal", 13.0358, 77.597],
    ["bellandur", 12.9256, 77.6762],
    ["rajajinagar", 12.9982, 77.553],
    ["malleshwaram", 13.0031, 77.5643],
  ],
  Mumbai: [
    ["navi mumbai", 19.033, 73.0297],
    ["lower parel", 18.9977, 72.8305],
    ["bandra", 19.0596, 72.8295],
    ["andheri", 19.1136, 72.8697],
    ["colaba", 18.9067, 72.8147],
    ["powai", 19.1176, 72.906],
    ["dadar", 19.0178, 72.8478],
    ["juhu", 19.1075, 72.8263],
    ["malad", 19.1874, 72.8484],
    ["goregaon", 19.1663, 72.8526],
    ["worli", 19.0176, 72.8181],
    ["thane", 19.2183, 72.9781],
    ["borivali", 19.2307, 72.8567],
    ["bkc", 19.0653, 72.868],
  ],
  Delhi: [
    ["connaught place", 28.6315, 77.2167],
    ["greater kailash", 28.5494, 77.2425],
    ["lajpat nagar", 28.5677, 77.2433],
    ["vasant kunj", 28.5293, 77.1525],
    ["karol bagh", 28.6519, 77.1905],
    ["hauz khas", 28.5494, 77.2001],
    ["saket", 28.5245, 77.2066],
    ["rohini", 28.7495, 77.0565],
    ["dwarka", 28.5921, 77.046],
    ["chandni chowk", 28.6506, 77.2303],
    ["pitampura", 28.7033, 77.1323],
    ["cp", 28.6315, 77.2167],
  ],
  Hyderabad: [
    ["banjara hills", 17.4156, 78.4347],
    ["jubilee hills", 17.4325, 78.4071],
    ["secunderabad", 17.4399, 78.4983],
    ["gachibowli", 17.4401, 78.3489],
    ["hitec city", 17.4435, 78.3772],
    ["madhapur", 17.4483, 78.3915],
    ["kukatpally", 17.4948, 78.3996],
    ["begumpet", 17.4447, 78.4664],
    ["kondapur", 17.4698, 78.3578],
    ["ameerpet", 17.4375, 78.4483],
  ],
  Chennai: [
    ["anna nagar", 13.085, 80.2101],
    ["velachery", 12.9815, 80.218],
    ["t nagar", 13.0418, 80.2341],
    ["t. nagar", 13.0418, 80.2341],
    ["mylapore", 13.0339, 80.2619],
    ["tambaram", 12.9249, 80.1],
    ["adyar", 13.0012, 80.2565],
    ["guindy", 13.0067, 80.2206],
    ["omr", 12.9125, 80.2279],
    ["porur", 13.0382, 80.1565],
  ],
  Pune: [
    ["koregaon park", 18.5362, 73.8939],
    ["viman nagar", 18.5679, 73.9143],
    ["shivajinagar", 18.5308, 73.8475],
    ["hinjewadi", 18.5913, 73.7389],
    ["hadapsar", 18.5089, 73.926],
    ["kothrud", 18.5074, 73.8077],
    ["baner", 18.559, 73.7868],
    ["wakad", 18.5987, 73.7618],
    ["aundh", 18.558, 73.8075],
    ["magarpatta", 18.5158, 73.9272],
  ],
};

export function resolveDeliveryCoords(
  cityInput: string,
  addressText?: string,
): { lat: number; lng: number; matched_locality: string | null } | null {
  const city = normalizeCity(cityInput);
  if (!city) return null;

  const addr = (addressText ?? "").toLowerCase();
  if (addr) {
    const localities = CITY_LOCALITY_COORDS[city.canonical] ?? [];
    for (const [name, lat, lng] of localities) {
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (new RegExp(`\\b${escaped}\\b`, "i").test(addr)) {
        return { lat, lng, matched_locality: name };
      }
    }
  }

  return { lat: city.lat, lng: city.lng, matched_locality: null };
}

export function getSupportedCityNames(): string[] {
  return SUPPORTED_CITIES.map((c) => c.canonical);
}
