# Directive 52: implementation report and migration package

**Date:** December 2, 2026. **Prepared by:** Peace.

**Branch:** `claude/founder-update-dec-02`.

**Companion reports:**
- [What already existed](directive-52-existing-implementation-2026-12-02.md)
- [Journey handoff to ChatGPT Work](directive-52-journey-handoff-for-work.md)

Nothing in this report has been applied to the live database, published or switched on. The migration was completed and tested before production write access was requested, as you asked.

## 1. Couples conversion

**Done in the migration and code:**
- **Joint plan retired, not renamed:** the joint Couples Membership (`couples-membership`) is retired from new enrollment (`is_active = false`). Its name, price and history are unchanged; no live subscription uses it.
- **One purchasable Couples Experience:**
  - It is a single catalog add-on, `couples-experience`, at $19.99 per person per month.
  - The builder's "In Love as a couple" choice and the catalog tile are the same product, charged once.
  - A trigger keeps the old `pricing_config` price fields in step with the add-on, so no screen can show a second price.
- **Couples on any membership:** Couples can be added to any membership, including the Free foundation. Elite Concierge includes it; nothing is charged.
- **No inheritance:** accepting a partner invitation now only links the two accounts (`accept_partner_invitation`). Access that came from a partner's upgrade (`source = 'couples_upgrade'`) is withdrawn: 0 live rows today. Access the partner holds through their own subscription or an owner grant is kept (test v67-7).
- **Records preserved:** couples, couple members, invitations, shared goals, milestones, calendar events and shared spaces are not touched.

**Tested on the throwaway database (722 checks pass):**

| # | Scenario | Result |
|---|---|---|
| 1 | Elite linked to Free | Elite holds all 7 add-ons; the Free partner holds 0 and has no level |
| 2 | Executive linked to Professional | Each holds only their own (6 and 2); the Professional partner has no Executive level |
| 3 | One partner buys Couples | The partner accepts the invitation and receives nothing; their own comp grant stays |
| 4 | Both buy Couples | Two separate subscriptions, each billed to its own member ($19.99 and $69.98) |
| 5 | One partner downgrades | Only that partner changes (7 → 3); the partner's credits (10) and the couple's records remain |
| 6 | Partners separate | Both memberships and credits unchanged; the shared goal record remains |
| 7 | One partner cancels | Their paid access ends and their credits stay theirs; the partner is untouched |

A member cannot read a partner's entitlements, and members cannot change subscriptions (v67-12).

**Your verification requirements (database checks v67-1 to v67-19, 728 database checks and 266 unit tests pass):**

| Requirement | How it is verified |
|---|---|
| Membership privileges remain individual | v67-5, v67-6 and v67-9 to v67-12: each partner's add-ons and level come only from their own subscription; a member can't read a partner's entitlements |
| Journey minutes remain individual | v67-9, v67-10, v67-11 and v67-18: balances unchanged through downgrade, separation and cancellation; a member can't create credits or move a partner's credits |
| Linking accounts triggers no charge or inherited premium access | v67-7 and v67-14: Executive invites Free; before and after are identical (1 subscription, $99.99, 0 access, 0 add-ons, 16 credits) |
| Independently purchased add-ons work without another upgrade | v67-15 plus a unit test: Couples on the Free foundation grants In Love (couple) at $19.99, with no membership required |
| Separation deletes nothing personal | v67-10 and v67-16: private reflections, milestones, subscriptions, credits and add-ons are intact for both partners; the shared goal record remains |
| Elite is never charged for included services | v67-17 plus a unit test: all seven add-ons are included; Elite with every add-on selected is still $249.99 |
| Duplicate charges are prevented at checkout and on the server | v67-19 plus unit tests: (1) checkout asks the database (`can_start_membership_checkout`, server-only) and can't start a second membership; (2) a repeated Stripe event records one subscription; (3) included or held add-ons are dropped from every server quote |

**Share Your Journey is not built.** Minutes can't be moved by anyone today (v67-18). It is a Journey balance feature, so it belongs to ChatGPT Work, and its transfer rules are still proposals awaiting your approval.

**Journey allowance inheritance: resolved by ChatGPT Work** (commit 5d79260 in this pull request). Journey now uses only the signed-in member's own subscription for text, voice and included Private Sessions. Every Journey purchase and Auto-Reload is credited to the buyer. A Free member who adds the Couples Experience gets no new included Journey allowance; pay-as-you-go credits stay available to them.

Work tested seven fictional account scenarios. On the combined code (this pull request plus #120), 271 unit tests and 728 database checks pass.

**Reconciliation:** none is needed. The live database has no linked couples, no Journey credits or purchases, and no usage recorded against anyone but the person who used it.

## 2. Membership pricing

| Membership | Monthly | Annual (10 months) | Database before | After migration |
|---|---|---|---|---|
| Singles | $39.99 | $399.90 | $39.99 ✓ | unchanged |
| Professional | $49.99 | $499.90 | **$29.99** | $49.99 |
| Dual Society | $69.99 | $699.90 | **$59.99** | $69.99 |
| Executive Private | $99.99 | $999.90 | $99.99 ✓ | unchanged |
| Elite Concierge | $249.99 | $2,499.90 | $249.99 ✓ | unchanged |

Annual billing already charges 10 months (`pricing_config.annual_months_charged = 10`, no package overrides).

**Where prices appear:** the membership pages, package builder, upgrade recommendations, checkout, change-membership flow and Owner Portal all read the one database catalog (`get_public_pricing`). Checkout and change-membership recalculate every amount on the server and never trust the browser.

**Duplicate billing is prevented on the server:**
- **Included add-ons:** an add-on a package already includes is never charged. For example, Executive plus CONNECT 360 costs $99.99.
- **Singles and Professional add-ons:** these resolve to the lowest genuine package. Professional plus Singles is Dual Society at $69.99, not $89.98.
- **One subscription per member:** checkout now refuses to start a second membership subscription for a member who already has one. They are sent to Change membership instead.
- **Unit tests:** 264 pass, including 5 new Directive 52 pricing tests.

**Stripe Sandbox products:** checkout creates prices inline from the database on each Sandbox session, so there are no stored Stripe products to reconcile. Netlify holds only a test key.

## 3. Build Your Own Membership catalog

All seven approved add-ons are populated with their approved prices and with the packages that already include them:

| Add-on | Price | Included with | Sold now? |
|---|---|---|---|
| Couples Experience | $19.99 | Elite | Yes |
| Singles Experience | $39.99 | Singles, Dual, Executive, Elite | Yes (as In Love) |
| Professional Experience | $49.99 | Professional, Dual, Executive, Elite | Yes (as In Business) |
| CONNECT 360 | $29.99 | Executive, Elite | **No:** overlaps to be clarified (§2) |
| My Intelligence Office | $24.99 | Executive, Elite | **No:** it sits inside CONNECT 360 today |
| Capital & Funding Intelligence Center | $19.99 | Executive, Elite | **No:** it sits inside CONNECT 360 today |
| Career Advancement | $14.99 | Professional, Dual, Executive, Elite | **No:** its contents aren't defined yet |

The four that aren't sold yet show their price and say "Available once its contents are confirmed." The server drops them from any request.

**Status: not complete.** As you directed, the catalog stays incomplete until package selection, recommendations, Sandbox checkout, activation and access permissions are tested end to end. Sandbox checkout can't be run from my environment, and the four held add-ons need your decision first.

## 4. Database migration package

**File:** `supabase/migrations/20270209000001_d52_pricing_individual_couples.sql`

**Affected tables and objects:**

| Object | Change |
|---|---|
| `membership_packages` | Professional set to 4999 and Dual Society to 6999; `couples-membership` set inactive |
| `membership_addons` | New columns `included_in` and `purchasable`; the 7 rows inserted (table empty today) |
| `pricing_config` | Couples name and description updated; price set to 1999 (currently null) |
| `experience_access` | Rows with `source = 'couples_upgrade'` revoked (0 live rows) |
| Functions | `accept_partner_invitation` (no grant), `get_public_pricing` (add-on fields; provider prices withheld), and new `addon_included`, `member_addons`, `sync_couples_addon_price`, `can_start_membership_checkout` |
| `dev_tracker` | 4 rows |

**Backup before applying:**
- Take a Supabase backup or point-in-time snapshot, or export the five tables above.
- Record the current values: Professional 2999; Dual 5999; `couples-membership` active; `pricing_config` couples name "Couples upgrade", description "Adds a second, secure login for your partner and your shared relationship space.", price null.

**Expected results after applying:**
- The v3-0 check returns `personal-society:3999, professional-society:4999, dual-society:6999, executive-private:9999, elite-concierge:24999`.
- `membership_addons` holds 7 rows.
- No provider price appears publicly.
- Live member subscriptions (2 Elite, 7 Singles, 1 Executive) are unchanged. Their stored amounts change only at a Stripe update.

**Rollback (one transaction):**

```sql
begin;
update public.membership_packages set monthly_price_cents = 2999 where slug = 'professional-society';
update public.membership_packages set monthly_price_cents = 5999 where slug = 'dual-society';
update public.membership_packages set is_active = true where slug = 'couples-membership';
drop trigger if exists sync_couples_addon_price on public.membership_addons;
drop function if exists public.can_start_membership_checkout(uuid);  -- deploy the previous checkout code first
update public.membership_addons set is_active = false where slug in ('couples-experience','singles-experience','professional-experience','connect-360','my-intelligence-office','capital-funding','career-advancement');
update public.pricing_config set couples_upgrade_name = 'Couples upgrade',
  couples_upgrade_description = 'Adds a second, secure login for your partner and your shared relationship space.', couples_upgrade_monthly_cents = null;
-- Restore the previous function bodies by re-running them from:
--   accept_partner_invitation: supabase/migrations/20261126000001_membership_enrollment.sql (lines 406–436)
--   get_public_pricing:        supabase/migrations/20270112000002_elite_all_inclusive.sql
commit;
```

Revoked inherited access is not re-granted on rollback. There were 0 such rows.

**Order:** apply this migration **before** merging pull request #119. The new checkout asks the database for `can_start_membership_checkout` and refuses to start if the function is missing, so it fails closed.

**Access requested:**
- A single Supabase personal access token with the **database_write** scope only.
- Scoped to The Art of Connect project and set to expire in **1 day**.
- Not unrestricted, not permanent.
- I'll use it to apply this one migration, then confirm the expected results above.

## 5. Launch controls

The live switches are **ON**: Public registrations, Live payments, Professional applications and Identity verification. The production launch lock is released.

Real charges can't happen today, because the only Stripe key is a test key and pricing is unpublished (`is_published = false`). Even so, Directive 52 asks for these switches to be off.

**Owner Portal steps:**
1. Sign in at theartofconnect.com and open **Owner Portal → Settings → Launch controls** (`/admin/settings`).
2. Under **Feature switches**, find **Public registrations** and click **Turn off**.
3. Find **Live payments** and click **Turn off**.
4. Recommended, because these are also commercial launch switches:
   - Turn off **Professional applications**. Provider pricing isn't approved.
   - Turn off **Identity verification (Stripe Identity)**. Each verification costs money.
5. Leave these on so private QA keeps working:
   - **In Business**, **In Love** and **In Life** experiences, so existing members keep access.
   - **QA Journey testing**.
6. Add each private QA tester's email under **Signup allowlist** on the same page. Allowlisted emails and owner-test accounts can still register while public registration is closed. One email is on the list today.

**What keeps working after the switches are off:**
- Owner and staff Sandbox checkout (staff test checkout works only while Live payments is off).
- The owner testing session.
- QA Journey testing.
- Allowlisted and owner-test registrations.

**Emergency option:** setting `LAUNCH_LOCK=true` for the production context in Netlify closes every switch at once. It also closes the experiences for existing members, so use it only in an emergency.

## 6. Professional Credential Intelligence System

Full findings are in the [existing-implementation report](directive-52-existing-implementation-2026-12-02.md).

**Already exists:**
- Counselor application with license type, number, one state, expiry, lookup link and a five-item checklist.
- A database guard that blocks approving a licensed clinician until identity, license lookup and disciplinary checks are recorded (tested).
- The Owner Portal review queue.
- A separate CONNECT 360 advisor credentials table.
- A private credentials storage bucket. It is unused.

**Needs development:**
1. **Rules registry:** maps service and jurisdiction to regulated or unregulated, with requirements, so renaming a service can't bypass a check. This is the core of "regulated vs unregulated by services and jurisdictions".
2. **Expiry handling:** reminders, renewal, and booking blocked when a credential expires or the counselor isn't licensed in the client's state.
3. **Secure document upload:** with an audit trail and a retention policy.
4. **Separate marks** for identity, license, credentials and experience.
5. **Provider workflow:** agreements signed before payment, the Credential Accuracy Declaration and Scope of Practice, multiple jurisdictions and a service catalog.
6. **Listing tied to an active provider subscription.**

**Provider pricing:** withheld from the public catalog by this migration. The proposed $99.99 / $999.90 is not published.

I'll start with the rules registry once you confirm this order.

## 7. Founder decisions needed

1. Apply access: the 1-day database_write token (§4).
2. Turn off the launch switches (§5).
3. What CONNECT 360, My Intelligence Office and Capital & Funding each contain as separate add-ons, and what Career Advancement includes.
4. A Journey allowance for the Couples Experience, if any.
5. The provider fee ($99.99 / $999.90 proposed).
6. Plan changes currently use Stripe proration. A downgrade creates a prorated credit, which conflicts with "No prorated ordinary refunds". Legal review is required before this is changed.
7. Sandbox checkout end-to-end run (owner test session), to complete the catalog.

## 8. Rollout log (founder authorization, December 2, 2026)

| Step | Result |
|---|---|
| 1. Public registrations and Live payments off | `registrations_open` and `payments_live` both false (set 21:42:18 UTC), with audit_log entries. |
| 2. Stripe in Sandbox; private QA available | Only the test secret key is configured; no live key exists. Staff test checkout and allowlisted QA sign-ups remain available while payments are off. |
| 3. Backup and rollback | Backup `docs/audits/backups/d52-pre-migration-2026-12-02.json` (21:42:54 UTC). Rollback `docs/audits/backups/d52-rollback.sql`, tested on a throwaway database. |
| 4. Migration applied | `20270209000001_d52_pricing_individual_couples.sql`, recorded in `schema_migrations`. |
| 5. Prices verified | Monthly: Singles $39.99, Professional $49.99, Dual $69.99, Executive $99.99, Elite $249.99. Annual (10 months): $399.90, $499.90, $699.90, $999.90, $2,499.90. Couples Experience $19.99 per person per month, included in Elite. Seven add-ons present; four business add-ons held (not purchasable). The retired Couples Membership is inactive. Elite expedited fee $995, inactive. |
| 6. Records intact | All 10 subscriptions unchanged (none updated by the migration). Entitlements unchanged. 11 complimentary access grants intact. 0 inherited partner grants existed. Profiles, private reflections and Journey usage unchanged. |
| 7. GitHub checks and merge | All checks passed on 52c82ff; PR #119 squash-merged as 704020d. |
| 8. Deployed and verified | Netlify deploy 6b1092504ea6e61d5ca6a54c is live. The membership page loads with no script errors. It shows "Membership enrollment opens soon" and no prices, because pricing is unpublished. All seven add-ons are listed, with the four held ones marked "Available once its contents are confirmed". The retired Couples Membership is not shown. Unauthenticated checkout returns 401. No provider prices are published. |
| 9. Development Tracker | d52-pricing and d52-couples-individual: deployed. d52-addon-catalog and d52-provider-pricing: deployed, awaiting owner approval. None is marked operational until a Sandbox end-to-end checkout and the founder's approvals are complete. |

**Still restricted:** public enrollment, live payments, published pricing, the four business add-ons and provider pricing.

**Next:** the founder can revoke the temporary Supabase write token now.
