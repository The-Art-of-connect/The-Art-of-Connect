import { safeReturn } from "@/lib/gate";

import { NextResponse, type NextRequest } from "next/server";
import type Stripe from "stripe";
import { z } from "zod";
import { getViewer, isStaff } from "@/lib/auth";
import { checkPromotion, getCatalogue } from "@/lib/catalogue";
import { env } from "@/lib/env";
import { EXPERIENCES } from "@/lib/experiences";
import { getLaunchState } from "@/lib/launch";
import { normalizeSelection, quote } from "@/lib/pricing";
import { TRIAL_DAYS, firstChargeDate, formatChargeDate, trialEligiblePackage } from "@/lib/trial";
import { getStripe } from "@/lib/stripe";
import { allInEffect } from "@/lib/legal";
import { acceptanceStatement, autoRenewalStatement, checkoutDocs } from "@/lib/legal-requirements";
import { clientMeta } from "@/lib/security";
import { formatMoney } from "@/lib/pricing";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
const returnPath = (raw: string | undefined) => { try { return safeReturn(raw ? decodeURIComponent(raw) : null) ?? "/app"; } catch { return "/app"; } };

const body = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("member"),
    selection: z.object({
      experiences: z.array(z.enum(["business", "counseling", "relationships"])).max(3),
      interval: z.enum(["month", "year"]),
      couples: z.boolean(),
      addons: z.array(z.string().max(40)).max(20),
      package: z.string().max(40).nullable().optional(),
    }),
    promo: z.string().max(40).optional(),
    accept: z.literal(true, { message: "Please accept the membership agreements and automatic renewal terms." }),
  }),
  z.object({ kind: z.literal("professional"), package: z.string().max(40), interval: z.enum(["month", "year"]).default("month"), accept: z.literal(true) }),
]);

/**
 * Starts Stripe Checkout for ONE unified subscription. Every amount is
 * recalculated here from the owner's published pricing — nothing the browser
 * sends about prices is trusted. Before payments launch, only staff can use
 * it, and only with Stripe test keys.
 */
export async function POST(request: NextRequest) {
  const viewer = await getViewer();
  if (!viewer) return NextResponse.json({ error: "Please sign in first." }, { status: 401 });

  const launch = await getLaunchState();
  const staffTest = isStaff(viewer) && !launch.payments_live;
  if (!launch.payments_live && !staffTest) return NextResponse.json({ error: "Membership payments open soon." }, { status: 403 });
  const { stripe, reason, isLive } = await getStripe();
  if (!stripe) return NextResponse.json({ error: reason }, { status: 503 });
  if (isLive && !launch.payments_live) return NextResponse.json({ error: "Live payments have not been authorized." }, { status: 403 });

  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues.find((i) => i.path.includes("accept")) ? "Please accept the agreements and automatic renewal terms to continue." : "Invalid request." }, { status: 400 });

  // Staff may test with draft prices; everyone else needs published pricing.
  // Owner testing sessions see the same draft prices the owner is testing.
  const catalogue = await getCatalogue(staffTest || Boolean(launch.testSession));
  if (!catalogue.published && !catalogue.preview) return NextResponse.json({ error: "Pricing has not been published yet." }, { status: 409 });
  const currency = catalogue.currency;
  const recurring = (interval: "month" | "year") => ({ interval });

  let lineItems: Stripe.Checkout.SessionCreateParams.LineItem[] = [];
  let metadata: Record<string, string> = { user_id: viewer.id, ...(launch.testSession ? { owner_test: "1" } : {}) };
  let discounts: Stripe.Checkout.SessionCreateParams.Discount[] | undefined;
  // 15-day trial: once per member, every paid membership except Elite. A card is always collected.
  let trial = false;

  if (parsed.data.kind === "member") {
    if (viewer.accountType === "member" && !viewer.ageEligible) return NextResponse.json({ error: "Age eligibility has not been confirmed for this account." }, { status: 403 });
    const selection = normalizeSelection(catalogue, parsed.data.selection);
    // Directive 52: one membership subscription per member. A member who already holds one changes it (Change membership)
    // rather than starting a second subscription that would bill the same experiences twice.
    const held = createAdminClient();
    const { data: mayStart } = held ? await held.rpc("can_start_membership_checkout", { p: viewer.id }) : { data: false };
    if (mayStart !== true) return NextResponse.json({ error: "You already have a membership. Use Change membership to add or adjust it; you are never billed twice for the same experience." }, { status: 409 });
    // Directive 53 §2: a current photograph is required at enrollment (the enrollment page shows the same step). An
    // expired photograph never affects an existing membership; this applies only to starting one.
    const self = await createClient();
    const { data: photo } = self ? await self.rpc("my_profile_photo") : { data: null };
    if (!(photo as { current?: boolean } | null)?.current) return NextResponse.json({ error: "Please add a current photograph of yourself before enrolling. You can do this on My Story.", photoRequired: true }, { status: 409 });
    const promo = parsed.data.promo ? await checkPromotion(parsed.data.promo) : null;
    const q = quote(catalogue, selection, promo);
    if (!q.priced || !q.pkg || q.recurringTotal == null) return NextResponse.json({ error: "This membership is not available yet." }, { status: 409 });
    const pkg = q.pkg;
    // Elite Concierge is BY INVITATION ONLY: an accepted, unexpired invitation is required (also enforced in the database).
    if (pkg.slug === "elite-concierge") {
      const admin = createAdminClient();
      const { data: allowed } = admin ? await admin.rpc("elite_checkout_allowed", { p_user: viewer.id }) : { data: false };
      if (!allowed) return NextResponse.json({ error: "Elite Concierge unlocks once your qualification is verified. Apply or continue your Elite application." }, { status: 403 });
    }
    const admin = createAdminClient();
    // One-time charges (an onboarding fee or one-time add-ons) would be billed immediately, so they aren't combined with a trial.
    const oneTime = Boolean(q.onboardingFee) || catalogue.addons.some((x) => !pkg.all_access && selection.addons.includes(x.slug) && x.billing === "one_time" && x.price_cents);
    trial = !oneTime && trialEligiblePackage(pkg.slug) && Boolean(admin && (await admin.rpc("trial_available", { p: viewer.id })).data);
    // Affirmative acceptance of the published agreements and the automatic-renewal terms, recorded before payment.
    const docs = checkoutDocs(selection.experiences, pkg.love_track === "couple" || (q.couplesMonthly ?? 0) > 0);
    if (!launch.testSession && !(await allInEffect(docs))) return NextResponse.json({ error: "Our membership agreements are being finalized. Payments open soon." }, { status: 409 });
    // Test accounts accept draft agreements that aren't in effect yet, so there is nothing legal to record.
    const renewal = autoRenewalStatement({ packageName: pkg.name, amount: formatMoney(q.recurringTotal, catalogue.currency) ?? "", interval: selection.interval, ...(trial ? { trialDays: TRIAL_DAYS, firstCharge: formatChargeDate(firstChargeDate()) } : {}) });
    const accepted = launch.testSession ? true : await recordCheckoutAcceptance(docs, renewal);
    if (!accepted) return NextResponse.json({ error: "We couldn’t record your acceptance. Please try again." }, { status: 500 });

    const names = selection.experiences.map((e) => EXPERIENCES[e].name);
    const extras = [q.couplesMonthly ? catalogue.couples_upgrade.name : null, ...(pkg.all_access ? [] : catalogue.addons.filter((a) => selection.addons.includes(a.slug) && a.billing === "monthly").map((a) => a.name))].filter(Boolean);
    lineItems.push({
      quantity: 1,
      price_data: {
        currency,
        unit_amount: q.recurringTotal,
        recurring: recurring(selection.interval),
        product_data: { name: pkg.name, description: [names.join(" · "), ...extras].join(" + "), metadata: { role: "membership" } },
      },
    });
    if (q.onboardingFee) {
      lineItems.push({ quantity: 1, price_data: { currency, unit_amount: q.onboardingFee, product_data: { name: `${pkg.name} onboarding` } } });
    }
    for (const a of catalogue.addons.filter((x) => !pkg.all_access && selection.addons.includes(x.slug) && x.billing === "one_time" && x.price_cents)) {
      lineItems.push({ quantity: 1, price_data: { currency, unit_amount: a.price_cents!, product_data: { name: a.name } } });
    }
    if (q.promotionDiscount && promo) {
      const coupon = await stripe.coupons.create({ amount_off: q.promotionDiscount, currency, duration: "once", name: promo.code });
      discounts = [{ coupon: coupon.id }];
    }
    metadata = {
      ...metadata,
      kind: "member",
      tier_slug: pkg.slug,
      tier_name: pkg.name,
      // All-inclusive packages grant every experience they include, partner access at no charge and no add-ons.
      experiences: (pkg.all_access ? pkg.experiences : selection.experiences).join(","),
      interval: selection.interval,
      couples: selection.couples ? "1" : "0",
      couples_upgrade: q.couplesMonthly || (pkg.all_access && selection.couples) ? "1" : "0",
      addons: pkg.all_access ? "" : selection.addons.join(","),
      amount_cents: String(q.recurringTotal),
      monthly_equivalent_cents: String(selection.interval === "year" ? Math.round(q.annualTotal! / 12) : q.monthlyTotal!),
      promo: promo?.code ?? "",
      trial: trial ? "1" : "0",
    };
  } else {
    // Professional packages: only approved professionals may subscribe.
    const supabase = (await createClient())!;
    const { data: counselor } = await supabase.schema("counseling").from("counselors").select("is_verified, professional_type").eq("user_id", viewer.id).maybeSingle();
    if (!counselor?.is_verified) return NextResponse.json({ error: "Your professional application must be approved first." }, { status: 403 });
    const pkg = catalogue.professional_packages.find((p) => p.slug === (parsed.data as { package: string }).package);
    if (!pkg || pkg.monthly_price_cents == null) return NextResponse.json({ error: "Package unavailable." }, { status: 404 });
    if (!pkg.eligible_types.includes(counselor.professional_type)) return NextResponse.json({ error: "This package isn’t available for your professional type." }, { status: 403 });
    const interval = parsed.data.interval;
    const proDocs = ["professional-agreement", "subscription-auto-renewal", "refund-policy"];
    if (!launch.testSession && !(await allInEffect(proDocs))) return NextResponse.json({ error: "The Professional Provider Agreement is being finalized. Subscriptions open soon." }, { status: 409 });
    const months = Number(catalogue.annual_months_charged ?? 12);
    const amount = interval === "year" ? Math.round(pkg.monthly_price_cents * months) : pkg.monthly_price_cents;
    if (!(await recordCheckoutAcceptance(proDocs, autoRenewalStatement({ packageName: pkg.name, amount: formatMoney(amount, currency) ?? "", interval })))) {
      return NextResponse.json({ error: "We couldn’t record your acceptance. Please try again." }, { status: 500 });
    }
    lineItems = [{ quantity: 1, price_data: { currency, unit_amount: amount, recurring: recurring(interval), product_data: { name: pkg.name, metadata: { role: "membership" } } } }];
    if (pkg.onboarding_fee_cents) lineItems.push({ quantity: 1, price_data: { currency, unit_amount: pkg.onboarding_fee_cents, product_data: { name: `${pkg.name} onboarding` } } });
    metadata = { ...metadata, kind: "professional", tier_slug: pkg.slug, tier_name: pkg.name, experiences: "", interval, couples: "0", addons: "", amount_cents: String(amount), monthly_equivalent_cents: String(interval === "year" ? Math.round(amount / 12) : amount), promo: "" };
  }

  // Directive 53 F3: one membership checkout at a time. The database serializes this member's checkouts, refuses when a
  // membership already exists, and returns earlier unfinished checkouts, which are expired here before the new one opens.
  let claim: string | null = null;
  const db = createAdminClient();
  if (parsed.data.kind === "member") {
    const { data: c } = db ? await db.rpc("claim_membership_checkout", { p: viewer.id }) : { data: null };
    const claimed = c as { ok?: boolean; claim?: string; supersede?: string[] } | null;
    if (!claimed?.ok || !claimed.claim) return NextResponse.json({ error: "You already have a membership. Use Change membership to add or adjust it; you are never billed twice for the same experience." }, { status: 409 });
    claim = claimed.claim;
    for (const old of claimed.supersede ?? []) {
      const expired = await stripe.checkout.sessions.expire(old).then(() => true).catch(async () => {
        // Already finished: if it was paid, this member's membership is on its way — never open a second checkout.
        const prior = await stripe.checkout.sessions.retrieve(old).catch(() => null);
        return prior?.status !== "complete";
      });
      if (!expired) {
        await db!.rpc("release_membership_checkout", { p_claim: claim });
        return NextResponse.json({ error: "Your earlier checkout has just completed. Your membership is being activated; you are never billed twice." }, { status: 409 });
      }
    }
    metadata = { ...metadata, checkout_claim: claim };
  }

  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    line_items: lineItems,
    discounts,
    customer_email: viewer.email,
    client_reference_id: viewer.id,
    metadata,
    subscription_data: {
      metadata,
      // The trial: nothing is charged for 15 days; if no card is on file when it ends, the membership simply ends.
      ...(trial ? { trial_period_days: TRIAL_DAYS, trial_settings: { end_behavior: { missing_payment_method: "cancel" as const } } } : {}),
    },
    // A valid card is required for every membership, including trials.
    payment_method_collection: "always",
    ...(trial ? { custom_text: { submit: { message: `Free for ${TRIAL_DAYS} days. You won’t be charged if you cancel before ${formatChargeDate(firstChargeDate())}. Cancel anytime in My membership.` } } } : {}),
    // Directive 36: after an authorized purchase, return to the feature the member chose (member pages only).
    success_url: `${env.siteUrl}${returnPath(request.cookies.get("aoc_return")?.value)}?welcome=1`,
    cancel_url: `${env.siteUrl}/app/membership`,
  }, claim ? { idempotencyKey: `membership-checkout-${claim}` } : undefined).catch(async (e) => {
    if (claim) await db?.rpc("release_membership_checkout", { p_claim: claim });
    throw e;
  });
  if (claim) {
    // A newer checkout for this member started meanwhile: close this one so only one can ever be paid.
    const { data: attached } = await db!.rpc("attach_membership_checkout", { p_claim: claim, p_session: session.id });
    if (attached !== true) {
      await stripe.checkout.sessions.expire(session.id).catch(() => null);
      return NextResponse.json({ error: "A newer checkout was started in another window. Please continue there." }, { status: 409 });
    }
  }
  if (trial) {
    const admin = createAdminClient();
    const { data: reserved } = admin ? await admin.rpc("trial_reserve", { p: viewer.id, p_package: metadata.tier_slug, p_session: session.id }) : { data: false };
    if (!reserved) {
      await stripe.checkout.sessions.expire(session.id).catch(() => null);
      if (claim) await db?.rpc("release_membership_checkout", { p_claim: claim });
      return NextResponse.json({ error: "Your trial has already been used. Please choose a membership to continue." }, { status: 409 });
    }
  }
  return NextResponse.json({ url: session.url });
}

/** Records acceptance (with the exact wording shown) for the signed-in member. */
async function recordCheckoutAcceptance(docs: string[], renewal: string) {
  const supabase = await createClient();
  if (!supabase) return false;
  const { ipHash, userAgent } = await clientMeta();
  const { error } = await supabase.rpc("record_legal_acceptance", {
    docs, ctx: "checkout", statement: `${renewal} ${acceptanceStatement(docs)}`.slice(0, 1000), ip_hash: ipHash, user_agent: userAgent,
  });
  return !error;
}
