import { NextResponse, type NextRequest } from "next/server";
import type Stripe from "stripe";
import { z } from "zod";
import { getViewer } from "@/lib/auth";
import { getCatalogue } from "@/lib/catalogue";
import { EXPERIENCES } from "@/lib/experiences";
import { getLaunchState } from "@/lib/launch";
import { normalizeSelection, quote } from "@/lib/pricing";
import { getStripe } from "@/lib/stripe";
import { createClient } from "@/lib/supabase/server";
import { losses, type Plan } from "@/lib/recommend";
import { createAdminClient } from "@/lib/supabase/admin";
import { PENDING_UPGRADE_KEY, changeDirection, encodePendingUpgrade, membershipMeta, promotedMetadata, type MembershipMeta } from "@/lib/membership-change";

const body = z.object({
  experiences: z.array(z.enum(["business", "counseling", "relationships"])).max(3),
  interval: z.enum(["month", "year"]),
  couples: z.boolean(),
  addons: z.array(z.string().max(40)).max(20),
  package: z.string().max(40).nullable().optional(),
  /** Directive 44: moving to a plan that removes anything needs the member's explicit confirmation. */
  acknowledgeLoss: z.boolean().optional(),
  /** Directive 53: the member has seen the amount due today (upgrade) or the renewal date (downgrade) and confirms. */
  confirm: z.boolean().optional(),
});

const periodEnd = (s: Stripe.Subscription) =>
  ((s as unknown as { current_period_end?: number }).current_period_end ?? s.items.data[0]?.current_period_end ?? null) as number | null;

/**
 * Change an existing membership (directive 53 §1).
 *  • Upgrade: the prorated difference is shown first, charged immediately, and the new privileges start only once it
 *    is paid (Stripe "pending update": nothing changes unless the payment succeeds).
 *  • Downgrade: scheduled for the next renewal with no prorated credit; everything already paid for continues until then.
 * A first request without `confirm` returns what will happen so the member can confirm it.
 */
export async function POST(request: NextRequest) {
  const viewer = await getViewer();
  if (!viewer) return NextResponse.json({ error: "Please sign in." }, { status: 401 });
  if (!(await getLaunchState()).payments_live) return NextResponse.json({ error: "Membership changes open at launch." }, { status: 403 });
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });

  const supabase = (await createClient())!;
  const { data: sub } = await supabase
    .from("subscriptions")
    .select("stripe_subscription_id, stripe_customer_id, stripe_membership_item_id, promotion_code, tier_slug, billing_interval, amount_cents, monthly_equivalent_cents, experiences, addons, couples_upgrade, status")
    .eq("user_id", viewer.id)
    .eq("kind", "member")
    .in("status", ["active", "trialing", "past_due"])
    .maybeSingle();
  if (!sub?.stripe_subscription_id || !sub.stripe_membership_item_id) {
    return NextResponse.json({ error: "No active membership to change." }, { status: 404 });
  }
  if (sub.status === "past_due") return NextResponse.json({ error: "Please update your payment method before changing your membership." }, { status: 409 });

  const catalogue = await getCatalogue();
  const selection = normalizeSelection(catalogue, parsed.data);
  const q = quote(catalogue, selection);
  if (!q.priced || !q.pkg || q.recurringTotal == null) return NextResponse.json({ error: "This membership is not available." }, { status: 409 });
  const pkg = q.pkg;
  // Directive 44: never silently remove a benefit. List exactly what would be lost and ask the member to confirm.
  const admin = createAdminClient();
  const { data: limits } = admin ? await admin.from("journey_tier_limits").select("package_slug, monthly_messages, unlimited_messages") : { data: null };
  const allowance = (slug: string) => { const l = (limits ?? []).find((x) => x.package_slug === slug); return l ? (l.unlimited_messages ? null : l.monthly_messages) : undefined; };
  const toPlan = (p: (typeof catalogue.packages)[number]): Plan => ({ slug: p.slug, name: p.name, category: p.category, experiences: [...p.experiences], love_track: p.love_track, monthly_price_cents: p.monthly_price_cents, all_access: p.all_access, journeyMessages: allowance(p.slug) });
  const fromPkg = catalogue.packages.find((p) => p.slug === sub.tier_slug);
  const lost = fromPkg ? losses(toPlan(fromPkg), toPlan(pkg)) : [];
  if (lost.length && !parsed.data.acknowledgeLoss) {
    return NextResponse.json({ error: `This change would remove ${lost.join(", ")}. Your history and records always stay with you.`, losses: lost }, { status: 409 });
  }

  const monthlyEquivalent = selection.interval === "year" ? Math.round(q.annualTotal! / 12) : q.monthlyTotal!;
  const direction = changeDirection(
    { tier: sub.tier_slug, interval: sub.billing_interval === "year" ? "year" : "month", amount: sub.amount_cents, monthlyEquivalent: sub.monthly_equivalent_cents, experiences: sub.experiences ?? [], addons: sub.addons ?? [], couples: sub.couples_upgrade },
    { tier: pkg.slug, interval: selection.interval, amount: q.recurringTotal, monthlyEquivalent, experiences: selection.experiences, addons: selection.addons, couples: Boolean(q.couplesMonthly) },
  );

  const { stripe, reason } = await getStripe();
  if (!stripe) return NextResponse.json({ error: reason }, { status: 503 });
  const current = await stripe.subscriptions.retrieve(sub.stripe_subscription_id);
  const scheduleId = typeof current.schedule === "string" ? current.schedule : current.schedule?.id ?? null;
  const renewal = periodEnd(current);

  // Choosing the current membership again while a downgrade is scheduled cancels that scheduled change.
  if (direction === "same") {
    if (scheduleId) {
      await stripe.subscriptionSchedules.release(scheduleId);
      return NextResponse.json({ ok: true, tier: pkg.name, message: "Your scheduled change was cancelled. Your membership continues as it is." });
    }
    return NextResponse.json({ error: "That is already your membership." }, { status: 400 });
  }

  const next: MembershipMeta = {
    user_id: viewer.id,
    kind: "member",
    tier_slug: pkg.slug,
    tier_name: pkg.name,
    experiences: (pkg.all_access ? pkg.experiences : selection.experiences).join(","),
    interval: selection.interval,
    couples: selection.couples ? "1" : "0",
    couples_upgrade: q.couplesMonthly || (pkg.all_access && selection.couples) ? "1" : "0",
    addons: pkg.all_access ? "" : selection.addons.join(","),
    amount_cents: String(q.recurringTotal),
    monthly_equivalent_cents: String(monthlyEquivalent),
    promo: sub.promotion_code ?? "",
  };
  const description = selection.experiences.map((e) => EXPERIENCES[e].name).join(" · ") + (q.couplesMonthly ? ` + ${catalogue.couples_upgrade.name}` : "");
  const priceData = (product: string) => ({ currency: catalogue.currency, product, unit_amount: q.recurringTotal!, recurring: { interval: selection.interval } });

  if (direction === "upgrade") {
    // Disclosure first: the exact prorated amount due today.
    const prorationDate = Math.floor(Date.now() / 1000);
    if (!parsed.data.confirm) {
      const preview = await stripe.invoices.createPreview({
        customer: sub.stripe_customer_id ?? (typeof current.customer === "string" ? current.customer : current.customer.id),
        subscription: current.id,
        subscription_details: {
          items: [{ id: sub.stripe_membership_item_id, price_data: priceData(current.items.data[0]?.price.product as string) }],
          proration_behavior: "always_invoice",
          proration_date: prorationDate,
        },
      });
      return NextResponse.json({
        needsConfirmation: true, direction, tier: pkg.name, interval: selection.interval, currency: catalogue.currency,
        dueNow: preview.amount_due, recurring: q.recurringTotal, renewsAt: renewal,
      });
    }
    // A scheduled downgrade is replaced by this upgrade.
    if (scheduleId) await stripe.subscriptionSchedules.release(scheduleId);
    const product = await stripe.products.create({ name: pkg.name, description, metadata: { role: "membership" } });
    // Hold the new membership details until payment succeeds; access keeps following the current details meanwhile.
    await stripe.subscriptions.update(current.id, { metadata: { [PENDING_UPGRADE_KEY]: encodePendingUpgrade(next) } });
    const updated = await stripe.subscriptions.update(current.id, {
      items: [{ id: sub.stripe_membership_item_id, price_data: priceData(product.id) }],
      proration_behavior: "always_invoice",
      proration_date: prorationDate,
      payment_behavior: "pending_if_incomplete",
      expand: ["latest_invoice"],
    });
    const invoice = updated.latest_invoice as Stripe.Invoice | null;
    if (updated.pending_update) {
      // Payment did not succeed: nothing changed. The member can pay the invoice (Stripe applies the upgrade then).
      return NextResponse.json({
        error: "Your payment for the upgrade didn’t go through, so your membership hasn’t changed. You can pay the upgrade invoice or try another card.",
        invoiceUrl: invoice?.hosted_invoice_url ?? null,
      }, { status: 402 });
    }
    await stripe.subscriptions.update(current.id, { metadata: promotedMetadata(next) });
    return NextResponse.json({ ok: true, tier: pkg.name, charged: invoice?.amount_paid ?? null, currency: catalogue.currency });
  }

  // Downgrade: effective at the next renewal, no credit.
  if (!parsed.data.confirm) {
    return NextResponse.json({ needsConfirmation: true, direction, tier: pkg.name, interval: selection.interval, currency: catalogue.currency, recurring: q.recurringTotal, effectiveAt: renewal });
  }
  if (!renewal) return NextResponse.json({ error: "We couldn’t find your renewal date. Please try again." }, { status: 409 });
  if (scheduleId) await stripe.subscriptionSchedules.release(scheduleId);
  const product = await stripe.products.create({ name: pkg.name, description, metadata: { role: "membership" } });
  const schedule = await stripe.subscriptionSchedules.create({ from_subscription: current.id });
  const phase = schedule.phases[0];
  await stripe.subscriptionSchedules.update(schedule.id, {
    end_behavior: "release",
    phases: [
      {
        items: phase.items.map((i) => ({ price: typeof i.price === "string" ? i.price : i.price.id, quantity: i.quantity ?? 1 })),
        start_date: phase.start_date,
        end_date: phase.end_date,
        metadata: membershipMeta(current.metadata) as Record<string, string>,
        proration_behavior: "none",
      },
      {
        items: [{ price_data: priceData(product.id), quantity: 1 }],
        metadata: next as Record<string, string>,
        proration_behavior: "none",
        duration: { interval: selection.interval, interval_count: 1 },
      },
    ],
  });
  return NextResponse.json({ ok: true, scheduled: true, tier: pkg.name, effectiveAt: phase.end_date });
}
