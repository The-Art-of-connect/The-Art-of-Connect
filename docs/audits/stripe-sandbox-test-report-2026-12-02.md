# Stripe Sandbox testing report: memberships and add-ons

**Date:** December 2, 2026 (22:18–22:33 UTC). **Run by:** Peace (Claude), under the founder's Sandbox testing authorization of the same day.

**Environment:**
- Stripe **test mode** only: the API confirmed `livemode: false`.
- The production website and database at www.theartofconnect.com, with deploy `6b1092504ea6e61d5ca6a54c` (main at `704020d`).
- Stripe delivered every event to the site's live webhook, `/api/stripe/webhook`. That means the real activation, access, email and receipt code ran.

**Accounts:** six temporary fictional QA accounts, "Avery Lane", "Jordan Ellis", "Morgan Blake", "Casey Rivers", "Riley Brooks" and "Taylor Quinn", each marked "(QA Sandbox)". All were flagged `is_test` and removed after verification (§5).

**Payment details:** Stripe test payment methods only (`pm_card_visa`, `pm_card_mastercard`, `pm_card_amex`, `pm_card_chargeDeclined`, `pm_card_chargeDeclinedInsufficientFunds`, `pm_card_chargeCustomerFail`).

**Evidence files** are in `docs/audits/evidence/stripe-sandbox-2026-12-02/`:
- `stripe_log.jsonl`: every Stripe API call made, with the HTTP result, object ID and decline code.
- `events.json`: the 98 Stripe events. Every one was delivered to the site with 0 pending.
- `final_states.json`: each account's database state (membership, access, payments, trial, entitlements, duplicate-checkout gate) before cleanup.
- `plan.json`: the amounts computed by the site's own pricing code (`normalizeSelection` and `quote` in `src/lib/pricing.ts`) from the live draft catalog.
- `fingerprint_before.json` and `fingerprint_after.json`: checksums of every existing member record and the launch switches.

## 1. Restrictions held throughout

| Control | Before | After |
|---|---|---|
| Public registrations | off | off |
| Live payments | off | off |
| Professional applications | off | off |
| Identity verification | off | off |
| Pricing published | no | no |
| CONNECT 360, My Intelligence Office, Capital & Funding Intelligence Center, Career Advancement purchasable | no | no |
| Signed-out request to live checkout | 401 | 401 |

No commercial service was activated. No live key exists or was used.

## 2. How the tests ran

From this environment, Stripe's hosted Checkout page can't be reached. While payments are off, the site's checkout endpoint is limited to the owner and staff. So each purchase was created through the Stripe Sandbox API with **exactly** the amounts, billing interval and metadata the checkout endpoint builds:
- the package, experiences, couples flag, add-ons, amount and monthly equivalent;
- the member's user ID.

Those amounts came from the site's own pricing code, run against the live draft catalog. Upgrades and downgrades used the same Stripe call as **Change membership** (`src/app/api/membership/change/route.ts`). Cancellations used the same call as **Cancel membership**.

Everything after Stripe used the real code: the webhook, subscription sync, access grants, payment records, trial records and emails.

**Not exercised here (see §6):** the Stripe-hosted Checkout page itself, and the signed-in member gate on the site. The site's Cloudflare bot check correctly blocks automated sign-in, and Supabase's sign-in address isn't reachable from this environment.

## 3. Results

| # | Scenario | Expected | Result | Evidence |
|---|---|---|---|---|
| 1 | **Singles (The Personal Society), monthly**, Visa | Charged $39.99 and active; In Love access; Singles Experience entitlement | **Pass.** Invoice `in_1UiLu08…` paid 3999; membership `personal-society` active; access `relationships` active (source: subscription); entitlement `singles-experience`; payment recorded "succeeded" in test mode | final_states: sbx1, stripe_log |
| 2 | **Professional Society, annual** | $499.90 (10 months), yearly | **Pass.** Paid 49990, interval `year`; access `business`; entitlements `professional-experience` and `career-advancement` (included, never sold separately) | sbx2 |
| 3 | **Couples Experience on its own** (individual, per person) | $19.99/month billed to this member only | **Pass.** Paid 1999; foundation `free` plus `couples_upgrade`; In Love access; entitlement `couples-experience` | sbx3 |
| 4 | **Professional + Couples Experience add-on** | $49.99 + $19.99 = $69.98 | **Pass.** Due 6998; after payment, entitlements `professional-experience`, `career-advancement`, `couples-experience` | sbx5 |
| 5 | **Add-on pricing (no charge for included services)** | Elite never charged for anything included; held add-ons never charged | **Pass.** Elite with all 7 add-ons and Couples requested: **$249.99 only**. Singles plus the 4 held add-ons: **$39.99** (held add-ons dropped). Dual plus the Singles and Professional add-ons: **$69.99**. Singles plus the Professional add-on becomes Dual at **$69.99** (cheaper than $89.98 separately). Executive plus Couples: **$119.98** (Couples is included only in Elite) | plan.json |
| 6 | **Declined card (generic decline)** | Refused; no membership, access or charge | **Pass.** Stripe refused the card (`generic_decline`); nothing created | sbx4, stripe_log |
| 7 | **Declined card (insufficient funds)** | Refused | **Pass.** `insufficient_funds`; nothing created | sbx4 |
| 8 | **Card that fails at the charge** | Subscription refused; no access | **Pass.** HTTP 402 `generic_decline`; 0 Stripe subscriptions; 0 database rows; customer may still start a checkout | sbx4 |
| 9 | **Failed first payment, then fixed** | Failure recorded with no access; access only after payment | **Pass.** Payment row "failed" ($69.98), status `incomplete`, no access; after paying with a valid card the **same** row became "succeeded", status `active`, access granted | sbx5 |
| 10 | **15-day free trial** (Dual Society) | Card on file, $0 now, trial recorded, access during trial | **Pass.** `trialing`, $0 invoice, trial record `dual-society` active until December 17, 2026; access to In Business and In Love | sbx6 |
| 11 | **Duplicate: same checkout submitted twice** | One subscription, one charge | **Pass.** Replaying the same request returned the **same** subscription; 1 subscription, 1 invoice, 1 payment row | stripe_log ("sbx1 subscribe" ×2) |
| 12 | **Duplicate: member already holds a membership** | Server refuses a second checkout | **Pass.** `can_start_membership_checkout` = **false** for every active, trialing or paid member, and **true** again only after the membership ended | final_states: `may_start_new_checkout` |
| 13 | **Duplicate: repeated webhook delivery** | One payment row per invoice | **Pass.** Each invoice has one payment row (unique key per invoice); a later delivery updates the row rather than adding one (scenario 9) | DB check |
| 14 | **Upgrade** Singles → Dual | Access adds In Business; new price | **Pass, with finding F2.** Price 6999; access `business` + `relationships`; entitlements updated | §4 |
| 15 | **Downgrade** Dual → Professional | Access reduced; nothing deleted | **Pass, with finding F1.** Price 4999; In Love access revoked (not deleted); Business kept | §4 |
| 16 | **Cancel at period end, then resume** | Access continues; resume clears it | **Pass.** `cancel_at_period_end` true → false; access unchanged throughout | sbx1 |
| 17 | **Membership ends** | Access revoked, records kept, no refund | **Pass.** Status `canceled`, all subscription access revoked, payment history kept; 0 refunds and 0 credit notes; customer balance $0 | sbx1 |
| 18 | **Partners stay individual** | Linking gives no access, no charge; separation removes nothing | **Pass.** While Morgan (Couples Experience) was linked with Casey (no membership), Casey had **no** membership, access or add-ons and was charged nothing. After separation Morgan kept their membership, access, entitlement and payment record | live check |
| 19 | **Webhook delivery** | Every event processed | **Pass.** 98 events, 0 undelivered; 23 webhook requests in Netlify logs, all HTTP 200 | events.json, Netlify request logs |
| 20 | **Welcome emails and receipts** | Sent by the site to the member | **Triggered; delivery to be confirmed in the inbox.** The site doesn't log email sends. See the inbox checklist below | — |

**Inbox checklist (info@theartofconnect.com).** The fictional accounts used `info+sbx1@` … `info+sbx6@`, so these should be in the info inbox if plus-addressing delivers:

| Account | Expected emails |
|---|---|
| Avery (sbx1) | Membership confirmed (The Personal Society); payment receipt $39.99; cancellation scheduled; membership ended |
| Jordan (sbx2) | Membership confirmed (The Professional Society); receipt $499.90; membership ended (cleanup) |
| Morgan (sbx3) | Membership confirmed; receipt $19.99; membership ended (cleanup) |
| Casey (sbx4) | None (every card declined; nothing charged) |
| Riley (sbx5) | Payment failed $69.98, plus an owner alert "A membership payment failed" to info@; receipt $69.98; membership ended (cleanup). No welcome email (finding F4) |
| Taylor (sbx6) | Trial started (first charge December 17, 2026); membership ended (cleanup). No receipt, since the invoice was $0 |

Stripe itself does not email receipts in test mode; the site's own receipts above are the member receipts.

## 4. Findings that need a decision or a fix

| # | Severity | Finding | Recommendation |
|---|---|---|---|
| F1 | **High (policy)** | **Downgrades create a prorated credit.** Change membership uses Stripe proration (`create_prorations`). Dual → Professional on the same day produced unused-time credits, a net **−$20.00** applied to the next bill. That conflicts with the founder's policy of no discretionary or prorated refunds except where legally required. | A downgrade takes effect at the next renewal, with no credit: the member keeps the higher plan until then. This is a code change to `src/app/api/membership/change/route.ts` plus a test. Awaiting founder approval and legal confirmation of the wording. |
| F2 | Medium | **An upgrade isn't charged until the next renewal.** Singles → Dual grants Dual access immediately, but the $30.00 difference is only added to the next bill. Combined with F1, a member could upgrade and downgrade within a period and pay little. | Charge the difference immediately on upgrade (Stripe `always_invoice`), granting access once paid. Founder decision. |
| F3 | Medium | **Two checkout windows opened at the same moment.** The server check (test 12) runs when checkout starts. A member who opens two checkout windows before paying either could complete both, and nothing afterwards cancels a second membership. | When a member starts checkout, expire any earlier unfinished checkout for that member. The webhook should then cancel any second membership subscription and refund it in full, since a duplicate charge is an error, not a discretionary refund. This is within Directive 52's duplicate-billing requirement; awaiting approval to build. |
| F4 | Low | **No welcome email after a recovered first payment.** A member whose first payment fails and is then fixed gets a receipt but no welcome email: the welcome is only sent when a membership is created already active. | Also send the welcome when a membership first becomes active. Small fix. |
| F5 | Low | **Invoice line labels after a change.** Change membership renames the member's Stripe product, so the proration lines on the next invoice describe the old time under the new name (for example, "Unused time on Dual Society" for time that was Singles). | Resolved by the F1/F2 change; or give each package its own product. |
| F6 | Info | The Stripe-hosted Checkout page and the signed-in member gate weren't exercised from this environment (§2). | The founder runs **one** purchase in an **Owner testing session** (Owner Portal; Stripe test mode is enforced there) with card 4242 4242 4242 4242. That closes this gap. |

None of F1–F5 was changed during testing. The founder asked for testing and a report, and F1 and F2 depend on her refund-policy decision.

## 5. Cleanup and preservation

- **Stripe:**
  - The four remaining test subscriptions were ended without proration.
  - All six test customers were deleted.
  - All six test products were archived.
  - No refunds were issued.
- **Database (one transaction):**
  - Deleted the six fictional accounts and only their data: payments, subscriptions, trial records, access grants, security events, legal acceptances and test sign-up entries.
  - The account count was checked first (exactly 6, all `is_test`).
  - Verified afterwards: **0** accounts, **0** test sign-up entries, **0** orphaned payments or subscriptions.
  - The audit log keeps the creation and removal entries.
- **Existing members untouched.** These checksums were identical before and after:
  - profiles: 11
  - subscriptions: 10
  - access grants: 11
  - payments: 4
  - trials: 0
  - Journey usage: 2
  - couples: 0
  - the four launch switches, unpublished pricing, and the four held add-ons.

The temporary Supabase token is no longer needed and can be revoked.

## 6. Journey coordination (ChatGPT Work)

The founder has approved Journey minute transfers (Share Your Journey) and rollover. Both belong to ChatGPT Work, which owns Journey. `docs/audits/directive-52-journey-handoff-for-work.md` §3 and §5 record the approval and the requirements already specified. Peace changed no Journey code.

## 7. Status of four requested features

| Feature | Directive 52 requirement | Status |
|---|---|---|
| **Annual photograph refresh** | Current photo at enrollment; expires after 12 months and shows a branded placeholder; no suspension or matchmaking penalty; no paid identity check; changing only the background doesn't reset the photo's age | **Not built.** Profile photos can be uploaded and changed, and location data is stripped. There is no photo date, expiry, placeholder or reminder. A dormant check (`matchmakingBlockers()`, `src/lib/onboarding.ts:272`) would block matchmaking without a current photo if it were wired in, which conflicts with "no penalty"; it must not be wired in as written. Decision pending: reminder timing (30 and 7 days proposed). |
| **Profile background customization** | Free 5 and Elite 20 approved (Singles 8, Professional 10, Dual 12, Executive 15 proposed); labeled digital backgrounds with preview and an original option; original and blur open to everyone; no face or beauty alteration | **Not built.** Nothing exists yet. Decisions pending: the intermediate counts, what happens on downgrade, and on-device versus server processing (cost and privacy). |
| **Personal contact information restrictions** | No addresses or phone numbers in profiles, posts, comments, messages, media, attachments or Journey; enforced on the server; business contact details only under approved rules | **Partly built.** The database refuses email addresses, US phone numbers, Social Security, card and bank numbers, and passwords in social posts, comments, messages, profile headline and bio, Circle, business messages, deal rooms and applications. These are covered by security checks v43-8/9 and v46-3/6. **Gaps:** street addresses on most surfaces (only The Becoming Circle checks them); social media handles; Journey messages; photo captions; event text; images and attachments; approved business contact rules (founder approval needed). |
| **Professional Credential Intelligence System** | An owner-editable, versioned rules registry by profession, service and jurisdiction (licensed, conditional, experience-based); license verification with the issuer; expiry and renewal; regulated bookings blocked on lapse; separate marks; no document uploads until secure storage is approved | **Foundation only.** Built today: a single license (type, number, state, expiry) on the professional application; licensed types required to provide one; an approval checklist and guard; self-entered licensed states; business advisor credentials; an Owner Portal review queue. **Not built:** the rules registry, the service-to-rule mapping, multiple jurisdictions, expiry reminders and renewal, credential checks at booking, separate marks, and document handling. Decisions pending: provider fee (no provider pricing is published), jurisdiction rules with legal review, reverification interval. Professional applications stay off. |

Nothing beyond previously approved requirements was built.
