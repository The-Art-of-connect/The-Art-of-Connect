// Unit tests for the membership package pricing engine. Run: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  annualIncentiveLabel, eliteCatalogueBenefits, matchPackage, normalizeSelection, quote, selectionFromQuery, selectionToQuery,
  type MembershipPackage, type PricingCatalogue,
} from "../src/lib/pricing.ts";

// Test-only catalogue. Real prices come from the Owner Portal, never from code.
// Original package prices are used where known; the rest are test values.
const pkg = (p: Partial<MembershipPackage> & Pick<MembershipPackage, "slug" | "category" | "experiences">): MembershipPackage => ({
  name: p.slug, tagline: "", description: "", love_track: null, benefits: [], highlight: null,
  monthly_price_cents: null, annual_price_cents: null, annual_months_charged: null, onboarding_fee_cents: null, ...p,
});
const cat = (over: Partial<PricingCatalogue> = {}): PricingCatalogue => ({
  published: true, preview: false, currency: "usd", annual_months_charged: 10, minimum_member_age: 40,
  couples_upgrade: { name: "Couples upgrade", description: "", monthly_price_cents: 2000 },
  referral_reward: null,
  experiences: [],
  packages: [
    pkg({ slug: "professional-society", category: "single", experiences: ["business"], monthly_price_cents: 2999 }),
    pkg({ slug: "personal-society", category: "single", experiences: ["relationships"], love_track: "single", monthly_price_cents: 3999 }),
    pkg({ slug: "couples-membership", category: "single", experiences: ["relationships"], love_track: "couple", monthly_price_cents: 5999 }), // test value
    pkg({ slug: "dual-society", category: "bundle", experiences: ["business", "relationships"], monthly_price_cents: 5999, onboarding_fee_cents: 2500 }), // fee: test value
    pkg({ slug: "executive-private", category: "exclusive", experiences: ["business", "counseling", "relationships"], monthly_price_cents: 9999 }),
    pkg({ slug: "elite-concierge", category: "exclusive", experiences: ["business", "counseling", "relationships"], monthly_price_cents: 24999, annual_price_cents: 249990 }),
  ],
  addons: [
    { slug: "concierge", name: "Concierge", description: "", billing: "monthly", audience: "member", requires_experience: null, eligibility: null, price_cents: 1000 },
    { slug: "portrait", name: "Profile portrait", description: "", billing: "one_time", audience: "member", requires_experience: "relationships", eligibility: null, price_cents: 9900 },
  ],
  professional_packages: [],
  ...over,
});
const sel = (experiences: ("business" | "counseling" | "relationships")[], extra: Partial<Parameters<typeof quote>[1]> = {}) =>
  ({ experiences, interval: "month" as const, couples: false, addons: [] as string[], ...extra });

test("original prices: The Professional Society $29.99 and The Personal Society $39.99", () => {
  assert.equal(quote(cat(), sel(["business"])).monthlyTotal, 2999);
  const love = quote(cat(), sel(["relationships"]));
  assert.equal(love.pkg?.slug, "personal-society");
  assert.equal(love.monthlyTotal, 3999);
});

test("Dual Society: Business + Love is $59.99 and shows the saving versus separate memberships", () => {
  const q = quote(cat(), sel(["relationships", "business"]));
  assert.equal(q.pkg?.slug, "dual-society");
  assert.equal(q.monthlyTotal, 5999);
  assert.equal(q.separateMonthly, 2999 + 3999);
  assert.equal(q.bundleSavingsMonthly, 2999 + 3999 - 5999);
});

test("directive 52: a couple adds the individual Couples Experience to their Free foundation, never a joint package", () => {
  const q = quote(cat(), sel(["relationships"], { couples: true }));
  assert.equal(q.pkg?.slug, "free");
  assert.equal(q.couplesMonthly, 2000);
  assert.equal(q.monthlyTotal, 2000);
});

test("directive 52: a couple in business pays Professional plus the Couples Experience, not Dual Society plus Couples", () => {
  const q = quote(cat(), sel(["business", "relationships"], { couples: true }));
  assert.equal(q.pkg?.slug, "professional-society");
  assert.equal(q.couplesMonthly, 2000);
  assert.equal(q.monthlyTotal, 2999 + 2000);
});

test("membership access v2: The Art of Becoming is free, so choosing it never changes the paid membership", () => {
  assert.equal(quote(cat(), sel(["business", "counseling"])).pkg?.slug, "professional-society");
  assert.equal(quote(cat(), sel(["business", "counseling", "relationships"])).pkg?.slug, "dual-society");
  const onlyFree = quote(cat(), sel(["counseling"]));
  assert.equal(onlyFree.pkg, null);
  assert.equal(onlyFree.priced, false);
});

test("annual billing: 12 months for the price of 10", () => {
  const q = quote(cat(), sel(["business"], { interval: "year" }));
  assert.equal(q.monthsCharged, 10);
  assert.equal(q.annualTotal, 29990);
  assert.equal(q.recurringTotal, 29990);
  assert.equal(q.annualSavings, 2999 * 2);
});

test("a package's fixed annual price overrides the incentive", () => {
  const q = quote(cat(), sel([], { package: "elite-concierge", interval: "year" }));
  assert.equal(q.annualTotal, 249990);
});

test("exclusive memberships: Executive Private $99.99 and Elite Concierge $249.99 include all three", () => {
  const ex = quote(cat(), sel([], { package: "executive-private" }));
  assert.equal(ex.monthlyTotal, 9999);
  assert.deepEqual(normalizeSelection(cat(), sel([], { package: "executive-private" })).experiences, ["business", "counseling", "relationships"]);
  assert.equal(quote(cat(), sel(["business"], { package: "elite-concierge" })).monthlyTotal, 24999);
  // An unknown or non-exclusive "package" is ignored.
  assert.equal(matchPackage(cat(), sel(["business"], { package: "dual-society" })).pkg?.slug, "professional-society");
});

test("onboarding fee and one-time add-ons are due today; monthly add-ons recur", () => {
  const q = quote(cat(), sel(["business", "relationships"], { addons: ["concierge", "portrait"] }));
  assert.equal(q.pkg?.slug, "dual-society");
  assert.equal(q.monthlyTotal, 5999 + 1000);
  assert.equal(q.oneTimeTotal, 2500 + 9900);
  assert.equal(q.dueToday, 5999 + 1000 + 2500 + 9900);
});

test("promotions apply to the first period, optionally only to chosen packages", () => {
  const promo = { code: "FOUNDING", description: null, percent_off: 20, amount_off_cents: null, applies_to_tiers: ["dual-society"] };
  assert.equal(quote(cat(), sel(["business", "relationships"]), promo).promotionDiscount, 1200);
  assert.equal(quote(cat(), sel(["business"]), promo).promotionDiscount, 0);
});

test("unpublished pricing → package still matched, every amount null", () => {
  const draft = cat({ packages: cat().packages.map((p) => ({ ...p, monthly_price_cents: null })) });
  const q = quote(draft, sel(["business", "relationships"]));
  assert.equal(q.pkg?.slug, "dual-society");
  assert.equal(q.priced, false);
  assert.equal(q.dueToday, null);
});

test("selection is normalized: duplicates, unknown add-ons and couples-without-Love removed", () => {
  const n = normalizeSelection(cat(), { experiences: ["relationships", "business", "business"] as never, interval: "month", couples: true, addons: ["concierge", "nope", "concierge"] });
  assert.deepEqual(n.experiences, ["business", "relationships"]);
  assert.deepEqual(n.addons, ["concierge"]);
  // Directive 52: choosing the Couples Experience brings In Love (as a couple) with it.
  const c = normalizeSelection(cat(), sel(["business"], { couples: true }));
  assert.equal(c.couples, true);
  assert.deepEqual(c.experiences, ["business", "relationships"]);
});

test("shareable links round-trip, including exclusive packages", () => {
  const s = { experiences: ["business", "relationships"] as never, interval: "year" as const, couples: true, addons: ["concierge"], package: null };
  assert.deepEqual(selectionFromQuery(Object.fromEntries(new URLSearchParams(selectionToQuery(s)))), s);
  const e = selectionFromQuery(Object.fromEntries(new URLSearchParams(selectionToQuery({ ...s, package: "executive-private" }))));
  assert.equal(e.package, "executive-private");
});

test("annual incentive label", () => {
  assert.equal(annualIncentiveLabel(10), "12 months for the price of 10");
  assert.equal(annualIncentiveLabel(12), null);
});

test("couples keep the couples experience at every level: Executive Private takes the Couples upgrade; Elite Concierge includes it", () => {
  const withUpgrade = cat({ couples_upgrade: { name: "Couples upgrade", description: "", monthly_price_cents: 1000 } });
  const ex = matchPackage(withUpgrade, sel([], { package: "executive-private", couples: true }));
  assert.equal(ex.pkg?.slug, "executive-private");
  assert.equal(ex.needsCouplesUpgrade, true);
  const q = quote(withUpgrade, sel([], { package: "executive-private", couples: true }));
  assert.equal(q.couplesMonthly, 1000);
  // Without an approved Couples upgrade price, nothing is priced (never invented).
  assert.equal(quote(cat({ couples_upgrade: { name: "Couples upgrade", description: "", monthly_price_cents: null } }), sel([], { package: "executive-private", couples: true })).priced, false);
});

test("Elite comparison copy uses the configured allowance and current launch states", () => {
  const legacy = [
    "All Singles, Couples and Business services",
    "Unlimited Journey AI text-based conversations (fair use applies)",
    "300 Journey live voice minutes a month; additional minutes available at our cost",
    "Journey Private Sessions included",
  ];
  assert.deepEqual(eliteCatalogueBenefits(legacy, 2500, true, true), [
    legacy[0],
    "$25 monthly Journey allowance, measured at actual AI cost",
    "Journey Live (voice) — Coming soon",
    "Journey Private Sessions — Coming soon",
  ]);
  assert.deepEqual(eliteCatalogueBenefits(legacy, 2750, false, false), [
    legacy[0],
    "$27.50 monthly Journey allowance, measured at actual AI cost",
    "Journey Live (voice) uses your monthly Journey allowance",
    legacy[3],
  ]);
  assert.equal(eliteCatalogueBenefits(legacy, null, true, true)[1], "Monthly Journey allowance, measured at actual AI cost");
});

// ── Directive 52: approved prices and the Build Your Own Membership catalog ──────────────────────────────────────────
const addon = (slug: string, price: number, included_in: string[], purchasable = true) =>
  ({ slug, name: slug, description: "", billing: "monthly" as const, audience: "member" as const, requires_experience: null, eligibility: null, price_cents: price, included_in, purchasable });
const ALL4 = ["executive-private", "elite-concierge"];
const d52 = (): PricingCatalogue => cat({
  couples_upgrade: { name: "Couples Experience", description: "", monthly_price_cents: 1999 },
  packages: [
    pkg({ slug: "professional-society", category: "single", experiences: ["business"], monthly_price_cents: 4999 }),
    pkg({ slug: "personal-society", category: "single", experiences: ["relationships"], love_track: "single", monthly_price_cents: 3999 }),
    pkg({ slug: "dual-society", category: "bundle", experiences: ["business", "relationships"], monthly_price_cents: 6999 }),
    pkg({ slug: "executive-private", category: "exclusive", experiences: ["business", "counseling", "relationships"], monthly_price_cents: 9999 }),
    pkg({ slug: "elite-concierge", category: "exclusive", experiences: ["business", "counseling", "relationships"], monthly_price_cents: 24999, all_access: true }),
  ],
  addons: [
    addon("couples-experience", 1999, ["elite-concierge"]),
    addon("singles-experience", 3999, ["personal-society", "dual-society", ...ALL4]),
    addon("professional-experience", 4999, ["professional-society", "dual-society", ...ALL4]),
    addon("connect-360", 2999, ALL4, false),
    addon("my-intelligence-office", 2499, ALL4, false),
    addon("capital-funding", 1999, ALL4, false),
    addon("career-advancement", 1499, ["professional-society", "dual-society", ...ALL4], false),
  ],
});

test("directive 52: approved monthly and annual prices (annual = 10 months)", () => {
  const year = (s: Parameters<typeof quote>[1]) => quote(d52(), { ...s, interval: "year" }).annualTotal;
  assert.equal(quote(d52(), sel(["relationships"])).monthlyTotal, 3999);
  assert.equal(year(sel(["relationships"])), 39990);
  assert.equal(quote(d52(), sel(["business"])).monthlyTotal, 4999);
  assert.equal(year(sel(["business"])), 49990);
  assert.equal(quote(d52(), sel(["business", "relationships"])).monthlyTotal, 6999);
  assert.equal(year(sel(["business", "relationships"])), 69990);
  assert.equal(quote(d52(), sel([], { package: "executive-private" })).monthlyTotal, 9999);
  assert.equal(year(sel([], { package: "executive-private" })), 99990);
  assert.equal(quote(d52(), sel([], { package: "elite-concierge" })).monthlyTotal, 24999);
  assert.equal(year(sel([], { package: "elite-concierge" })), 249990);
});

test("directive 52: one Couples Experience at $19.99 whichever way it is chosen; included in Elite", () => {
  const fromCatalog = quote(d52(), sel([], { addons: ["couples-experience"] }));
  const fromToggle = quote(d52(), sel(["relationships"], { couples: true }));
  assert.equal(fromCatalog.monthlyTotal, 1999);
  assert.equal(fromToggle.monthlyTotal, 1999);
  assert.equal(fromCatalog.addonsMonthly, 0, "never billed again as a separate add-on line");
  assert.equal(quote(d52(), sel([], { package: "executive-private", couples: true })).monthlyTotal, 9999 + 1999);
  assert.equal(quote(d52(), sel([], { package: "elite-concierge", addons: ["couples-experience"] })).monthlyTotal, 24999);
});

test("directive 52: Singles and Professional add-ons resolve to the lowest genuine package, never double billed", () => {
  const both = quote(d52(), sel(["business"], { addons: ["singles-experience"] }));
  assert.equal(both.pkg?.slug, "dual-society");
  assert.equal(both.monthlyTotal, 6999);
  const again = quote(d52(), sel(["business"], { addons: ["professional-experience"] }));
  assert.equal(again.pkg?.slug, "professional-society");
  assert.equal(again.monthlyTotal, 4999, "Professional already includes the Professional Experience");
});

test("directive 52: add-ons awaiting the founder's confirmation are listed but never charged", () => {
  for (const slug of ["connect-360", "my-intelligence-office", "capital-funding", "career-advancement"]) {
    const n = normalizeSelection(d52(), sel(["business"], { addons: [slug] }));
    assert.deepEqual(n.addons, [], slug);
    assert.equal(quote(d52(), sel(["business"], { addons: [slug] })).monthlyTotal, 4999, slug);
  }
});

test("directive 52: an included add-on is never charged, even if a request asks for it", () => {
  const open = d52();
  open.addons = open.addons.map((a) => ({ ...a, purchasable: true }));
  assert.equal(quote(open, sel([], { package: "executive-private", addons: ["connect-360", "capital-funding"] })).monthlyTotal, 9999);
  assert.equal(quote(open, sel(["business"], { addons: ["career-advancement"] })).monthlyTotal, 4999);
  assert.equal(quote(open, sel(["relationships"], { addons: ["connect-360"] })).monthlyTotal, 3999 + 2999);
});

test("directive 52: Elite is never charged for any included service, even if every add-on were for sale", () => {
  const open = d52();
  open.addons = open.addons.map((a) => ({ ...a, purchasable: true }));
  const q = quote(open, sel([], { package: "elite-concierge", couples: true, addons: open.addons.map((a) => a.slug) }));
  assert.equal(q.monthlyTotal, 24999);
  assert.equal(q.addonsMonthly, 0);
  assert.equal(q.couplesMonthly, 0);
});

test("directive 52: an independently purchased Couples Experience needs no membership upgrade", () => {
  const n = normalizeSelection(d52(), sel([], { addons: ["couples-experience"] }));
  assert.deepEqual(n.experiences, ["relationships"], "In Love (as a couple) is granted with the add-on");
  const q = quote(d52(), n);
  assert.equal(q.pkg?.slug, "free");
  assert.equal(q.dueToday, 1999);
});
