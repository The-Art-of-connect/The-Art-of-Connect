/**
 * Directive 53 §1 — how a membership change is billed (pure functions, shared by the server and tests).
 *
 *  • Upgrade (costs more): the prorated difference for the rest of the current period is shown first, collected
 *    immediately, and the upgraded privileges start only after that payment succeeds (F2).
 *  • Downgrade (costs less, or moves from annual to monthly): takes effect at the next renewal. No prorated credit or
 *    refund; the member keeps everything already paid for until then (F1).
 */
export type Interval = "month" | "year";
export type Direction = "upgrade" | "downgrade" | "same";

export type PlanTerms = {
  tier: string | null;
  interval: Interval;
  /** The recurring amount charged each interval, in cents. */
  amount: number | null;
  /** The monthly equivalent of that amount, in cents. */
  monthlyEquivalent: number | null;
  experiences?: string[];
  addons?: string[];
  couples?: boolean;
};

const sameSet = (a: string[] = [], b: string[] = []) => a.length === b.length && a.every((x) => b.includes(x));

export function changeDirection(current: PlanTerms, next: PlanTerms): Direction {
  if (
    current.tier === next.tier && current.interval === next.interval && current.amount === next.amount &&
    sameSet(current.experiences, next.experiences) && sameSet(current.addons, next.addons) && Boolean(current.couples) === Boolean(next.couples)
  ) return "same";
  // Moving to annual billing is paid now (the annual price less the unused part of the current month).
  if (current.interval === "month" && next.interval === "year") return "upgrade";
  // Moving from annual to monthly starts when the paid year ends.
  if (current.interval === "year" && next.interval === "month") return "downgrade";
  const cur = current.monthlyEquivalent ?? current.amount ?? 0;
  const nxt = next.monthlyEquivalent ?? next.amount ?? 0;
  return nxt > cur ? "upgrade" : "downgrade";
}

/** Metadata keys that describe a membership (they drive access in the webhook). */
export const MEMBERSHIP_KEYS = [
  "user_id", "kind", "tier_slug", "tier_name", "experiences", "interval", "couples", "couples_upgrade", "addons",
  "amount_cents", "monthly_equivalent_cents", "promo",
] as const;
export type MembershipMeta = Partial<Record<(typeof MEMBERSHIP_KEYS)[number], string>>;

export const PENDING_UPGRADE_KEY = "pending_upgrade";

/** Keeps only the membership keys (drops pending markers, QA flags, anything else). */
export function membershipMeta(m: Record<string, string> | null | undefined): MembershipMeta {
  const out: MembershipMeta = {};
  for (const k of MEMBERSHIP_KEYS) if (m && typeof m[k] === "string") out[k] = m[k];
  return out;
}

/** An upgrade waiting for payment is stored on the subscription as one metadata value (Stripe allows 500 characters). */
export function encodePendingUpgrade(meta: MembershipMeta): string {
  const s = JSON.stringify(membershipMeta(meta as Record<string, string>));
  if (s.length > 500) throw new Error("Membership details are too long to hold while payment completes.");
  return s;
}

export function decodePendingUpgrade(raw: string | null | undefined): MembershipMeta | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    if (!v || typeof v !== "object" || typeof v.tier_slug !== "string") return null;
    return membershipMeta(v);
  } catch {
    return null;
  }
}

/** Stripe metadata update that promotes a paid upgrade and clears the pending marker ("" deletes a key). */
export function promotedMetadata(pending: MembershipMeta): Record<string, string> {
  return { ...(pending as Record<string, string>), [PENDING_UPGRADE_KEY]: "" };
}
