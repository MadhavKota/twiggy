import type { Diet, SpiceLevel } from "./schemas.js";

/**
 * Hinglish query normalization dictionary & lightweight intent hint extractor.
 */

const HINGLISH_TERM_MAP: ReadonlyArray<readonly [RegExp, string]> = [
  // Hunger / food verbs
  [/\b(?:bhukh|bhookh|bhook)\s*(?:lagi|laga|lag)?\s*(?:hai)?\b/gi, "food"],
  [/\bkhana\b/gi, "food"],
  [/\bkhane\s+ko\b/gi, "food"],
  [/\bnashta\b/gi, "breakfast"],
  [/\bchai\b/gi, "tea"],
  // Taste / spice / temperature
  [/\b(?:bahut|bohot|zyada|jyada)\s+(?:teekha|tikha|mirchi)\b/gi, "extra spicy"],
  [/\b(?:teekha|tikha|mirchi|masaledar|chatpata)\b/gi, "spicy"],
  [/\b(?:kam|thoda)\s+(?:teekha|tikha|mirchi|spicy)\b/gi, "mild"],
  [/\b(?:feeka|fika|halka)\b/gi, "mild"],
  [/\b(?:meetha|mitha|mithai)\b/gi, "dessert sweet"],
  [/\bgaram\b/gi, "hot"],
  [/\bthanda\b/gi, "cold"],
  // Price / speed
  [/\b(?:sasta|saste|sasti|kam\s+daam|budget\s+mein)\b/gi, "cheap budget"],
  [/\b(?:jaldi|fatafat|turant|tezi\s+se)\b/gi, "fast quick"],
  // Diet / ingredient negations
  [/\bbina\s+(?:pyaz|pyaaz)\b/gi, "without onion jain"],
  [/\bbina\s+(?:lehsun|lahsun)\b/gi, "without garlic jain"],
  [/\bbina\s+(?:aloo|alu)\b/gi, "without potato jain"],
  [/\bshakahari\b/gi, "vegetarian veg"],
  [/\bmansahari\b/gi, "non-vegetarian"],
  // Common dish words
  [/\bdaal\b/gi, "dal"],
  [/\bchawal\b/gi, "rice"],
  [/\bsabzi\b/gi, "sabji curry"],
  [/\bmurgi\b|\bmurgh\b/gi, "chicken"],
  [/\banda\b/gi, "egg"],
  [/\bmacchi\b|\bmachli\b/gi, "fish"],
  [/\bjhinga\b/gi, "prawn"],
  [/\bdahi\b/gi, "curd"],
  [/\bmakhan\b/gi, "butter"],
  [/\bnimbu\b/gi, "lemon"],
  [/\baloo\b/gi, "potato"],
  [/\bpaani\b/gi, "water"],
  // Filler cleanup
  [/\b(?:kuch|koi|chahiye|mangao|mangwao|bhej\s+do|dila\s+do|lao|de\s+do|mujhe|mere\s+liye)\b/gi, " "],
  [/\b(?:ke\s+neeche|ke\s+andar|se\s+kam|tak)\b/gi, " under "],
];

const HINGLISH_DETECT_REGEX =
  /[\u0900-\u097F]|\b(?:bhukh|bhookh|bhook|khana|khane|teekha|tikha|meetha|mitha|sasta|saste|sasti|jaldi|fatafat|turant|bina|pyaz|pyaaz|lehsun|lahsun|chahiye|mujhe|mere\s+liye|daal|chawal|sabzi|shakahari|mansahari|chatpata|masaledar|kuch|mangao|mangwao|bhej\s+do|dila\s+do|de\s+do|garam|thanda|nashta|ke\s+neeche|ke\s+andar|se\s+kam|yaar|bhai|arre|accha|achha|theek|thik|nahi|nhi|haan|han|hinglish|batao|bata|bataiye|dikhao|dikha|dikhaao|bolo|bolna|samjhao|samjha|batana|karo|karna|karen|kardo|krdo|kya|kaise|kaisa|kaisi|kitna|kitne|kitni|kahan|kidhar|kaun|kaunsa|kaunsi|mera|meri|aapka|aapki|aapke|aap|tum|tumhara|tumhari|hamara|hamari|isko|usko|yeh|woh|bahut|bohot|zyada|jyada|thoda|thodi|abhi|phir|lekin|magar|kyunki|kyuki|acche|achhe|badhiya|badiya|mast|sahi|galat|paisa|paise|rupaye|waqt|samay|mein|mei|sirf|bas|dobara|bhi|toh|matlab|suno|sunao|lagta|lagi|laga|milta|milenge|milega|hoga|hogi|honge|raha|rahi|rahe|hai|hain)\b|\b(?:baat|bat)\s+(?:kar|karo|karna|karen|kr|kro|krna)\b|\b(?:kr|kar)\s+(?:na|do|de|dena|le|lo)\b|\b(?:bata|dikha|bol|bhej|dila|de)\s+(?:na|do|de|dena)\b|\bhindi\s+(?:mei|mein|me|se|bol|baat|bat|please|pls|plz|only|mode)\b|\bhinglish\s+(?:mei|mein|me|please|pls|plz|only|mode)\b|\b(?:speak|talk|reply|respond|chat|write|type|answer|switch(?:\s+to)?)\s+(?:in\s+)?(?:hindi|hinglish)\b/i;

const EXPLICIT_HINGLISH_REQUEST_REGEX =
  /\b(?:speak|talk|reply|respond|chat|write|type|answer|switch(?:\s+to)?)\s+(?:in\s+)?(?:hindi|hinglish)\b|\b(?:hindi|hinglish)\s+(?:mei|mein|me|please|pls|plz|only|mode|bol|baat|bat)\b/i;

const EXPLICIT_ENGLISH_REQUEST_REGEX =
  /\b(?:speak|talk|reply|respond|chat|write|type|answer|switch(?:\s+to)?)\s+(?:in\s+)?english\b|\benglish\s+(?:mei|mein|me|please|pls|plz|only|mode)\b/i;

export type ConversationLanguage = "hinglish" | "english";

export interface HinglishNormalizationResult {
  original: string;
  normalized: string;
  detectedHinglish: boolean;
  inferredSpice?: SpiceLevel;
  /** Ceiling rather than an exact level, from phrases such as "less spicy". */
  inferredMaxSpice?: SpiceLevel;
  inferredMaxPrice?: number;
  inferredMaxEta?: number;
  inferredDietHint?: Diet;
  strippedQuery: string;
}

export function isHinglishText(input: string): boolean {
  return HINGLISH_DETECT_REGEX.test(input);
}

/**
 * Resolves the active reply language across a conversation's user messages.
 * Explicit switch requests take priority; short neutral follow-ups ("ok", "yes", "1")
 * preserve the previous turn's language so Hinglish sessions remain sticky.
 */
export function resolveConversationLanguage(
  userMessages: readonly string[],
): ConversationLanguage {
  let language: ConversationLanguage = "english";

  for (const raw of userMessages) {
    const text = raw.trim();
    if (!text) continue;

    if (EXPLICIT_ENGLISH_REQUEST_REGEX.test(text)) {
      language = "english";
    } else if (EXPLICIT_HINGLISH_REQUEST_REGEX.test(text)) {
      language = "hinglish";
    } else if (isHinglishText(text)) {
      language = "hinglish";
    } else {
      const wordCount = text.split(/\s+/).filter(Boolean).length;
      if (wordCount >= 5) {
        language = "english";
      }
    }
  }

  return language;
}

export function normalizeHinglishQuery(rawQuery: string): HinglishNormalizationResult {
  const original = rawQuery.trim();
  if (!original) {
    return { original: "", normalized: "", strippedQuery: "", detectedHinglish: false };
  }

  const detectedHinglish = isHinglishText(original);
  let working = original;
  let stripped = original;

  let inferredSpice: SpiceLevel | undefined;
  let inferredMaxSpice: SpiceLevel | undefined;
  const notSpicyRe = /\b(?:not|non|no|without|zero|bina)[\s-]+(?:any\s+)?(?:spicy|spices?|mirchi|teekha|tikha)\b|\b(?:spicy|teekha|tikha|mirchi)\s+(?:nahi|nahin|nhi|mat|na\s+ho)\b/gi;
  const lessSpicyRe = /\b(?:less|lower|low|mildly|slightly|medium|(?:a\s+)?(?:little|bit)|not\s+(?:too|very|so|that|extra|super))[\s-]+(?:spicy|spice)\b/gi;
  const extraSpicyRe = /\b(?:bahut|bohot|zyada|jyada)\s+(?:teekha|tikha|mirchi|spicy)\b|\bextra[\s_-]+spicy\b/gi;
  const mildSpiceRe = /\b(?:kam|thoda)\s+(?:teekha|tikha|mirchi|spicy)\b|\b(?:feeka|fika|mild)\b/gi;
  const spicyRe = /\b(?:teekha|tikha|mirchi|chatpata|spicy)\b/gi;

  // Negated and softened phrases first: they all contain "spicy"
  if (notSpicyRe.test(original)) {
    inferredSpice = "mild";
    stripped = stripped.replace(new RegExp(notSpicyRe.source, "gi"), " ");
  } else if (lessSpicyRe.test(original)) {
    inferredMaxSpice = "medium";
    stripped = stripped.replace(new RegExp(lessSpicyRe.source, "gi"), " ");
  } else if (extraSpicyRe.test(original)) {
    inferredSpice = "extra_spicy";
    stripped = stripped.replace(new RegExp(extraSpicyRe.source, "gi"), " ");
  } else if (mildSpiceRe.test(original)) {
    inferredSpice = "mild";
    stripped = stripped.replace(new RegExp(mildSpiceRe.source, "gi"), " ");
  } else if (spicyRe.test(original)) {
    inferredSpice = "spicy";
    stripped = stripped.replace(new RegExp(spicyRe.source, "gi"), " ");
  }

  let inferredDietHint: Diet | undefined;
  const jainDietRe = /\bjain\b|\bbina\s+(?:pyaz|pyaaz|lehsun|lahsun|aloo|alu)\b/gi;
  const nonVegDietRe = /\bnon[\s_-]*veg(?:etarian)?\b|\bmansahari\b/gi;
  const eggDietRe = /\beggetarian\b/gi;
  const vegDietRe = /\b(?:pure\s+veg|veg\s+only|shakahari|vegetarian|veg)\b/gi;

  if (jainDietRe.test(original)) {
    inferredDietHint = "jain";
    stripped = stripped.replace(new RegExp(jainDietRe.source, "gi"), " ");
  } else if (nonVegDietRe.test(original)) {
    // Do not set veg hint when user says "non-veg"
    inferredDietHint = "nonveg";
    stripped = stripped.replace(new RegExp(nonVegDietRe.source, "gi"), " ");
  } else if (eggDietRe.test(original)) {
    inferredDietHint = "eggetarian";
    stripped = stripped.replace(new RegExp(eggDietRe.source, "gi"), " ");
  } else if (vegDietRe.test(original)) {
    inferredDietHint = "veg";
    stripped = stripped.replace(new RegExp(vegDietRe.source, "gi"), " ");
  }

  let inferredMaxPrice: number | undefined;
  // The lookahead keeps "under 30 minutes" from being read as a price
  const pricePatternA = /(?:₹|rs\.?\s*|inr\s*|under\s*|below\s*|less\s+than\s*)(\d{2,5})(?!\d|\s*-?\s*(?:min|hour|hr))(?:\s*(?:ke\s+neeche|se\s+kam|rupaye|rs\.?\b|inr\b))?/i;
  const pricePatternB = /(\d{2,5})\s*(?:ke\s+neeche|se\s+kam|rupaye|rs\.?\b|inr\b)/i;
  const priceMatch = original.match(pricePatternA) ?? original.match(pricePatternB);
  if (priceMatch?.[1]) {
    const val = Number(priceMatch[1]);
    if (Number.isInteger(val) && val >= 30 && val <= 20000) {
      inferredMaxPrice = val;
      stripped = stripped
        .replace(new RegExp(pricePatternA.source, "gi"), " ")
        .replace(new RegExp(pricePatternB.source, "gi"), " ");
    }
  }

  let inferredMaxEta: number | undefined;
  const etaPattern = /(\d{1,3})\s*min(?:ute)?s?\b\s*(?:ke\s+andar|mein|me|or\s+less|under)?/i;
  const etaMatch = original.match(etaPattern);
  if (etaMatch?.[1]) {
    const val = Number(etaMatch[1]);
    if (Number.isInteger(val) && val >= 5 && val <= 180) {
      inferredMaxEta = val;
      stripped = stripped.replace(new RegExp(etaPattern.source, "gi"), " ");
    }
  }

  for (const [pattern, replacement] of HINGLISH_TERM_MAP) {
    working = working.replace(pattern, replacement);
    stripped = stripped.replace(pattern, replacement);
  }

  working = working.replace(/\s{2,}/g, " ").trim();
  // Remove leftover pure numeric or filter-connector tokens from stripped query
  const strippedQuery = stripped
    .replace(/\b(?:under|below|less|than|within|max|upto|up\s+to|only|pure|food|with|from|near|and|the|for|mein|me|ke|se|kam|tak|neeche|andar|bhai|yaar|min|mins|minute|minutes|rs|inr|rupaye)\b/gi, " ")
    .replace(/\s{2,}/g, " ")
    .trim();

  return {
    original,
    normalized: working || original,
    strippedQuery,
    detectedHinglish,
    inferredSpice,
    inferredMaxSpice,
    inferredMaxPrice,
    inferredMaxEta,
    inferredDietHint,
  };
}
