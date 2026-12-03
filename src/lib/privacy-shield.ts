/**
 * The Art of Connect Safety Shield: personal information detection (founder directives 19 §17, 52 §5 and 53 §4).
 *
 * One rule set, two places. The database function public.shield_findings() refuses these categories on every guarded
 * table (the authority); this module mirrors the same patterns so server actions can explain the refusal before
 * anything is sent. The patterns below are written in PostgreSQL regular-expression syntax (\y is a word boundary)
 * and are converted for JavaScript; tests/privacy-shield.test.ts checks that each one appears, character for
 * character, in supabase/migrations/20270210000003_d53_personal_information_protection.sql.
 *
 * Detection is never perfect. Members can report anything the Shield misses (reason "private_information").
 */

export const CATEGORIES = ["email", "phone", "ssn", "card", "bank", "credentials", "address", "location", "social"] as const;
export type Category = (typeof CATEGORIES)[number];

/** The words a member sees for each category. */
export const CATEGORY_LABEL: Record<Category, string> = {
  email: "a personal email address",
  phone: "a telephone number",
  ssn: "a Social Security number",
  card: "a card or account number",
  bank: "bank details",
  credentials: "login details",
  address: "a home or street address",
  location: "a precise location (coordinates, a map link or where you live)",
  social: "a social media handle or contact link",
};

type Rule = { category: Category; pattern: string; caseInsensitive: boolean };

// Platform names used with handles. "x", "wa" and "tg" are too ambiguous on their own, so they count only after an
// explicit request such as "DM me on x".
const PLATFORM = "(?:ig|insta|instagram|tiktok|tik\\s*tok|snap|snapchat|twitter|telegram|whatsapp|kik|threads|fb|facebook|messenger|discord|signal|wechat|linkedin|onlyfans)";
const PLATFORM_ANY = "(?:ig|insta|instagram|tiktok|tik\\s*tok|snap|snapchat|twitter|x|telegram|tg|whatsapp|wa|kik|threads|fb|facebook|messenger|discord|signal|wechat|linkedin|onlyfans)";
// A handle: written with @, or containing a dot, underscore or digits (so ordinary words after "is" are not handles).
const HANDLE = "(?:@[a-z0-9._]{2,30}|[a-z][a-z0-9]*[._][a-z0-9._]*[a-z0-9]|[a-z]+[0-9]+[a-z0-9._]*)";
// Words that make "5 miles down the road" or "a 20 minute drive" ordinary sentences rather than addresses.
const NOT_STREET = "(?!(?:miles?|mi|mins?|minutes?|hours?|hrs?|km|kilometers?|kilometres?|blocks?|steps?|times?|years?|yrs?|days?|weeks?|months?|people|wheel|the|my|our|your|this|that|a|an|of|and|or|down|up|along|across|on|in|at|to|from|more|other|great|best|new)\\y)";
const PLUS = "[23456789CFGHJMPQRVWX]";

export const RULES: readonly Rule[] = [
  // Email addresses, including "name at gmail dot com".
  { category: "email", pattern: "[a-z0-9._%+-]+@[a-z0-9.-]+\\.[a-z]{2,}", caseInsensitive: true },
  { category: "email", pattern: "\\y[a-z0-9._%+-]+\\s*[\\[(]?\\s*at\\s*[\\])]?\\s*(?:gmail|googlemail|yahoo|ymail|hotmail|outlook|icloud|aol|protonmail|proton|live|msn)\\s*[\\[(]?\\s*(?:dot|\\.)\\s*[\\])]?\\s*(?:com|net|me|co)\\y", caseInsensitive: true },
  // Telephone numbers: North American, international (+ or 00), national trunk formats, and numbers introduced as such.
  { category: "phone", pattern: "(\\+?1[\\s.-]?)?\\(?\\y\\d{3}\\)?[\\s.-]?\\d{3}[\\s.-]?\\d{4}\\y", caseInsensitive: false },
  { category: "phone", pattern: "(?:\\+|\\y00)\\d{1,3}[\\s.-]?\\(?\\d{1,4}\\)?(?:[\\s.-]?\\d{2,4}){2,4}", caseInsensitive: false },
  { category: "phone", pattern: "(?:^|[^0-9.,/:$])0\\d{2,4}[\\s.-]?\\d{3,4}[\\s.-]?\\d{3,4}\\y", caseInsensitive: false },
  { category: "phone", pattern: "\\y(?:call|text|phone|cell|mobile|tel|whatsapp|number)\\y[^0-9]{0,20}\\+?\\d(?:[\\s().-]?\\d){6,}", caseInsensitive: true },
  // Identity and financial information (unchanged since directive 19).
  { category: "ssn", pattern: "\\y\\d{3}-\\d{2}-\\d{4}\\y", caseInsensitive: false },
  { category: "card", pattern: "\\y(?:\\d[ -]?){13,19}\\y", caseInsensitive: false },
  { category: "bank", pattern: "(routing|account|acct)\\s*(number|no\\.?|#)?\\s*[:#]?\\s*\\d{6,}", caseInsensitive: true },
  { category: "credentials", pattern: "\\y(password|passcode|pin|login)\\s*(is|:|=)\\s*\\S+", caseInsensitive: true },
  // Residential and street addresses.
  { category: "address", pattern: `\\y\\d{1,6}[a-z]?\\s+(?:${NOT_STREET}[a-z0-9.'-]+\\s+){1,3}(?:street|st|avenue|ave|road|rd|boulevard|blvd|drive|dr|lane|ln|terrace|parkway|pkwy|highway|hwy|crescent|court|ct|trail|trl)\\y`, caseInsensitive: true },
  { category: "address", pattern: "\\y(?:i|we)\\s+(?:live|reside|stay|am\\s+staying|are\\s+staying)\\s+(?:at|on)\\s+(?:number\\s+|no\\.?\\s*)?\\d", caseInsensitive: true },
  { category: "address", pattern: "\\y(?:my|our)\\s+(?:home\\s+|house\\s+|residential\\s+|mailing\\s+|street\\s+|apartment\\s+)?address\\s*(?:is|:)", caseInsensitive: true },
  { category: "address", pattern: "\\yp\\.?\\s*o\\.?\\s*box\\s+\\d+", caseInsensitive: true },
  { category: "address", pattern: ",\\s*[A-Z]{2}\\s+\\d{5}(?:-\\d{4})?\\y", caseInsensitive: false },
  { category: "address", pattern: "\\y[A-Z]{1,2}\\d[A-Z\\d]?\\s+\\d[A-Z]{2}\\y", caseInsensitive: false },
  // Precise locations: coordinates, map links, plus codes, what3words and "where I live" descriptions.
  { category: "location", pattern: "-?\\y\\d{1,2}\\.\\d{4,}\\s*,\\s*-?\\d{1,3}\\.\\d{4,}", caseInsensitive: false },
  { category: "location", pattern: "\\d{1,3}\\s*°\\s*\\d{1,2}\\s*['′]", caseInsensitive: false },
  { category: "location", pattern: "(?:google\\.[a-z.]{2,6}/maps|maps\\.google\\.|goo\\.gl/maps|maps\\.app\\.goo\\.gl|maps\\.apple\\.com|waze\\.com/|openstreetmap\\.org|bing\\.com/maps|what3words\\.com|w3w\\.co/)", caseInsensitive: true },
  { category: "location", pattern: `\\y(?=${PLUS}*[CFGHJMPQRVWX])${PLUS}{4,8}\\+${PLUS}{2,3}\\y`, caseInsensitive: false },
  { category: "location", pattern: "///[a-z]+\\.[a-z]+\\.[a-z]+", caseInsensitive: true },
  { category: "location", pattern: "\\y(?:i|we)\\s+live\\s+(?:right\\s+)?(?:next\\s+door\\s+to|next\\s+to|across\\s+(?:the\\s+street\\s+)?from|around\\s+the\\s+corner\\s+from|down\\s+the\\s+(?:street|road|block)\\s+from|on\\s+the\\s+corner\\s+of|at\\s+the\\s+corner\\s+of)\\y", caseInsensitive: true },
  { category: "location", pattern: "\\ymy\\s+(?:exact|precise|live|current)\\s+location\\y", caseInsensitive: true },
  // Social media handles and contact links.
  { category: "social", pattern: "\\y(?:instagram|tiktok|facebook|snapchat|whatsapp|telegram|linkedin|twitter|threads|onlyfans|discord)\\.(?:com|net|me|gg|org)\\y", caseInsensitive: true },
  { category: "social", pattern: "(?:^|[^a-z0-9.-])(?:www\\.)?(?:x\\.com|fb\\.com|fb\\.me|m\\.me|wa\\.me|t\\.me|lnkd\\.in|instagr\\.am|kik\\.me|signal\\.me|discord\\.gg)/", caseInsensitive: true },
  { category: "social", pattern: `\\y(?:dm|message|msg|text|add|follow|find|reach|contact|hit|ping)\\s+(?:me|us)\\s+(?:up\\s+)?(?:on|at|via|over|through)\\s+${PLATFORM_ANY}\\y`, caseInsensitive: true },
  { category: "social", pattern: `\\y(?:my|our)\\s+${PLATFORM}\\s*(?:handle|username|user\\s*name|account|id|name)?\\s*(?:is|:|-)\\s*${HANDLE}`, caseInsensitive: true },
  { category: "social", pattern: `\\y${PLATFORM}\\s*(?:handle|username|id)?\\s*[:=]\\s*${HANDLE}`, caseInsensitive: true },
  { category: "social", pattern: `\\y${PLATFORM}\\s*@[a-z0-9._]{2,30}`, caseInsensitive: true },
  { category: "social", pattern: `@[a-z0-9._]{2,30}\\s*(?:(?:on|at|via|in)\\s+${PLATFORM_ANY}\\y|\\(\\s*${PLATFORM_ANY}\\s*\\))`, caseInsensitive: true },
];

/** The PostgreSQL word boundary \y becomes \b in JavaScript; everything else in these patterns means the same in both. */
export const toJs = (pattern: string, caseInsensitive: boolean) => new RegExp(pattern.replace(/\\y/g, "\\b"), caseInsensitive ? "i" : "");
const COMPILED = RULES.map((r) => ({ category: r.category, re: toJs(r.pattern, r.caseInsensitive) }));

/**
 * The private-information categories found in a text, in a stable order. `allow` lists categories a designated field
 * may legitimately hold (for example a business telephone in an approved public business contact field).
 */
export function findPrivate(text: string | null | undefined, allow: readonly Category[] = []): Category[] {
  if (!text) return [];
  const found = new Set<Category>();
  for (const { category, re } of COMPILED) if (!found.has(category) && !allow.includes(category) && re.test(text)) found.add(category);
  return CATEGORIES.filter((c) => found.has(c));
}

/** Checks several fields at once; each is checked separately so two fields never combine into one match. */
export function findPrivateIn(fields: (string | null | undefined)[], allow: readonly Category[] = []): Category[] {
  const all = new Set(fields.flatMap((f) => findPrivate(f, allow)));
  return CATEGORIES.filter((c) => all.has(c));
}

const list = (items: string[]) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);

/** A respectful refusal that says what was found and why (the member's text is never stored or repeated). */
export function privacyMessage(categories: readonly string[]): string {
  const known = categories.filter((c): c is Category => (CATEGORIES as readonly string[]).includes(c));
  const what = known.length ? list(known.map((c) => CATEGORY_LABEL[c])) : "personal contact or account details";
  return `For your privacy and safety, this wasn't shared: it appears to include ${what}. Personal contact details, home addresses, exact locations and social media handles can't be posted here. Please remove them and try again. Businesses can request an approved public business contact on their Professional Society profile.`;
}

/** Reads the categories from a database refusal ("SAFETY_SHIELD:phone,address"); null when the error is something else. */
export function shieldCategories(err: string | null | undefined): Category[] | null {
  const m = /SAFETY_SHIELD:([a-z_,]+)/.exec(err ?? "");
  if (!m) return null;
  return m[1].split(",").filter((c): c is Category => (CATEGORIES as readonly string[]).includes(c));
}

/** Where a refusal happened, as a short code (never the member's words). Must match public.privacy_refusals.surface. */
export const SURFACE = /^[a-z0-9_.-]{2,60}$/;
