// Directive 53 §1 (F1, F2): how a membership change is billed. Run: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  changeDirection, decodePendingUpgrade, encodePendingUpgrade, membershipMeta, promotedMetadata, PENDING_UPGRADE_KEY,
} from "../src/lib/membership-change.ts";

const singles = { tier: "personal-society", interval: "month" as const, amount: 3999, monthlyEquivalent: 3999, experiences: ["relationships"] };
const dual = { tier: "dual-society", interval: "month" as const, amount: 6999, monthlyEquivalent: 6999, experiences: ["business", "relationships"] };
const professional = { tier: "professional-society", interval: "month" as const, amount: 4999, monthlyEquivalent: 4999, experiences: ["business"] };

test("F2: a membership that costs more is an upgrade (paid now, active after payment)", () => {
  assert.equal(changeDirection(singles, dual), "upgrade");
  assert.equal(changeDirection(professional, { ...professional, tier: "professional-society", amount: 6998, monthlyEquivalent: 6998, couples: true, experiences: ["business", "relationships"] }), "upgrade");
});

test("F1: a membership that costs less is a downgrade (at the next renewal, no credit)", () => {
  assert.equal(changeDirection(dual, professional), "downgrade");
  assert.equal(changeDirection(dual, singles), "downgrade");
});

test("Switching to annual is paid now; switching from annual to monthly waits for the paid year to end", () => {
  assert.equal(changeDirection(singles, { ...singles, interval: "year", amount: 39990, monthlyEquivalent: 3333 }), "upgrade");
  assert.equal(changeDirection({ ...singles, interval: "year", amount: 39990, monthlyEquivalent: 3333 }, singles), "downgrade");
});

test("Choosing the current membership again is no change", () => {
  assert.equal(changeDirection(dual, { ...dual, experiences: ["relationships", "business"] }), "same");
});

test("A lateral change at the same price is never charged now (treated as taking effect at renewal)", () => {
  assert.equal(changeDirection(singles, { ...singles, tier: "free", couples: true, amount: 3999, monthlyEquivalent: 3999 }), "downgrade");
});

test("An upgrade waiting for payment carries only membership details and round-trips", () => {
  const meta = { user_id: "u1", kind: "member", tier_slug: "dual-society", tier_name: "Dual Society", experiences: "business,relationships", interval: "month", couples: "0", couples_upgrade: "0", addons: "", amount_cents: "6999", monthly_equivalent_cents: "6999", promo: "" };
  const raw = encodePendingUpgrade({ ...meta, qa_sandbox: "1" } as never);
  assert.ok(raw.length <= 500);
  assert.deepEqual(decodePendingUpgrade(raw), meta);
  assert.equal(decodePendingUpgrade("not json"), null);
  assert.equal(decodePendingUpgrade(JSON.stringify({ kind: "member" })), null);
  const promoted = promotedMetadata(meta);
  assert.equal(promoted[PENDING_UPGRADE_KEY], "", "promotion clears the pending marker");
  assert.equal(promoted.tier_slug, "dual-society");
});

test("membershipMeta drops everything that is not a membership key", () => {
  assert.deepEqual(membershipMeta({ tier_slug: "x", checkout_claim: "c", pending_upgrade: "{}" }), { tier_slug: "x" });
});
