"use client";
import { useState } from "react";
import { MembershipBuilder } from "@/components/MembershipBuilder";
import { formatMoney, type PricingCatalogue, type Selection } from "@/lib/pricing";

type ChangeTerms = {
  direction: "upgrade" | "downgrade";
  tier: string;
  interval: "month" | "year";
  currency: string;
  recurring: number;
  dueNow?: number;
  effectiveAt?: number | null;
  renewsAt?: number | null;
};

const longDate = (unix?: number | null) =>
  unix ? new Date(unix * 1000).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }) : "your next renewal";

/** Builder wired to checkout (new members) or to subscription changes (existing members). */
export function MemberBilling({ catalogue, initial, paymentsOpen, kind, eliteInvited = false, trialAvailable = false }: { catalogue: PricingCatalogue; initial: Selection; paymentsOpen: boolean; kind: "checkout" | "change"; eliteInvited?: boolean; trialAvailable?: boolean }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [invoiceUrl, setInvoiceUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmLoss, setConfirmLoss] = useState<{ sel: Selection; losses: string[] } | null>(null);
  const [confirmChange, setConfirmChange] = useState<{ sel: Selection; acknowledgeLoss: boolean; terms: ChangeTerms } | null>(null);

  const submit = async (sel: Selection, promo: string | null, accepted?: boolean, acknowledgeLoss = false, confirm = false) => {
    setBusy(true);
    setMsg(null);
    setInvoiceUrl(null);
    try {
      const res = await fetch(kind === "checkout" ? "/api/checkout" : "/api/membership/change", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(kind === "checkout" ? { kind: "member", selection: sel, promo: promo ?? undefined, accept: accepted === true } : { ...sel, acknowledgeLoss, confirm }),
      });
      const data = await res.json();
      if (res.status === 409 && Array.isArray(data.losses)) return setConfirmLoss({ sel, losses: data.losses });
      if (data.needsConfirmation) return setConfirmChange({ sel, acknowledgeLoss, terms: data as ChangeTerms });
      if (!res.ok) {
        if (data.invoiceUrl) setInvoiceUrl(data.invoiceUrl);
        return setMsg(data.error ?? "Something went wrong.");
      }
      if (data.url) window.location.href = data.url;
      else if (data.message) setMsg(data.message);
      else if (data.scheduled) setMsg(`Your change to ${data.tier} is scheduled for ${longDate(data.effectiveAt)}. Everything in your current membership continues until then.`);
      else setMsg(`Payment received. Your membership is now ${data.tier}. Changes appear in a moment.`);
    } catch {
      setMsg("Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const t = confirmChange?.terms;
  const money = (cents?: number | null) => (cents == null || !t ? "" : formatMoney(cents, t.currency) ?? "");

  return (
    <div aria-busy={busy}>
      {!paymentsOpen && (
        <p className="mb-8 rounded-2xl border border-champagne/50 bg-champagne/10 px-5 py-4 text-sm text-gold">
          Membership payments open soon. You can review your selection now; you’ll be able to complete it at launch.
        </p>
      )}
      <MembershipBuilder catalogue={catalogue} initial={initial} enrollmentOpen={paymentsOpen} mode={kind} onChangeSubmit={submit} eliteInvited={eliteInvited} trialAvailable={kind === "checkout" && trialAvailable} />
      {confirmLoss && (
        <div role="alertdialog" aria-labelledby="loss-title" className="mt-6 rounded-2xl border border-gold/40 bg-gold/5 p-5 text-sm">
          <p id="loss-title" className="font-semibold">This isn&rsquo;t a level up.</p>
          <p className="mt-1">It would remove {confirmLoss.losses.join(", ")}. Your history, progress and records always stay with you.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className="btn btn-gold btn-sm" onClick={() => setConfirmLoss(null)}>Keep my current membership</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { const s = confirmLoss.sel; setConfirmLoss(null); void submit(s, null, undefined, true); }}>I understand, make this change</button>
          </div>
        </div>
      )}
      {confirmChange && t && (
        <div role="alertdialog" aria-labelledby="change-title" className="mt-6 rounded-2xl border border-gold/40 bg-gold/5 p-5 text-sm">
          {t.direction === "upgrade" ? (
            <>
              <p id="change-title" className="font-semibold">Upgrade to {t.tier}</p>
              <p className="mt-1">
                You&rsquo;ll be charged <strong>{money(t.dueNow)}</strong> today: the prorated difference for the rest of your current billing period.
                Your new membership starts as soon as this payment succeeds. After that it renews at {money(t.recurring)} per {t.interval}.
              </p>
            </>
          ) : (
            <>
              <p id="change-title" className="font-semibold">Change to {t.tier} at your next renewal</p>
              <p className="mt-1">
                Your change takes effect on <strong>{longDate(t.effectiveAt)}</strong>, when your current billing period ends. You keep everything in your
                current membership until then. From that date it renews at {money(t.recurring)} per {t.interval}. Memberships are nonrefundable, so no
                prorated credit or refund is issued for the current period.
              </p>
            </>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className="btn btn-gold btn-sm" onClick={() => { const c = confirmChange; setConfirmChange(null); void submit(c.sel, null, undefined, c.acknowledgeLoss, true); }}>
              {t.direction === "upgrade" ? `Pay ${money(t.dueNow)} and upgrade` : "Schedule this change"}
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmChange(null)}>Keep my current membership</button>
          </div>
        </div>
      )}
      {msg && (
        <p className="mt-6 text-center text-sm" role="status">
          {msg}
          {invoiceUrl && <> <a className="underline" href={invoiceUrl} target="_blank" rel="noopener noreferrer">Pay the upgrade invoice</a></>}
        </p>
      )}
    </div>
  );
}
