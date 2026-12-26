import { SPICE_LEVELS, type SpiceLevel } from "./schemas.js";

const EXACT_NAME_SCORE = 100;
const PARTIAL_NAME_SCORE = 20;

function normalizeName(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * Extra relevance when the query names this restaurant, so "order from Dosa Junction 7" ranks it
 * above places that merely sell dosas. "Dosa Junction" without the number still gets a smaller boost.
 */
export function scoreRestaurantNameMatch(query: string, restaurantName: string): number {
  const haystack = ` ${normalizeName(query)} `;
  const name = normalizeName(restaurantName);
  if (!name) return 0;
  if (haystack.includes(` ${name} `)) return EXACT_NAME_SCORE;

  const withoutNumber = name.replace(/ \d+$/, "");
  return withoutNumber.includes(" ") && haystack.includes(` ${withoutNumber} `)
    ? PARTIAL_NAME_SCORE
    : 0;
}

/** `exact` is a level the user asked for; `max` is a ceiling such as "less spicy". */
export function matchesSpicePreference(
  level: SpiceLevel,
  preference: { exact?: SpiceLevel; max?: SpiceLevel },
): boolean {
  if (preference.exact) return level === preference.exact;
  if (preference.max) return SPICE_LEVELS.indexOf(level) <= SPICE_LEVELS.indexOf(preference.max);
  return true;
}
