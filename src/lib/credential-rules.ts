/**
 * Professional Credential Intelligence (directive 53 §5): rule resolution.
 *
 * Mirrors counseling.resolve_credential_requirement in
 * supabase/migrations/20270210000004_d53_professional_credential_intelligence.sql, which is what actually enforces
 * submission, approval and booking. This copy lets the Owner Portal preview a draft rules version and is unit tested.
 *
 *  • Rules key on STABLE service codes. A service's display name can change; its code never does, so renaming a
 *    service cannot bypass a check.
 *  • Unknown service, unknown jurisdiction, no active rules, no matching rule or an ambiguous tie all resolve to
 *    "review" (administrative + legal review). Nothing resolves to "allowed" by default.
 *  • Several jurisdictions (provider location and each client location) are checked separately; any "review" makes
 *    the combination need review.
 *  • Seeded rules are structure only and need qualified legal review. This module never asserts real-world law.
 *
 * Pure module: safe for server, client and tests.
 */
export type Requirement = "licensed" | "conditional" | "experience_based" | "review";
export type CredentialKind = "license" | "registration" | "certification" | "degree" | "other";
export type Profession = "licensed_clinical" | "coach" | "mentor" | "other_nonclinical";
export type ServiceCategory = "clinical" | "regulated" | "varies" | "unregulated";

export type CredentialRule = {
  profession: Profession | "*";
  serviceCode: string;
  jurisdiction: string; // '*', a country ('US') or a subdivision ('US-NY')
  requirement: Requirement;
  credentialKinds: CredentialKind[];
  requiresInsurance: boolean;
  legalReviewStatus?: "needs_legal_review" | "legally_reviewed";
};
export type Service = { code: string; name: string; category: ServiceCategory; active?: boolean };

export type Resolution = {
  requirement: Requirement;
  credentialKinds: CredentialKind[];
  requiresInsurance: boolean;
  reason: "rule" | "rule_requires_review" | "unknown_service" | "unknown_jurisdiction" | "no_active_rules" | "no_rule" | "ambiguous";
  rule?: CredentialRule;
};

export const JURISDICTION_PATTERN = /^[A-Z]{2}(-[A-Z0-9]{1,3})?$/;

/** The starter service catalog (codes are permanent; names are display text). Mirrors the migration seed. */
export const SERVICE_CATALOG: readonly Service[] = [
  { code: "individual", name: "Individual counseling", category: "clinical" },
  { code: "couples", name: "Couples counseling", category: "clinical" },
  { code: "family", name: "Family counseling", category: "clinical" },
  { code: "initial_consultation", name: "Initial counseling consultation", category: "clinical" },
  { code: "specialized", name: "Specialized counseling", category: "clinical" },
  { code: "legal_services", name: "Legal services", category: "regulated" },
  { code: "public_accounting", name: "Public accounting (CPA) services", category: "regulated" },
  { code: "investment_advice", name: "Investment advice", category: "regulated" },
  { code: "insurance_services", name: "Insurance services", category: "regulated" },
  { code: "real_estate_services", name: "Real estate brokerage", category: "regulated" },
  { code: "dietitian_services", name: "Dietitian and nutrition services", category: "varies" },
  { code: "tax_preparation", name: "Tax preparation", category: "varies" },
  { code: "bookkeeping", name: "Bookkeeping", category: "unregulated" },
  { code: "life_coaching", name: "Life coaching (nonclinical)", category: "unregulated" },
  { code: "relationship_coaching", name: "Relationship coaching (nonclinical)", category: "unregulated" },
  { code: "executive_coaching", name: "Executive coaching", category: "unregulated" },
  { code: "career_coaching", name: "Career coaching", category: "unregulated" },
  { code: "business_consulting", name: "Business consulting", category: "unregulated" },
  { code: "resume_services", name: "Résumé services", category: "unregulated" },
  { code: "speaking", name: "Speaking", category: "unregulated" },
  { code: "mentoring", name: "Mentoring", category: "unregulated" },
];

export const US_JURISDICTIONS: readonly string[] = ["AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA",
  "KS", "KY", "LA", "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI",
  "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY"].map((s) => `US-${s}`);

/** The version 1 starter rules (all need legal review), derived from the catalog exactly as the migration does. */
export function starterRules(catalog: readonly Service[] = SERVICE_CATALOG): CredentialRule[] {
  return catalog.map((s) => ({
    profession: "*",
    serviceCode: s.code,
    jurisdiction: "*",
    requirement: s.category === "clinical" || s.category === "regulated" ? "licensed" : s.category === "unregulated" ? "experience_based" : s.code === "tax_preparation" ? "conditional" : "review",
    credentialKinds: s.category === "clinical" ? ["license"] : s.category === "regulated" ? ["license", "registration"] : s.code === "tax_preparation" ? ["registration", "certification"] : [],
    requiresInsurance: s.category === "clinical",
    legalReviewStatus: "needs_legal_review",
  }));
}

const review = (reason: Resolution["reason"]): Resolution => ({ requirement: "review", credentialKinds: [], requiresInsurance: false, reason });

/** Requirement for one profession + service code + jurisdiction. */
export function resolveOne(
  rules: readonly CredentialRule[] | null,
  input: { profession: string; serviceCode: string; jurisdiction: string | null | undefined },
  ctx: { catalog?: readonly Service[]; knownJurisdictions?: readonly string[] } = {},
): Resolution {
  const catalog = ctx.catalog ?? SERVICE_CATALOG;
  const known = ctx.knownJurisdictions ?? US_JURISDICTIONS;
  if (!catalog.some((s) => s.code === input.serviceCode && s.active !== false)) return review("unknown_service");
  const j = input.jurisdiction ?? "";
  if (!JURISDICTION_PATTERN.test(j) || !known.includes(j)) return review("unknown_jurisdiction");
  if (!rules) return review("no_active_rules");
  const country = j.split("-")[0];
  const scored = rules
    .filter((r) => r.serviceCode === input.serviceCode && (r.profession === input.profession || r.profession === "*") && [j, country, "*"].includes(r.jurisdiction))
    .map((r) => ({ r, score: (r.profession === input.profession ? 1 : 0) + (r.jurisdiction === j ? 4 : r.jurisdiction === country ? 2 : 0) }));
  if (!scored.length) return review("no_rule");
  const top = Math.max(...scored.map((s) => s.score));
  const best = scored.filter((s) => s.score === top);
  const variants = new Set(best.map(({ r }) => `${r.requirement}|${[...r.credentialKinds].join(",")}|${r.requiresInsurance}`));
  if (variants.size > 1) return review("ambiguous");
  const r = best[0].r;
  return { requirement: r.requirement, credentialKinds: r.credentialKinds, requiresInsurance: r.requiresInsurance, reason: r.requirement === "review" ? "rule_requires_review" : "rule", rule: r };
}

const STRICTNESS: Record<Requirement, number> = { experience_based: 0, conditional: 1, licensed: 2, review: 3 };

/** Every jurisdiction checked separately; the overall requirement is the strictest, and any review means review. */
export function resolveRequirement(
  rules: readonly CredentialRule[] | null,
  input: { profession: string; serviceCode: string; jurisdictions: (string | null | undefined)[] },
  ctx: { catalog?: readonly Service[]; knownJurisdictions?: readonly string[] } = {},
): { overall: Requirement; perJurisdiction: { jurisdiction: string; resolution: Resolution }[] } {
  const list = [...new Set(input.jurisdictions.map((j) => j ?? ""))];
  if (!list.length) return { overall: "review", perJurisdiction: [] };
  const perJurisdiction = list.map((jurisdiction) => ({ jurisdiction, resolution: resolveOne(rules, { ...input, jurisdiction }, ctx) }));
  const overall = perJurisdiction.reduce<Requirement>((acc, p) => (STRICTNESS[p.resolution.requirement] > STRICTNESS[acc] ? p.resolution.requirement : acc), "experience_based");
  return { overall, perJurisdiction };
}

/** Member-facing explanation of each requirement. Never implies approval or permission to practice. */
export const REQUIREMENT_LABEL: Record<Requirement, string> = {
  licensed: "License or registration required, verified with the issuing authority",
  conditional: "Credential required depending on the service, verified before activation",
  experience_based: "Reviewed on training and experience (no occupational license for this activity)",
  review: "Requirements uncertain: administrative and legal review required",
};

/** Booking and approval reason codes from the database, in plain language. */
export function credentialGapMessage(code: string | undefined): string | null {
  const m = code ?? "";
  if (m.includes("CLIENT_JURISDICTION_REQUIRED")) return "Tell us the state you'll be in during the session; your counselor must be authorized there.";
  if (m.includes("CREDENTIAL_REVIEW_REQUIRED")) return "This service isn't available for your location yet. Its requirements are being reviewed.";
  if (m.includes("CREDENTIAL_MISSING")) return "This counselor isn't authorized for this service in your state.";
  if (m.includes("CREDENTIAL_EXPIRED")) return "This counselor's credential for your state needs renewal before new appointments.";
  if (m.includes("CREDENTIAL_UNVERIFIED")) return "This counselor's credential for your state is still being verified.";
  if (m.includes("INSURANCE_")) return "This counselor's professional insurance needs to be verified before new appointments.";
  return null;
}
