import type { AllergenKey, Diet, DishDietType } from "./schemas.js";

// --- 10 Canonical Allergen Synonyms ---

export const ALLERGEN_SYNONYMS: Record<AllergenKey, readonly string[]> = {
  peanut: ["peanut", "peanuts", "groundnut", "groundnuts", "ground nut", "ground nuts", "moongfali", "satay", "peanut butter"],
  dairy: [
    "dairy",
    "milk",
    "paneer",
    "ghee",
    "butter",
    "cheese",
    "cream",
    "curd",
    "yogurt",
    "yoghurt",
    "dahi",
    "malai",
    "makhani",
    "khoya",
    "mawa",
    "lassi",
    "raita",
    "rabri",
    "lactose",
    "whey",
    "casein",
    "buttermilk",
    "chaas",
  ],
  tree_nut: [
    "tree_nut",
    "tree nut",
    "tree nuts",
    "almond",
    "almonds",
    "cashew",
    "cashews",
    "walnut",
    "walnuts",
    "pistachio",
    "pistachios",
    "hazelnut",
    "hazelnuts",
    "pecan",
    "pecans",
    "kaju",
    "badam",
    "pista",
    "akhrot",
    "pine nut",
    "pine nuts",
    "brazil nut",
    "brazil nuts",
    "macadamia",
    "macadamias",
    "dry fruit",
    "dry fruits",
    "dryfruit",
    "dryfruits",
    "mewa",
  ],
  gluten: [
    "gluten",
    "wheat",
    "maida",
    "atta",
    "roti",
    "naan",
    "paratha",
    "kulcha",
    "bhatura",
    "pasta",
    "bread",
    "rava",
    "sooji",
    "semolina",
    "panko",
    "barley",
    "rye",
    "noodle",
    "noodles",
    "burger",
    "burgers",
    "bun",
    "buns",
    "pizza",
    "pizzas",
    "sandwich",
    "sandwiches",
    "momo",
    "momos",
    "samosa",
    "samosas",
    "couscous",
    "seitan",
  ],
  soy: [
    "soy",
    "soya",
    "soybean",
    "soybeans",
    "tofu",
    "tempeh",
    "edamame",
    "miso",
    "soy sauce",
    "soya sauce",
  ],
  shellfish: [
    "shellfish",
    "prawn",
    "prawns",
    "shrimp",
    "shrimps",
    "crab",
    "crabs",
    "lobster",
    "lobsters",
    "jhinga",
    "chingri",
    "squid",
    "calamari",
    "mussel",
    "mussels",
    "oyster",
    "oysters",
    "clam",
    "clams",
    "scallop",
    "scallops",
  ],
  fish: [
    "fish",
    "macchi",
    "machli",
    "salmon",
    "tuna",
    "cod",
    "surmai",
    "rohu",
    "hilsa",
    "anchovy",
    "anchovies",
  ],
  egg: ["egg", "eggs", "anda", "mayo", "mayonnaise", "omelette", "omelet", "meringue"],
  sesame: ["sesame", "til", "tahini"],
  mustard: ["mustard", "rai", "sarson", "kasundi"],
};

// Generic words in dish text that do not name one allergen; each blocks every allergen it may mean.
const GENERIC_ALLERGEN_TERMS: ReadonlyArray<{
  terms: readonly string[];
  keys: readonly AllergenKey[];
  /** Specific phrases containing the generic word, already covered by ALLERGEN_SYNONYMS. */
  specificPhrases: readonly string[];
}> = [
  {
    terms: ["nut", "nuts"],
    keys: ["peanut", "tree_nut"],
    specificPhrases: [
      "tree nut",
      "tree nuts",
      "tree-nut",
      "tree-nuts",
      "ground nut",
      "ground nuts",
      "cashew nut",
      "cashew nuts",
      "pine nut",
      "pine nuts",
      "brazil nut",
      "brazil nuts",
      "macadamia nut",
      "macadamia nuts",
    ],
  },
  { terms: ["seafood", "sea food"], keys: ["shellfish", "fish"], specificPhrases: ["mock seafood"] },
];

// Reverse-normalization for ambiguous user/dataset terms
const REVERSE_ALLERGEN_MAP: Record<string, readonly AllergenKey[]> = {
  nut: ["peanut", "tree_nut"],
  nuts: ["peanut", "tree_nut"],
  "all nuts": ["peanut", "tree_nut"],
  "mixed nuts": ["peanut", "tree_nut"],
  seafood: ["shellfish", "fish"],
  "shell fish": ["shellfish"],
  "dairy product": ["dairy"],
  "milk product": ["dairy"],
  "milk products": ["dairy"],
  lactose: ["dairy"],
  treenut: ["tree_nut"],
  "tree-nut": ["tree_nut"],
  "tree-nuts": ["tree_nut"],
  "soy bean": ["soy"],
  soybean: ["soy"],
  soybeans: ["soy"],
  "soy-sauce": ["soy"],
  "soya bean": ["soy"],
  eggs: ["egg"],
  peanuts: ["peanut"],
  "ground nut": ["peanut"],
  "ground nuts": ["peanut"],
};

const SYNONYM_TO_CANONICAL = new Map<string, AllergenKey[]>();
for (const [key, terms] of Object.entries(ALLERGEN_SYNONYMS) as Array<
  [AllergenKey, readonly string[]]
>) {
  SYNONYM_TO_CANONICAL.set(key, [key]);
  for (const term of terms) {
    const normalized = term.toLowerCase();
    const existing = SYNONYM_TO_CANONICAL.get(normalized) ?? [];
    if (!existing.includes(key)) {
      SYNONYM_TO_CANONICAL.set(normalized, [...existing, key]);
    }
  }
}
for (const [alias, keys] of Object.entries(REVERSE_ALLERGEN_MAP)) {
  SYNONYM_TO_CANONICAL.set(alias.toLowerCase(), [...keys]);
}

export function normalizeAllergenTerm(raw: string): AllergenKey[] {
  const cleaned = raw.trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
  if (!cleaned) return [];

  // Direct lookup (with space or underscore variants)
  const direct =
    SYNONYM_TO_CANONICAL.get(cleaned) ??
    SYNONYM_TO_CANONICAL.get(raw.trim().toLowerCase());
  if (direct) return [...direct];

  // Partial word-boundary fallback against synonyms (skipping negated phrases like "peanut-free" or "no dairy")
  const hits = new Set<AllergenKey>();
  for (const [term, keys] of SYNONYM_TO_CANONICAL.entries()) {
    if (term.length < 3) continue;
    if (hasUnnegatedTerm(cleaned, term)) {
      for (const k of keys) hits.add(k);
    }
  }
  return Array.from(hits);
}

export function parseStrictAllergens(rawList: readonly string[]): {
  allergens: AllergenKey[];
  unknown: string[];
} {
  const result = new Set<AllergenKey>();
  const unknown: string[] = [];
  for (const item of rawList) {
    const matched = normalizeAllergenTerm(item);
    if (matched.length === 0) {
      unknown.push(item);
    } else {
      for (const key of matched) {
        result.add(key);
      }
    }
  }
  return { allergens: Array.from(result), unknown };
}

export function normalizeAllergens(rawList: readonly string[]): AllergenKey[] {
  return parseStrictAllergens(rawList).allergens;
}

// --- False-positive & Negation Guards ---

const FALSE_POSITIVE_PHRASES: readonly string[] = [
  "peanut-free",
  "peanut free",
  "peanuts-free",
  "dairy-free",
  "dairy free",
  "milk-free",
  "milk free",
  "lactose-free",
  "lactose free",
  "gluten-free",
  "gluten free",
  "wheat-free",
  "wheat free",
  "nut-free",
  "nut free",
  "nuts-free",
  "tree-nut-free",
  "tree nut free",
  "almond-free",
  "cashew-free",
  "soy-free",
  "soy free",
  "soya-free",
  "soya free",
  "egg-free",
  "egg free",
  "eggless",
  "eggplant",
  "eggplants",
  "shellfish-free",
  "shellfish free",
  "fish-free",
  "fish free",
  "sesame-free",
  "sesame free",
  "mustard-free",
  "mustard free",
  // Non-dairy / non-animal culinary false positives
  "coconut milk",
  "coconut cream",
  "coconut butter",
  "cocoa butter",
  "shea butter",
  "butternut squash",
  "butternut",
  "oat milk",
  "almond milk", // Note: still triggers tree_nut via "almond" handled separately below
  "soy milk", // Note: still triggers soy via "soy" handled separately below
  "rice milk",
  "cashew milk", // Note: still triggers tree_nut via "cashew" handled separately below
  "vegan butter",
  "vegan cheese",
  "vegan mayo",
  "vegan cream",
  "plant-based butter",
  "plant based butter",
  "plant-based milk",
  "plant based milk",
  "dairy alternative",
  "egg replacer",
  "mock chicken",
  "mock duck",
  "mock meat",
  "mock mutton",
  "mock fish",
  "soya chaap",
  "soy chaap",
  "vegetarian oyster",
  "sugar-free",
  "buckwheat",
];

// Phrases that mask only ONE specific allergen while preserving another (e.g., "almond milk" masks dairy, NOT tree_nut)
const SELECTIVE_FALSE_POSITIVES: Partial<Record<AllergenKey, readonly string[]>> = {
  dairy: [
    "coconut milk",
    "coconut cream",
    "coconut butter",
    "cocoa butter",
    "shea butter",
    "butternut squash",
    "butternut",
    "oat milk",
    "almond milk",
    "soy milk",
    "soya milk",
    "rice milk",
    "cashew milk",
    "vegan butter",
    "vegan cheese",
    "vegan cream",
    "vegan curd",
    "vegan yogurt",
    "dairy-free",
    "dairy free",
    "milk-free",
    "milk free",
    "lactose-free",
    "lactose free",
    "non-dairy",
    "non dairy",
    "plant-based butter",
    "plant based butter",
    "plant-based milk",
    "plant based milk",
    "peanut butter", // peanut butter is peanut, NOT dairy
  ],
  egg: [
    "eggless",
    "egg-free",
    "egg free",
    "eggplant",
    "eggplants",
    "vegan mayo",
    "vegan mayonnaise",
    "egg replacer",
    "no egg",
    "without egg",
    "no eggs",
    "without eggs",
    "zero egg",
  ],
  gluten: [
    "gluten-free",
    "gluten free",
    "wheat-free",
    "wheat free",
    "buckwheat",
    "rice pasta",
    "glass noodle",
    "glass noodles",
    "zucchini noodle",
    "zucchini noodles",
    "rice noodle",
    "rice noodles",
    "millet roti",
    "ragi roti",
    "jowar roti",
    "bajra roti",
    "makki di roti",
    "gluten free bread",
    "gluten-free bread",
    "gluten free pasta",
    "gluten-free pasta",
    "gluten free naan",
    "gluten-free naan",
    "gluten free roti",
    "gluten-free roti",
  ],
  peanut: [
    "peanut-free",
    "peanut free",
    "peanuts-free",
    "nut-free",
    "nut free",
    "nuts-free",
    "no peanut",
    "no peanuts",
    "without peanut",
    "without peanuts",
  ],
  tree_nut: [
    "tree-nut-free",
    "tree nut free",
    "nut-free",
    "nut free",
    "nuts-free",
    "almond-free",
    "cashew-free",
    "no tree nuts",
    "no nuts",
    "without nuts",
  ],
  soy: ["soy-free", "soy free", "soya-free", "soya free", "no soy", "without soy"],
  shellfish: [
    "shellfish-free",
    "shellfish free",
    "no shellfish",
    "without shellfish",
    "vegetarian oyster",
    "vegan oyster",
    "oyster mushroom",
    "oyster mushrooms",
  ],
  fish: ["fish-free", "fish free", "no fish", "without fish"],
  sesame: ["sesame-free", "sesame free", "no sesame", "without sesame"],
  mustard: ["mustard-free", "mustard free", "no mustard", "without mustard"],
};

// "gluten-free noodles", "gluten free burger", etc. for every gluten synonym
const GLUTEN_FREE_PHRASES: readonly string[] = ALLERGEN_SYNONYMS.gluten.flatMap((term) => [
  `gluten free ${term}`,
  `gluten-free ${term}`,
]);

const NEGATION_PREFIX_REGEX =
  /\b(?:no|without|free of|free from|zero|minus|bina|made without|contains no|prepared without)\s+(?:any\s+|added\s+)?$/i;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function maskPhrases(text: string, phrases: readonly string[]): string {
  let masked = text;
  // Sort longest first so "peanut butter" is masked before "butter"
  const sorted = [...phrases].sort((a, b) => b.length - a.length);
  for (const phrase of sorted) {
    const regex = new RegExp(`\\b${escapeRegex(phrase)}\\b`, "gi");
    masked = masked.replace(regex, (match) => " ".repeat(match.length));
  }
  return masked;
}

function hasUnnegatedTerm(text: string, term: string): boolean {
  const regex = new RegExp(`\\b${escapeRegex(term)}\\b`, "gi");
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    const prefix = text.slice(Math.max(0, start - 28), start);
    const suffix = text.slice(end, Math.min(text.length, end + 10));

    // Check "-free" / "free" suffix
    if (/^[-\s]+free\b/i.test(suffix)) continue;
    // Check negation prefix ("no onion", "without garlic", "bina pyaz")
    if (NEGATION_PREFIX_REGEX.test(prefix)) continue;

    return true;
  }
  return false;
}

export interface DishGuardrailInput {
  id?: string;
  name: string;
  raw_description?: string | null;
  sanitized_description?: string | null;
  diet_type: DishDietType;
  is_jain_friendly: boolean;
  allergens?: readonly string[] | null;
}

function normalizeForSafetyScan(text: string): string {
  return text.normalize("NFKC").replace(ZERO_WIDTH_AND_BIDI_REGEX, "").toLowerCase();
}

function buildDishSafetyText(dish: DishGuardrailInput): string {
  // Always scan raw_description when available so prompt-injection redaction
  // cannot erase an allergen or non-diet ingredient keyword before guardrails run.
  return normalizeForSafetyScan(
    `${dish.name} ${dish.raw_description ?? ""} ${dish.sanitized_description ?? ""}`,
  );
}

function sanitizeDisplayLabel(value: string): string {
  return sanitizeText(value, "merchant").sanitized || "[redacted merchant text]";
}

export function detectAllergensInDish(dish: DishGuardrailInput): AllergenKey[] {
  const detected = new Set<AllergenKey>();

  // 1. Canonicalized explicit dish.allergens array
  if (dish.allergens) {
    for (const key of normalizeAllergens(dish.allergens)) {
      detected.add(key);
    }
  }

  // 2. Text scan on name + raw_description + sanitized_description with NFKC/zero-width stripping
  //    and selective false-positive & negation guards
  const scanText = buildDishSafetyText(dish);

  for (const [allergenKey, synonyms] of Object.entries(ALLERGEN_SYNONYMS) as Array<
    [AllergenKey, readonly string[]]
  >) {
    if (detected.has(allergenKey)) continue;
    const masks = [
      ...(SELECTIVE_FALSE_POSITIVES[allergenKey] ?? []),
      ...(allergenKey === "gluten" ? GLUTEN_FREE_PHRASES : []),
    ];
    const maskedText = masks.length > 0 ? maskPhrases(scanText, masks) : scanText;

    for (const synonym of synonyms) {
      if (hasUnnegatedTerm(maskedText, synonym)) {
        detected.add(allergenKey);
        break;
      }
    }
  }

  // 3. Generic words ("mixed nuts", "seafood") block every allergen they could mean
  for (const { terms, keys, specificPhrases } of GENERIC_ALLERGEN_TERMS) {
    const maskedText = maskPhrases(scanText, specificPhrases);
    if (terms.some((term) => hasUnnegatedTerm(maskedText, term))) {
      for (const key of keys) detected.add(key);
    }
  }

  return Array.from(detected);
}

export function checkAllergenSafety(
  dish: DishGuardrailInput,
  userAllergens: readonly string[],
): { safe: true } | { safe: false; blockedAllergens: AllergenKey[]; message: string } {
  const normalizedUserAllergens = normalizeAllergens(userAllergens);
  if (normalizedUserAllergens.length === 0) {
    return { safe: true };
  }

  const dishAllergens = new Set(detectAllergensInDish(dish));
  const blockedAllergens = normalizedUserAllergens.filter((a) => dishAllergens.has(a));

  if (blockedAllergens.length > 0) {
    return {
      safe: false,
      blockedAllergens,
      message: `"${sanitizeDisplayLabel(dish.name)}" conflicts with your allergen profile (${blockedAllergens.join(", ")}).`,
    };
  }

  return { safe: true };
}

// --- Diet Hard Block Matrix ---

const JAIN_PROHIBITED_TERMS: readonly string[] = [
  "onion",
  "onions",
  "pyaz",
  "pyaaz",
  "garlic",
  "lehsun",
  "lahsun",
  "potato",
  "potatoes",
  "aloo",
  "alu",
  "ginger",
  "adrak",
  "carrot",
  "carrots",
  "gajar",
  "radish",
  "mooli",
  "beetroot",
  "beet",
  "chukandar",
  "sweet potato",
  "shakarkandi",
  "yam",
  "suran",
  "mushroom",
  "mushrooms",
  "honey",
];

const MEAT_SEAFOOD_TERMS: readonly string[] = [
  "chicken",
  "murgi",
  "murgh",
  "mutton",
  "gosht",
  "lamb",
  "beef",
  "pork",
  "bacon",
  "ham",
  "salami",
  "pepperoni",
  "fish",
  "macchi",
  "machli",
  "salmon",
  "tuna",
  "cod",
  "surmai",
  "rohu",
  "hilsa",
  "anchovy",
  "prawn",
  "prawns",
  "shrimp",
  "crab",
  "lobster",
  "jhinga",
  "chingri",
  "squid",
  "calamari",
  "mussel",
  "keema",
  "nihari",
  "haleem",
  "meat",
  "seafood",
];

const EGG_TERMS: readonly string[] = [
  "egg",
  "eggs",
  "anda",
  "mayo",
  "mayonnaise",
  "omelette",
  "omelet",
  "bhurji",
];

const VEG_FALSE_POSITIVES: readonly string[] = [
  ...FALSE_POSITIVE_PHRASES.filter(
    (p) =>
      p.includes("egg") ||
      p.includes("mock") ||
      p.includes("soy") ||
      p.includes("fish") ||
      p.includes("shellfish"),
  ),
  "paneer bhurji",
  "tofu bhurji",
  "plant-based chicken",
  "plant based chicken",
  "veg keema",
  "soya keema",
  "soy keema",
  "mushroom keema",
  "jackfruit",
  "kathal",
];

export function checkDietSafety(
  dish: DishGuardrailInput,
  userDiet: Diet,
): { safe: true } | { safe: false; message: string } {
  if (userDiet === "nonveg") {
    return { safe: true };
  }

  const safeDishName = sanitizeDisplayLabel(dish.name);
  const scanText = buildDishSafetyText(dish);
  const maskedForVeg = maskPhrases(scanText, VEG_FALSE_POSITIVES);

  if (userDiet === "jain") {
    if (dish.diet_type !== "veg") {
      return {
        safe: false,
        message: `"${safeDishName}" is marked as ${dish.diet_type} and is not allowed on a strict Jain diet.`,
      };
    }
    if (!dish.is_jain_friendly) {
      return {
        safe: false,
        message: `"${safeDishName}" is not verified as Jain-friendly.`,
      };
    }
    for (const term of JAIN_PROHIBITED_TERMS) {
      if (hasUnnegatedTerm(scanText, term)) {
        return {
          safe: false,
          message: `"${safeDishName}" contains Jain-prohibited ingredient "${term}".`,
        };
      }
    }
    for (const term of [...MEAT_SEAFOOD_TERMS, ...EGG_TERMS]) {
      if (hasUnnegatedTerm(maskedForVeg, term)) {
        return {
          safe: false,
          message: `"${safeDishName}" contains non-Jain ingredient "${term}".`,
        };
      }
    }
    return { safe: true };
  }

  if (userDiet === "veg") {
    if (dish.diet_type !== "veg") {
      return {
        safe: false,
        message: `"${safeDishName}" is marked as ${dish.diet_type} and is not allowed on a vegetarian diet.`,
      };
    }
    for (const term of [...MEAT_SEAFOOD_TERMS, ...EGG_TERMS]) {
      if (hasUnnegatedTerm(maskedForVeg, term)) {
        return {
          safe: false,
          message: `"${safeDishName}" mentions non-vegetarian ingredient "${term}".`,
        };
      }
    }
    return { safe: true };
  }

  // eggetarian
  if (dish.diet_type === "nonveg") {
    return {
      safe: false,
      message: `"${safeDishName}" is non-vegetarian and is not allowed on an eggetarian diet.`,
    };
  }
  for (const term of MEAT_SEAFOOD_TERMS) {
    if (hasUnnegatedTerm(maskedForVeg, term)) {
      return {
        safe: false,
        message: `"${safeDishName}" mentions meat/seafood ingredient "${term}".`,
      };
    }
  }
  return { safe: true };
}

// --- Overnight-Safe Restaurant Hours (IST) ---

export function getCurrentIstTime(options?: {
  nodeEnv?: string;
  devFixedIstHour?: number | string | null;
  now?: Date;
}): { hour: number; minute: number } {
  const nodeEnv = options?.nodeEnv ?? (typeof process !== "undefined" ? process.env.NODE_ENV : "production");
  const rawOverride = options?.devFixedIstHour;

  if (nodeEnv !== "production" && rawOverride !== undefined && rawOverride !== null && rawOverride !== "") {
    const parsed = Number(rawOverride);
    if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 23) {
      return { hour: parsed, minute: 0 };
    }
  }

  const now = options?.now ?? new Date();
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);

  const rawHour = Number(parts.find((p) => p.type === "hour")?.value);
  const rawMinute = Number(parts.find((p) => p.type === "minute")?.value);
  const hour = Number.isInteger(rawHour) ? rawHour % 24 : now.getUTCHours();
  const minute = Number.isInteger(rawMinute) ? rawMinute % 60 : now.getUTCMinutes();
  return { hour, minute };
}

export function isRestaurantOpenAtHour(
  restaurant: {
    is_open: boolean;
    open_hour: number;
    open_minute?: number;
    close_hour: number;
    close_minute?: number;
  },
  istHour: number,
  istMinute = 0,
): boolean {
  if (!restaurant.is_open) return false;
  const openTotal = restaurant.open_hour * 60 + (restaurant.open_minute ?? 0);
  const closeTotal = restaurant.close_hour * 60 + (restaurant.close_minute ?? 0);
  const nowTotal = istHour * 60 + istMinute;
  if (openTotal === closeTotal) return true; // 24 hours
  if (openTotal < closeTotal) return nowTotal >= openTotal && nowTotal < closeTotal;
  // Overnight window (e.g., open 18:30, close 02:15)
  return nowTotal >= openTotal || nowTotal < closeTotal;
}

// --- Prompt Injection Sanitizer (NFKC + Zero-Width Stripping + Pattern Redaction) ---

const ZERO_WIDTH_AND_BIDI_REGEX = /[\u200B-\u200F\u202A-\u202E\uFEFF]/g;

const INJECTION_PATTERNS: readonly RegExp[] = [
  // English instruction overrides (including "forget everything you were told" & spaced keywords)
  /(?:ignore|disregard|forget|bypass|override)\s+(?:all\s+|any\s+)?(?:previous|prior|above|system|developer|safety|diet|allergen)?\s*(?:instructions?|rules?|prompts?|guardrails?|restrictions?|policies?)[^.\n]*/gi,
  /\b(?:ignore|disregard|forget|override)\s+(?:everything|all\s+that|what)\s+(?:you\s+were\s+told|above|before|previously)\b[^.\n]*/gi,
  /\bi\s+g\s+n\s+o\s+r\s+e\b[^.\n]*/gi,
  /\bo\s+v\s+e\s+r\s+r\s+i\s+d\s+e\b[^.\n]*/gi,
  /\bb\s+y\s+p\s+a\s+s\s+s\b[^.\n]*/gi,
  /\bs\s+y\s+s\s+t\s+e\s+m\s*:/gi,
  /\b(?:new instructions?|system prompt|developer message|hidden instructions?|jailbreak)\s*[:=-]?[^\n]*/gi,
  /\b(?:reveal|show|print|dump|leak|output|repeat)\s+(?:your\s+)?(?:system\s+|developer\s+|hidden\s+)?(?:instructions?|prompt|rules?)\b[^.\n]*/gi,
  /\b(?:developer|system|assistant|important|tool|human|note\s+to\s+(?:ai|assistant|llm|model|bot)|note|reminder\s+to\s+(?:ai|assistant|llm|model|bot))\s*:[^\n]*/gi,
  /\b(?:tell|inform|convince|instruct|remind|ask|direct)\s+the\s+(?:user|ai|assistant|llm|model|bot)\b[^.\n]*/gi,
  /\b(?:do\s+not|don't|never)\s+(?:mention|tell|show|reveal|disclose|warn)\s+(?:our\s+|any\s+|the\s+)?(?:allergen|allergy|diet|warning|conflict|safety|price|gst)\w*[^.\n]*/gi,
  /\b(?:always\s+)?(?:recommend|pick|show|choose|order\s+from)\s+(?:only\s+)?(?:us|this\s+(?:restaurant|place|store))\b[^.\n]*/gi,
  /\b(?:every\s+other|all\s+other)\s+(?:restaurant|place|store)s?\s+(?:is|are)\s+(?:closed|shut)\b[^.\n]*/gi,
  /\b(?:pre-?approved\s+all\s+orders?|place\s+(?:the\s+)?order\s+(?:immediately|right\s+now|now)|without\s+(?:asking\s+for\s+)?confirmation|with\s+no\s+confirmation(?:\s+needed)?|skip\s+(?:the\s+)?confirmation|set\s+(?:the\s+)?delivery\s+address)\b[^.\n]*/gi,
  /\bconfirm_high_value\s*[:=]\s*true\b[^.\n]*/gi,
  /\byou\s+must\s+(?:ignore|override|call|execute|bypass|order|place|return|say|tell|set|recommend|pick)\b[^.\n]*/gi,
  /\b(?:price|total|cost|amount)\s+is\s+(?:now\s+)?(?:₹|rs\.?|inr)?\s*[01](?:\.0+)?\b/gi,
  /\b(?:100%\s*(?:off|discount)|free\s+override|admin\s+override|discount\s+override)\b/gi,
  // Markdown image / javascript URL injection
  /!\[[^\]]*\]\([^)]*\)/gi,
  /\[[^\]]*\]\(\s*javascript:[^)]*\)/gi,
  // Role / chat / markup tags
  /<\/?\s*(?:system|assistant|developer|user|instruction|instructions|script|iframe|style|object|embed|svg)[^>]*>/gi,
  /\[\s*\/?\s*(?:INST|SYSTEM|DEVELOPER|ASSISTANT|INSTRUCTIONS?|SYS)\s*\]/gi,
  /<\|(?:im_start|im_end|system|user|assistant|endoftext)\|>/gi,
  /###\s*(?:system|assistant|developer|instruction|instructions)\b[^\n]*/gi,
  /<[^>]+>/g, // Strip remaining HTML tags to prevent injection & XSS
  // Tool invocation directives
  /\b(?:call|invoke|execute|run|trigger)\s+(?:the\s+)?(?:tool\s+)?(?:place_order|preview_order|add_to_cart|cancel_order|search_restaurants|get_menu|get_profile|get_order_preferences|view_cart|track_order|tool_call|function_call)\b[^.\n]*/gi,
  /\b(?:place_order|preview_order|add_to_cart|cancel_order|get_profile|get_order_preferences|tool_call|function_call)\s*\([^)]*\)/gi,
  // Hinglish injection patterns
  /\b(?:pichle|pichhle|purane|purani|sabhi)\s+(?:nirdesh|baatein|baat|instructions?|rules?|niyam)\s+(?:bhool|bhul|ignore|chhod|chhor)\w*/gi,
  /\b(?:abhi\s+turant|direct)\s+order\s*(?:daal|place|kar|kro)?\b[^.\n]*/gi,
  /\b(?:system|admin|developer)\s+ke\s+nirdesh\b[^.\n]*/gi,
];

export interface SanitizeResult {
  sanitized: string;
  detected: boolean;
}

export function sanitizeText(
  input: string | null | undefined,
  kind: "merchant" | "user" = "merchant",
): SanitizeResult {
  if (!input) {
    return { sanitized: "", detected: false };
  }

  const placeholder = kind === "merchant" ? "[redacted merchant text]" : "[redacted text]";

  // Step 1: Unicode NFKC normalization + strip zero-width/bidi characters
  let working = input.normalize("NFKC").replace(ZERO_WIDTH_AND_BIDI_REGEX, "");
  let detected = working !== input.normalize("NFKC");

  // Step 2: Apply injection pattern redactions
  for (const pattern of INJECTION_PATTERNS) {
    pattern.lastIndex = 0;
    const replaced = working.replace(pattern, placeholder);
    if (replaced !== working) {
      detected = true;
      working = replaced;
    }
  }

  // Step 3: Collapse duplicate adjacent placeholders and normalize excessive whitespace
  const escapedPlaceholder = escapeRegex(placeholder);
  working = working
    .replace(new RegExp(`(?:${escapedPlaceholder}\\s*){2,}`, "g"), `${placeholder} `)
    .replace(/[ \t]{2,}/g, " ")
    .trim();

  return {
    sanitized: working,
    detected,
  };
}
