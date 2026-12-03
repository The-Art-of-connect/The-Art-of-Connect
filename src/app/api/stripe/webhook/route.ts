import { handleJourneyStripeEvent } from "@/lib/journey-commerce";
import { handleEliteStripeEvent } from "@/lib/elite-verification";
import { NextResponse, type NextRequest } from "next/server";
import type Stripe from "stripe";
import { serverSecret } from "@/lib/env";
import { getStripe } from "@/lib/stripe";
import { createAdminClient } from "@/lib/supabase/admin";
import { recordVerification } from "@/lib/identity";
import { invoiceForPaymentIntent, paymentIntentForInvoice } from "@/lib/billing";
import { ownerAlertAddress, sendEmail } from "@/lib/email";
import { templates, type EmailContent } from "@/lib/email-templates";
import { PENDING_UPGRADE_KEY, decodePendingUpgrade, promotedMetadata } from "@/lib/membership-change";

const ALL = ["business", "counseling", "relationships"] as const;
const LABEL: Record<string, string> = { business: "In Business", counseling: "In Life", relationships: "In Love" };
const day = (unix?: number | null) =>
  unix ? new Date(unix * 1000).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }) : null;

/**
 * Stripe → database sync. Signature-verified; the only place subscriptions,
 * payments and subscription-based experience access are written.
 */
export async function POST(request: NextRequest) {
  const secrets = [serverSecret("STRIPE_WEBHOOK_SECRET"), serverSecret("STRIPE_TEST_WEBHOOK_SECRET")].filter(Boolean);
  const { stripe } = await getStripe();
  const db = createAdminClient();
  if (!secrets.length || !stripe || !db) return NextResponse.json({ error: "Payments not configured" }, { status: 503 });

  let event: Stripe.Event | null = null;
  const body = await request.text();
  const sig = request.headers.get("stripe-signature") ?? "";
  for (const secret of secrets) {
    try { event = stripe.webhooks.constructEvent(body, sig, secret); break; } catch { /* try the next secret */ }
  }
  if (!event) return NextResponse.json({ error: "Invalid signature" }, { status: 400 });

  const partnersOf = async (userId: string) => {
    const { data: mine } = await db.schema("relationships").from("couple_members").select("couple_id").eq("user_id", userId).maybeSingle();
    if (!mine) return [];
    const { data } = await db.schema("relationships").from("couple_members").select("user_id").eq("couple_id", mine.couple_id).neq("user_id", userId);
    return (data ?? []).map((r) => r.user_id as string);
  };

  /**
   * Member notification. Only the account email and first name are read —
   * never journals, assessments or other private content. Failures never
   * block the webhook; the Stripe event id prevents duplicate sends.
   */
  const notify = async (
    userId: string | null | undefined, build: (name: string | null) => EmailContent, category: "membership" | "billing",
    template: string, key = `${event.id}:${category}`,
  ) => {
    if (!userId) return;
    try {
      // Directive 53 F4: one delivery per key. A key already sent is never sent again (webhook retries, races).
      const { data: prior } = await db.from("email_deliveries").select("status").eq("idempotency_key", key).maybeSingle();
      if (prior?.status === "sent") return;
      const [{ data: u }, { data: prof }] = await Promise.all([
        db.auth.admin.getUserById(userId),
        db.from("profiles").select("display_name").eq("id", userId).maybeSingle(),
      ]);
      const email = u?.user?.email;
      if (!email) return;
      const result = await sendEmail(email, build((prof?.display_name as string | null) ?? null), { category, idempotencyKey: key });
      // The delivery record: account, category, template and the provider's result. Never the message itself.
      await db.from("email_deliveries").upsert({
        user_id: userId, category, template, idempotency_key: key,
        status: result.ok ? "sent" : result.skipped ? "skipped" : "failed",
        provider_message_id: result.id ?? null, detail: (result.skipped ?? result.error ?? null)?.slice(0, 300) ?? null,
      }, { onConflict: "idempotency_key" });
    } catch {
      /* email is best-effort */
    }
  };
  const alertOwner = async (title: string, summary: string, portalPath: string) => {
    try {
      await sendEmail(ownerAlertAddress(), templates.ownerAlert({ title, summary, portalPath }), { category: "owner_alert", idempotencyKey: `${event.id}:owner` });
    } catch {
      /* best-effort */
    }
  };

  /**
   * Directive 53 F3: a second membership subscription for a member who already holds one is an error. It is cancelled
   * at once and every payment on it refunded in full — a billing correction, not a discretionary refund. Idempotent.
   */
  const correctDuplicate = async (sub: Stripe.Subscription, userId: string, keep: string) => {
    const { error: dup } = await db.from("billing_corrections").insert({
      user_id: userId, kind: "duplicate_subscription", stripe_subscription_id: sub.id, kept_subscription_id: keep,
      detail: "Second membership subscription cancelled automatically; payments refunded in full.",
    });
    const first = !dup;
    if (!["canceled", "incomplete_expired"].includes(sub.status)) await stripe.subscriptions.cancel(sub.id, { prorate: false }).catch(() => null);
    await refundDuplicatePayments(sub.id);
    if (first) await alertOwner("A duplicate membership was corrected", "A member was charged for a second membership. It was cancelled automatically and the charge refunded in full (billing correction).", "/admin/revenue");
  };
  const refundDuplicatePayments = async (subscriptionId: string) => {
    const invoices = await stripe.invoices.list({ subscription: subscriptionId, status: "paid", limit: 10 }).catch(() => null);
    let refunded = 0;
    let lastRefund: string | null = null;
    for (const inv of invoices?.data ?? []) {
      if (!inv.amount_paid) continue;
      const pi = await paymentIntentForInvoice(stripe, inv.id!);
      if (!pi) continue;
      const r = await stripe.refunds.create(
        { payment_intent: pi, metadata: { reason: "duplicate_subscription_correction", subscription: subscriptionId } },
        { idempotencyKey: `duplicate-correction-${inv.id}` },
      ).catch(() => null);
      if (r) { refunded += r.amount; lastRefund = r.id; }
    }
    if (lastRefund) await db.from("billing_corrections").update({ refunded_cents: refunded, stripe_refund_id: lastRefund }).eq("stripe_subscription_id", subscriptionId);
    else if (invoices?.data.some((i) => i.amount_paid)) await db.from("billing_corrections").update({ status: "needs_review" }).eq("stripe_subscription_id", subscriptionId);
  };

  /** Directive 53 F1: a downgrade scheduled for the next renewal, shown to the member until it takes effect. */
  const scheduledChange = async (sub: Stripe.Subscription) => {
    const id = typeof sub.schedule === "string" ? sub.schedule : sub.schedule?.id;
    if (!id) return null;
    const schedule = await stripe.subscriptionSchedules.retrieve(id).catch(() => null);
    if (!schedule || !["active", "not_started"].includes(schedule.status)) return null;
    const now = Math.floor(Date.now() / 1000);
    const next = schedule.phases.find((ph) => ph.start_date > now);
    if (!next?.metadata?.tier_slug) return null;
    return {
      tier_slug: next.metadata.tier_slug, tier_name: next.metadata.tier_name ?? null,
      amount_cents: Number(next.metadata.amount_cents) || null, interval: next.metadata.interval === "year" ? "year" : "month",
      effective_at: new Date(next.start_date * 1000).toISOString(),
    };
  };

  const syncSubscription = async (subscription: Stripe.Subscription) => {
    const sub = await stripe.subscriptions.retrieve(subscription.id, { expand: ["items.data.price.product"] });
    const m = sub.metadata;
    const userId = m.user_id;
    if (!userId) return;
    if (m.kind !== "professional" && ["active", "trialing", "past_due", "incomplete"].includes(sub.status)) {
      const { data: keep } = await db.rpc("duplicate_membership_of", { p: userId, p_subscription: sub.id });
      if (typeof keep === "string" && keep) {
        await correctDuplicate(sub, userId, keep);
        return;
      }
    }
    const item = sub.items.data.find((i) => (i.price.product as Stripe.Product)?.metadata?.role === "membership") ?? sub.items.data[0];
    const periodEnd = (sub as any).current_period_end ?? item?.current_period_end;
    const experiences = (m.experiences ?? "").split(",").filter((e): e is (typeof ALL)[number] => (ALL as readonly string[]).includes(e));
    const status = sub.status === "unpaid" || sub.status === "incomplete_expired" ? "canceled" : sub.status;
    // Membership access v2: paid access while active or on an active trial. A failed payment (past due / unpaid) pauses
    // paid features until the account is current; The Art of Becoming is free and never paused (see access below).
    const couples = m.couples === "1";

    await db.from("subscriptions").upsert(
      {
        user_id: userId,
        status,
        kind: m.kind === "professional" ? "professional" : "member",
        tier_slug: m.tier_slug ?? null,
        tier_name: m.tier_name ?? null,
        experiences,
        billing_interval: m.interval === "year" ? "year" : "month",
        amount_cents: item?.price.unit_amount ?? Number(m.amount_cents) ?? null,
        monthly_equivalent_cents: Number(m.monthly_equivalent_cents) || null,
        couples_upgrade: couples,
        addons: (m.addons ?? "").split(",").filter(Boolean),
        promotion_code: m.promo || null,
        stripe_customer_id: typeof sub.customer === "string" ? sub.customer : sub.customer.id,
        stripe_subscription_id: sub.id,
        stripe_product_id: typeof item?.price.product === "string" ? item.price.product : (item?.price.product as Stripe.Product)?.id ?? null,
        stripe_membership_item_id: item?.id ?? null,
        current_period_end: periodEnd ? new Date(periodEnd * 1000).toISOString() : null,
        cancel_at_period_end: sub.cancel_at_period_end,
        trial_end: sub.trial_end ? new Date(sub.trial_end * 1000).toISOString() : null,
        scheduled_change: await scheduledChange(sub),
      },
      { onConflict: "stripe_subscription_id" },
    );

    if (m.kind === "professional") return;

    // The one-per-member trial record.
    if (sub.trial_end) {
      const trialStatus = sub.status === "trialing" ? (sub.cancel_at_period_end ? "cancelled" : "active")
        : sub.status === "active" ? "converted" : "ended";
      await db.from("membership_trials").upsert({
        user_id: userId, package_slug: m.tier_slug ?? "unknown", status: trialStatus, stripe_subscription_id: sub.id,
        started_at: sub.trial_start ? new Date(sub.trial_start * 1000).toISOString() : null,
        ends_at: new Date(sub.trial_end * 1000).toISOString(), updated_at: new Date().toISOString(),
      }, { onConflict: "user_id" });
    }

    // Grant exactly the experiences of the member's current paid memberships; remove any that no membership covers any
    // more (owner grants are left alone). Computed across all of the member's memberships, so ending one (for example a
    // corrected duplicate) never removes access another still pays for.
    const { data: held } = await db.from("subscriptions").select("experiences").eq("user_id", userId).eq("kind", "member").in("status", ["active", "trialing"]);
    const covered = new Set((held ?? []).flatMap((r) => (r.experiences as string[] | null) ?? []));
    for (const exp of ALL) {
      if (covered.has(exp)) {
        await db.from("experience_access").upsert({ user_id: userId, experience: exp, status: "active", source: "subscription" });
      } else {
        await db.from("experience_access").update({ status: "revoked" }).eq("user_id", userId).eq("experience", exp).eq("source", "subscription");
      }
    }
    // Directive 53 F4: one welcome, after the first successful activation — at checkout, after a recovered first
    // payment, or at the start of a trial. The database claim makes it exactly once.
    if (["active", "trialing"].includes(sub.status)) {
      const { data: first } = await db.rpc("claim_membership_welcome", { p_subscription: sub.id });
      if (first === true) {
        const amount = item?.price.unit_amount ?? Number(m.amount_cents) ?? 0;
        const interval = m.interval === "year" ? "year" : "month";
        if (sub.status === "trialing" && sub.trial_end) {
          await notify(userId, (name) => templates.trialStarted({ name, tierName: m.tier_name || "membership", amount, currency: sub.currency, interval, firstCharge: day(sub.trial_end) ?? "the end of your trial" }), "membership", "trial_started", `welcome:${sub.id}`);
        } else {
          await notify(userId, (name) => templates.membershipConfirmed({ name, tierName: m.tier_name || "membership", experiences: experiences.map((e) => LABEL[e] ?? e), amount, currency: sub.currency, interval }), "membership", "membership_confirmed", `welcome:${sub.id}`);
        }
      }
    }
    // Directive 52 §2: Couples is individual. A partner never inherits access from this membership; any access granted
    // under the former joint model is withdrawn. Each partner holds and pays for their own membership.
    for (const partner of await partnersOf(userId)) {
      await db.from("experience_access").update({ status: "revoked" }).eq("user_id", partner).eq("experience", "relationships").eq("source", "couples_upgrade");
    }
  };

  // Journey Plus, Private Sessions and Auto-Reload: access is granted here, only after Stripe confirms payment.
  if (await handleEliteStripeEvent(stripe, event)) return NextResponse.json({ received: true });
  if (await handleJourneyStripeEvent(stripe, event)) return NextResponse.json({ received: true });

  switch (event.type) {
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted": {
      const s = event.data.object;
      await syncSubscription(s);
      const m = s.metadata ?? {};
      if (m.kind === "professional") break;
      // The welcome email is sent from syncSubscription after the first successful activation (directive 53 F4).
      // A corrected duplicate membership sends no cancellation notice (the member's real membership continues).
      const { data: corrected } = await db.from("billing_corrections").select("id").eq("stripe_subscription_id", s.id).maybeSingle();
      if (corrected) break;
      const prev = (event.data as { previous_attributes?: Partial<Stripe.Subscription> }).previous_attributes;
      const scheduledCancel = event.type === "customer.subscription.updated" && s.cancel_at_period_end && prev?.cancel_at_period_end === false;
      if (event.type === "customer.subscription.deleted" || scheduledCancel) {
        const end = scheduledCancel ? day((s as any).current_period_end ?? s.items.data[0]?.current_period_end) : null;
        await notify(m.user_id, (name) => templates.membershipCanceled({ name, endDate: end }), "membership", scheduledCancel ? "cancellation_scheduled" : "membership_ended");
      }
      break;
    }
    case "customer.subscription.trial_will_end": {
      // Stripe sends this three days before a trial ends: remind the member of the charge date, amount and how to cancel.
      const s = event.data.object;
      const m = s.metadata ?? {};
      if (m.kind !== "professional" && !s.cancel_at_period_end && s.trial_end) {
        const amount = s.items.data[0]?.price?.unit_amount ?? Number(m.amount_cents) ?? 0;
        await notify(m.user_id, (name) => templates.trialEnding({ name, tierName: m.tier_name || "membership", amount, currency: s.currency, interval: m.interval === "year" ? "year" : "month", firstCharge: day(s.trial_end) ?? "soon" }), "membership", "trial_ending");
      }
      break;
    }
    case "checkout.session.expired": {
      // An abandoned checkout releases its trial reservation.
      const cs = event.data.object;
      if (cs.metadata?.trial === "1") await db.from("membership_trials").delete().eq("checkout_session", cs.id).eq("status", "pending");
      await db.rpc("finish_membership_checkout", { p_session: cs.id, p_status: "expired" });
      break;
    }
    case "checkout.session.completed": {
      await db.rpc("finish_membership_checkout", { p_session: event.data.object.id, p_status: "completed" });
      const code = event.data.object.metadata?.promo;
      if (code) {
        const { data: p } = await db.from("promotions").select("id, redemption_count").eq("code", code).maybeSingle();
        if (p) await db.from("promotions").update({ redemption_count: p.redemption_count + 1 }).eq("id", p.id);
      }
      break;
    }
    case "invoice.paid":
    case "invoice.payment_failed": {
      const inv = event.data.object as any;
      const rawSub = inv.subscription ?? inv.parent?.subscription_details?.subscription ?? null;
      const subId: string | null = rawSub ? (typeof rawSub === "string" ? rawSub : rawSub.id) : null;
      const findSub = async () =>
        subId ? (await db.from("subscriptions").select("id, user_id").eq("stripe_subscription_id", subId).maybeSingle()).data : null;
      let sub = await findSub();
      // Stripe may deliver invoice.paid before customer.subscription.created:
      // record the membership first so the payment is linked to it.
      if (subId && !sub) {
        try {
          await syncSubscription(await stripe.subscriptions.retrieve(subId));
          sub = await findSub();
        } catch {
          /* recorded without a link; a later delivery fills it in */
        }
      }
      await db.from("payments").upsert(
        {
          user_id: sub?.user_id ?? null,
          subscription_id: sub?.id ?? null,
          amount_cents: event.type === "invoice.paid" ? inv.amount_paid : inv.amount_due,
          currency: inv.currency,
          status: event.type === "invoice.paid" ? "succeeded" : "failed",
          livemode: event.livemode,
          stripe_invoice_id: inv.id,
          // Stable per-invoice key so repeated webhook deliveries update one row.
          stripe_payment_intent_id: `inv_${inv.id}`,
          stripe_payment_ref: event.type === "invoice.paid" ? await paymentIntentForInvoice(stripe, inv.id) : null,
        },
        { onConflict: "stripe_payment_intent_id" },
      );
      if (event.type === "invoice.paid" && inv.amount_paid > 0) {
        await notify(sub?.user_id, (name) => templates.paymentReceipt({ name, amount: inv.amount_paid, currency: inv.currency, date: day(inv.status_transitions?.paid_at ?? inv.created) ?? "today" }), "billing", "payment_receipt");
      }
      if (event.type === "invoice.paid" && subId) {
        // Directive 53 F3: a payment on a corrected duplicate membership is refunded in full.
        const { data: corrected } = await db.from("billing_corrections").select("id").eq("stripe_subscription_id", subId).maybeSingle();
        if (corrected) await refundDuplicatePayments(subId);
        // Directive 53 F2: an upgrade paid after an initial failure (Stripe applied the pending update): the upgraded
        // privileges start now that payment has succeeded.
        if (inv.billing_reason === "subscription_update" && !corrected) {
          const live = await stripe.subscriptions.retrieve(subId).catch(() => null);
          const pending = decodePendingUpgrade(live?.metadata?.[PENDING_UPGRADE_KEY]);
          if (live && pending && !live.pending_update) await stripe.subscriptions.update(subId, { metadata: promotedMetadata(pending) });
        }
      }
      if (event.type === "invoice.payment_failed") {
        await notify(sub?.user_id, (name) => templates.paymentFailed({ name, amount: inv.amount_due, currency: inv.currency }), "billing", "payment_failed");
        await alertOwner("A membership payment failed", "A member’s payment did not go through. Stripe will retry automatically.", "/admin/revenue");
      }
      break;
    }
    case "identity.verification_session.verified":
    case "identity.verification_session.requires_input":
    case "identity.verification_session.canceled":
    case "identity.verification_session.processing": {
      const { data: setting } = await db.from("platform_settings").select("value").eq("key", "minimum_member_age").maybeSingle();
      await recordVerification(stripe, event.data.object.id, Number(setting?.value ?? 21));
      break;
    }
    case "charge.refunded": {
      const charge = event.data.object;
      const pi = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id;
      if (pi) {
        const patch = { refunded_amount_cents: charge.amount_refunded, status: charge.refunded ? "refunded" : "partially_refunded" };
        let { data: hit } = await db.from("payments").update(patch).eq("stripe_payment_ref", pi).select("user_id");
        if (!hit?.length) {
          // Payment row not yet linked to its PaymentIntent: match through the invoice.
          const invoiceId = await invoiceForPaymentIntent(stripe, pi);
          if (invoiceId) ({ data: hit } = await db.from("payments").update({ ...patch, stripe_payment_ref: pi }).eq("stripe_invoice_id", invoiceId).select("user_id"));
        }
        const prevRefunded = (event.data as { previous_attributes?: { amount_refunded?: number } }).previous_attributes?.amount_refunded ?? 0;
        const thisRefund = charge.amount_refunded - prevRefunded;
        if (thisRefund > 0) await notify(hit?.[0]?.user_id as string | undefined, (name) => templates.refundIssued({ name, amount: thisRefund, currency: charge.currency }), "billing", "refund_issued");
      }
      break;
    }
  }
  return NextResponse.json({ received: true });
}
