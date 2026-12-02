# Directive 52: what already exists (read-only audit, December 2, 2026)

**Baseline:** committed `main` at `baa4d17` (#118). The working tree on branch `claude/founder-update-dec-02` also holds
**uncommitted** directive 52 work that is not on main and is not counted below: `supabase/migrations/20270209000001_d52_pricing_individual_couples.sql`
(new prices, joint Couples retired, inactive Build Your Own add-on rows) and a `src/app/api/stripe/webhook/route.ts` edit that
stops partners inheriting Couples access. It is noted under Topic E where it matters.

**Method:** I read migrations, server actions, pages and tests. I did not run the database suite (`supabase/tests/run.sh`) or
`npm test`. "Tested" below means a check exists in `tests/*.test.ts`, or a `supabase/tests/rls_checks_v*.sql` check
has a recorded result in `supabase/tests/expected.out`. It does not mean I re-ran it.

**Classification:** **Built & tested** · **Built untested** (code exists, no test) · **Partial** (part of the requirement) · **Missing**.

---

## A. Professional Credential Intelligence (§7)

### What exists

| Area | Evidence |
|---|---|
| Application/credential record | `counseling.applications`, from `20261124000001_foundation.sql:526-542`: `license_type`, `license_number`, `license_state` (one state), `license_expires_on`, `specialties[]`, `document_paths[]`, `status` (`submitted/in_review/approved/rejected/more_info`), `reviewer_id/notes/reviewed_at`. Later additions: `professional_type` enum (`licensed_clinical/coach/mentor/other_nonclinical`), `certifications`, `website`, `experiences[]`, `years_experience` (`20261125000001_experiences_v2.sql:34,59-73`), and the checklist booleans `license_verified`, `license_lookup_url`, `identity_checked`, `disciplinary_check_clear`, `insurance_confirmed`, `references_checked` (`20261127000001_trust_safety_launch.sql:227-233`). |
| DB rules | CHECK `licensed_requires_license` requires type, number and state for `licensed_clinical` (`experiences_v2.sql:69-72`). Trigger `counseling.guard_application_approval` blocks approval without `identity_checked`. For a licensed clinician it also requires `license_verified`, `disciplinary_check_clear` and a lookup URL (`trust_safety_launch.sql:238-253`). Insert is allowed only while `counselor_applications_open` is on (`foundation.sql:628-629`). Only owner/admin can read others' applications or update them (`foundation.sql:626-631`). |
| Listing record | `counseling.counselors` has `credentials` (free text), `is_verified`, `is_listed`, `professional_type` (`foundation.sql:545-557`) and, from `20261224000001_wellness_center.sql:11-21`, `licensed_states[]`, `provider_type`, insurance fields and more. Trigger `guard_counselor_update` means only owner/admin can set `is_verified` or `provider_type` (`wellness_center.sql:24-34`). **The counselor types `licensed_states` themselves** (`src/app/actions/counseling-booking.ts:86`, form at `src/app/(member)/app/wellness/practice/page.tsx:134`). |
| Second, separate credential table | `business.advisor_credentials` (`20270120000001_business_development_suite.sql:360-390`): `advisor_type` (attorney/accountant/business_advisor/financing_professional/other), `credential`, `jurisdiction`, `license_number`, `status` (`submitted/verified/not_verified/expired`), `verification_source` (https), `verified_by/at`. Trigger `guard_credential`: only the owner can verify, verification needs a source, and member edits are forced back to `submitted`. RLS is at `:1164-1168`. It feeds CONNECT 360 advisor labels (`20270125000001_connect360_screens.sql:25`). There is no expiry date column and no test. |
| Application screen and action | `src/app/(site)/professionals/apply/page.tsx` shows `ProfessionalApplicationForm` once applications are open, or `ProfessionalInterestForm` before that. `submitProfessionalApplication` (`src/app/actions/professionals.ts:75-145`) requires license type, number and state for licensed clinicians (`:113-115`), uses rate limiting and Turnstile, and inserts at `:119`. **It has no file upload, so `document_paths` is never written.** |
| Owner Portal review queue | `src/app/admin/counselors/page.tsx` lists applications with a 5-item checklist, lookup URL, notes and Approve / In review / Request info / Reject (`:53-78`). `reviewApplication` (`src/app/actions/admin.ts:56-111`) saves the checklist, relies on the DB trigger to refuse incomplete approvals (`:83`), upserts `counseling.counselors` with `is_verified=true` on approval (`:85-97`), sends an outcome-only email (`:98-107`) and writes `audit()` (`:108`). Nav roles are owner, executive and admin (`src/lib/admin.ts:23`), but RLS lets only owner and admin read or update applications. |
| Credential document storage | Private Supabase Storage bucket `credentials` (`foundation.sql:675-682`): applicants insert into their own folder, and the applicant plus owner/admin can read. This is **the project's own Supabase Storage, not the testing-only AWS vault** (`20270124000001_vault_aws_testing.sql` covers `business.document_versions` only). There is no malware scan, no retention job, no read audit, and no upload path in the app. |
| Regulated booking | `counseling_open_slots` and `counseling_request_appointment` (`20270207100001_booking_and_formation.sql:89-153`) require only `is_verified and is_listed`. **They do not check license expiry, `licensed_states` against the client's state, or service scope.** Booking stays closed until `counseling_live` and `counseling_center_open` are both on (`:76-86`). |
| Legal text | The Professional Provider Agreement seed (`20261204000002_legal_seed.sql:872-900`) promises license lookup, reverification, pausing bookings on expiry, and jurisdiction limits. The reverification interval is left as `[OWNER DECISION REQUIRED]` (`:888`). |

### Test evidence

| Check | Proves |
|---|---|
| `rls_checks_v2.sql` v2-14 / v2-15 | A licensed application without license fields is refused; a coach without a license is accepted. |
| `rls_checks_v4.sql` v4-18 / v4-19 | Approval is refused without verification, and succeeds after identity, license lookup and disciplinary check. |
| `rls_checks_v26.sql` v26-2 | A counselor cannot make themselves in-house. |
| `rls_checks_v64.sql` v64-1…11 | Booking launch gating, fictional-only pre-launch testing, no double booking, appointment privacy. **No check covers credentials.** |
| `tests/legal.test.ts:23` | `PROFESSIONAL_DOCS` includes `professional-agreement`. |
| None | `credentials` bucket policies (`supabase/tests/stub.sql:12` stubs `storage.objects` with no policies run against it), `business.advisor_credentials`, expiry, Owner Portal actions. |

### Requirement classification

| §7 requirement | Status | Evidence |
|---|---|---|
| Owner-editable, versioned rules registry by profession, service, provider location and client jurisdiction | **Missing** | No table or lib. The only jurisdiction registries are tax sources and formation states (`20270118000001`, `20270122000002`). |
| Distinguish license-required, conditional and experience-based | **Partial** | A 4-value `professional_type` enum. It is self-selected and has no conditional tier. |
| Do not infer permission from title; multiple service categories each checked; block bypass by renaming | **Missing** | `specialties` is free text, and there is no service-to-rule mapping. |
| Unknown or ambiguous requirements go to manual review | **Partial** | Every application is reviewed manually, but there is no ambiguity routing. |
| Collect ID, current photo, CV/portfolio, degrees, licenses, insurance, references by rule | **Partial** | Checklist booleans exist (`identity_checked`, `insurance_confirmed`, `references_checked`). No documents are collected, and there is no photo or CV field. |
| Verify with the issuing authority, not by upload alone | **Built & tested** (licensed clinical only) | Trigger requires `license_verified` and a lookup URL (v4-18/19). It is a manual attestation, with no automated board lookup. |
| Record jurisdiction, number, scope, status, expiry and evidence | **Partial** | Number, one state, expiry date and a lookup URL exist. There is no scope field, no per-credential status, and no multi-jurisdiction support (`licensed_states` is self-entered on the listing). |
| Owner review queue with approve, reject and request info | **Built untested** | `/admin/counselors` and `reviewApplication`. DB approval guard is tested. The UI flow and `more_info` resubmission are not, and applicants have no screen to respond. |
| Expiry reminders and renewal verification | **Missing** | `license_expires_on` is only displayed (`admin/counselors/page.tsx:47`). No cron job (`src/app/api/cron/` has only `checkins`). |
| Restrict regulated bookings when credentials lapse | **Missing** | Booking functions do not read expiry. |
| Distinct emblems for identity, license, credentials and experience | **Missing** | There is one counselor `is_verified` chip (`practice/page.tsx:59`). Emblems in `src/lib/brand.ts:99-101` are membership marks only. |
| Private documents, role-based access, access audit, malware scan, retention | **Partial** | The private bucket and RLS exist but are untested. There is no read audit, no malware scan and no retention policy. |
| Do not accept documents until approved secure storage is live | **Built (by absence)** | The app has no upload path. The bucket exists, though, and is writable by any authenticated user into their own folder. |
| Clinical services closed pending compliance | **Built & tested** | `counseling_center_open` and `counseling_live` (v26-5, v64-1). |
| Journey cannot approve a professional | **Built (by absence)** | Only `reviewApplication` (staff) sets `is_verified`, and the trigger guards it. |

---

## B. Professional Provider membership workflow (§6)

| Item | What exists |
|---|---|
| Foundational account → application | The application needs a signed-in viewer (`professionals.ts:76-77`). A professional sign-up type exists (`20261126000001_membership_enrollment.sql:291,321-332`, test v3-17). |
| Services and jurisdictions | `experiences[]` (business/counseling/relationships), comma-separated `specialties`, and one `license_state`. **There is no service catalog and no multi-jurisdiction support.** |
| Agreements | `PROFESSIONAL_DOCS` (`src/lib/legal-requirements.ts:24`): professional-agreement, terms, privacy, e-communications, community-standards, subscription-auto-renewal, refund-policy, counseling-disclaimer. The form has one un-prechecked required box (`src/components/ProfessionalForms.tsx:116`). `record_legal_acceptance` runs **after** the application insert (`professionals.ts:131-134`), not before it. There is no Credential Accuracy Declaration or separate Scope of Practice document. All legal documents are seeded as drafts (v9-1), so `allInEffect` blocks applications outside a test session (`:111`). |
| Signed record | `legal_acceptances` holds the version and text fingerprint, cannot be altered or deleted, and cannot be written for another account (v9-14, v9-15, v9-19, v9-21). Members have **no download screen**; only `/admin/legal/[slug]/print` exists. |
| Admin approval before payment | `/api/checkout` `kind:"professional"` returns 403 unless `counseling.counselors.is_verified` (`src/app/api/checkout/route.ts:134-140`) and records acceptance of `professional-agreement`, auto-renewal and refund before checkout (`:142-147`). **No test.** |
| Provider subscription and price | `public.professional_packages`: standard-provider $29, professional-provider $59, premium-provider $99 monthly (`20261202000001_membership_packages.sql:90-97`). Annual = monthly × `annual_months_charged` (10). The proposed $99.99 / $999.90 single package does not exist. Checks v7-1 and v7-5 cover prices and write protection. |
| Listing activation after subscription | **Not gated.** A verified counselor sets `is_listed` themselves (`counseling-booking.ts:87`) with no subscription check. |
| Provider dashboard | `/app/wellness/practice` ("My Counseling Practice"): listing, weekly availability, own fees, confirm/decline/cancel/complete/no-show. Backed by `counseling-booking.ts` and `counseling_respond_appointment` (v26-1, v26-4, v64-9…11). There are no reminders, rescheduling, reporting, pause-availability toggle (only unlisting), secure messaging or webinars in it. |
| Webinars hosting | Professional Society member-hosted webinars (`src/app/actions/webinars.ts:78-150`, `20261206000001_knowledge_exchange.sql`, v11-1…15). They are not tied to provider status. |

| §6 requirement | Status | Evidence |
|---|---|---|
| Distinct provider membership vs Professional $49.99 | **Partial** | Separate `professional_packages` table, but 3 tiers at unapproved prices. |
| One combined hosting/booking fee, no commission | **Built untested** | No payment is taken in booking (`booking_and_formation.sql:5`), so no commission exists. |
| Provider application | **Built & tested** (DB) | v2-14/15, v3-17. |
| Select services and jurisdictions | **Missing** | Free-text specialties and one state. |
| Secure credential submission | **Missing** | No upload UI. |
| Sign all agreements before enrollment and payment | **Partial** | Acceptance is recorded at application (after insert) and again at checkout. Two named agreements are missing. |
| Save as draft | **Missing** | Only submit. |
| Verification and approval before activation | **Built & tested** (DB guard) | v4-18/19. |
| No paying to bypass approval | **Built untested** | `checkout/route.ts:137`. |
| Provider subscription → listing activation | **Missing** | `is_listed` is self-set with no subscription check. |
| Downloadable signed copy for provider | **Missing** | Admin print view only. |
| Dashboard: listings, calendar, bookings | **Built & tested** | v64. |
| Dashboard: reminders, rescheduling, reporting, webinars, pause, secure comms | **Missing** | None in `/app/wellness/practice`. |

---

## C. Profile photo rules (§5)

| Item | What exists |
|---|---|
| Storage and tables | `public.social_profiles.avatar_path` (`20270111000001_social_core.sql:35`). `public.social_photos` has `path`, `caption`, `visibility` (members/connections/private), `status` and `created_at` (`:262-270`). Private bucket `member-photos` has owner-folder upload and visibility-based read (`:309-315`). |
| Limits | `social_photo_limit()` sets gallery photo counts: free 5, paid 15, Elite 30, each owner-configurable (`:272-278`, settings `:630-632`). These are **photo counts, not background counts**. |
| Upload | `cleanImage` (`src/app/actions/social.ts:25-35`) accepts JPEG, PNG or WebP up to 10 MB and re-encodes with `sharp` to WebP. sharp drops EXIF/GPS unless `withMetadata` is called, so **location metadata is stripped**. The same re-encode exists in `sanctuary.ts:152` and `assist.ts:33`. Avatar set and clear is at `social.ts:74,85-91`. |
| Enrollment and verification | `matchmakingBlockers()` contains "Verify a current photo" (`src/lib/onboarding.ts:272`) and is unit-tested (`tests/onboarding.test.ts:78`), but **no app code calls it**. Enrollment does not require a photo. |

| §5 photo requirement | Status | Evidence |
|---|---|---|
| Current photo required at foundational enrollment | **Missing** | No enrollment step or column. |
| Voluntary update anytime | **Built untested** | `uploadSocialPhoto` / `updateSocialPhoto`. |
| Optional refresh on package purchase | **Missing** | — |
| 12-month photo age, expiry, branded question-mark placeholder | **Missing** | No `photo_taken_at` or expiry column. `Avatar` falls back to the name. |
| No penalty for expired photo | **n/a / risk** | The unused `matchmakingBlockers` would block matchmaking without a "verified current photo". Reconcile it before wiring. |
| Visibility settings respected | **Built & tested** | `social_can_see_photo`; v38-14 shows private photographs stay private. |
| Backgrounds (Free 5 / Elite 20, intermediate counts), labeled, preview, original option | **Missing** | No background feature or catalog. |
| Original/blur options for everyone | **Missing** | — |
| No face/identity alteration | **Built (by absence)** | Only resize and re-encode. |
| Strip location metadata | **Built untested** | sharp re-encode. No test asserts EXIF removal. |
| Identity verification separate from emblems | **Built** | CLAUDE.md directive 40; `member_marks` (`20270130000001_membership_distinctions.sql:39`). |

---

## D. Contact-information protection (§5)

| Item | What exists |
|---|---|
| DB detector | `public.shield_findings(text)` (`20270116000001_becoming_circle.sql:7-17`) detects email, US phone, SSN, card, bank and credentials. **It has no street-address pattern.** `shield_guard()` raises `SAFETY_SHIELD:<kinds>` (it blocks rather than redacts). It was extended at `20270119000001_intelligence_division.sql:48-59`. |
| Where triggers apply | `social_posts`, `social_comments`, `social_messages`, `social_profiles` (headline, bio) (`becoming_circle.sql:34-37`); `circle_posts` (`:141`); `circle_suggestions` (`:202`); intel assignments, events, watchlist and corrections; business proposals, deal rooms, room items and messages, document reviews, funding communications, collaboration requests (`business_development_suite.sql`, `professional_readiness.sql:78`); `member_applications` (`20270207200001:105`). `business.messages` uses the full shield before acceptance and the financial-only shield after (`business_development_suite.sql:553`). |
| App-side screen | `screen()` in `src/lib/circle.ts:28-71` adds a **street-address** regex (`:36`) plus threat, fraud and disrespect rules. It is used only by `src/app/actions/circle.ts` and `circle-admin.ts`. |
| Not covered | Journey messages (`journey_messages`, no trigger), `relationships.*` (no messaging tables), `counseling.*` appointment names, social `caption` on `social_photos`, `social_events` text, image or attachment content (no OCR), and public business contact exceptions (no rule set). |
| Reporting, blocking, moderation | `public.moderation_reports` (`foundation.sql:200`), `public.blocks` (`trust_safety_launch.sql:121`), `social_reports` (`social_core.sql:372`), `circle_reports`, `business.reports` with owner safety access logging (`professional_society.sql:213-236`), `/admin/moderation`, `/admin/safety`. |

| Check | Proves |
|---|---|
| `tests/circle.test.ts:19-26` | `screen()` refuses phone, email, SSN, card, password and street address, and allows websites. |
| v43-8 / v43-9 | `shield_findings` detects phone, email, SSN and card; a circle post with a phone number is refused even when the page is bypassed. |
| v46-3 / v46-6 | Contact details are blocked in business messages before acceptance; bank numbers stay blocked after. |
| v38-11, v4-1…3, v10-13…20 | Blocking hides content and closes conversations; owner safety access needs a report and is logged. |

| §5 contact requirement | Status | Evidence |
|---|---|---|
| Phones and emails blocked in profiles, posts, comments, messages | **Built & tested** (social, circle, business) | Triggers plus v43/v46. Social-table triggers are not directly tested; the shared function is. |
| Addresses blocked | **Partial** | App regex in Circle only. The DB detector has no address pattern. |
| Media, attachments, captions | **Missing** | No caption trigger and no image or text extraction. |
| Journey | **Missing** | No shield on Journey input or output. |
| Private email, exact location, identity and financial documents | **Partial** | SSN, card and bank are detected; `show_location` defaults to false (v38-1). |
| Public business contact rules | **Missing** | No allow-list. |
| Redaction (vs refusal) | **Missing** | Content is refused only. |
| Reporting, blocking, moderation | **Built & tested** | See checks above. |

---

## E. Individual billing / Build Your Own (§1–2), trials, refunds (§4)

### Committed model (main)

| Item | What exists |
|---|---|
| Packages | `public.membership_packages` (`20261202000001_membership_packages.sql:16-38,47-88`). Active: professional-society **$29.99**, personal-society $39.99, **couples-membership $59.99 (joint, "two secure logins")**, dual-society **$59.99**, executive-private $99.99, elite-concierge $249.99 (`all_access`, `20270112000002`). Retired: art-of-becoming, business-life, life-love, complete-society (`20270114000001_membership_access_v2.sql:9-10`). There is no Free package row; The Art of Becoming is free through `has_experience('counseling')` (`:18-28`). |
| Annual | `pricing_config.annual_months_charged = 10` (`membership_packages.sql:41-45`), or a per-package `annual_price_cents` override. `quote()` (`src/lib/pricing.ts:196-202`) computes it, and checkout uses Stripe `interval: year` (`checkout/route.ts:63,103`). **Journey allowances do not accrue monthly for annual plans**: no interval logic in the allowance migrations. |
| Couples | `pricing_config.couples_upgrade_*` (`20261126000001_membership_enrollment.sql:36-38`), with `matchPackage` adding the upgrade (`pricing.ts:138-155`). **The partner inherits In Love**: `accept_partner_invitation` grants `experience_access` with source `couples_upgrade` (`membership_enrollment.sql:426-433`), and the committed webhook upserts it for partners (`HEAD:src/app/api/stripe/webhook/route.ts:130-136`). `journey_effective_tier` gives couples the higher allowance (`20270201100001_couples_level_up.sql:5-17`). |
| Add-on catalog | The `public.membership_addons` table exists (`membership_enrollment.sql:88-101`) and is read by `get_public_pricing` (latest `20270112000002_elite_all_inclusive.sql:161-205`) and by checkout. **No committed migration inserts any add-on row**, so the committed catalog is empty. Entitlement mapping is only `requires_experience`; checkout stores add-on slugs in subscription metadata and `subscriptions.addons`, and nothing grants a feature from an add-on. |
| Recommendation | `src/lib/recommend.ts`, with tests `tests/recommend.test.ts` and `tests/progressive-benefits.test.ts` (no-loss level-ups, lowest price). |
| Trial | `src/lib/trial.ts` (15 days, every package except Elite), `trial_available` / `trial_reserve` RPCs, and the `membership_trials` upsert in the webhook. No trial when there are one-time charges (`checkout/route.ts:85-87`). Tests: `tests/trial.test.ts`, v41-10. Eligibility is generic (one per member), not "where approved". |
| Cancellation | `/api/membership/cancel` sets `cancel_at_period_end` (`route.ts:27`), so access lasts through the paid term. |
| Plan change | `/api/membership/change` uses `proration_behavior: "create_prorations"` (`route.ts:71`). This can create prorated credits on a downgrade, which conflicts with "no prorated ordinary refunds". |
| Refunds | Owner-initiated `refundPayment` (`src/app/actions/admin.ts:~320-350`) calls `stripe.refunds.create`; the webhook handles `charge.refunded` (`HEAD webhook :253-266`) and emails. v8-10 shows webhook changes are logged as system. No refund-eligibility rule is enforced in code. |
| Webhook idempotency | Upserts on `stripe_subscription_id` / `stripe_payment_intent_id`, and email idempotency key `event.id`. There is no processed-event table. `tests/webhook-signatures.test.ts` covers Exa/Parallel only, **not Stripe**. |

| §1–2, §4 requirement | Status | Evidence |
|---|---|---|
| Approved monthly prices | **Partial** | Singles $39.99, Executive $99.99 and Elite $249.99 match. Professional ($29.99 vs $49.99) and Dual ($59.99 vs $69.99) differ (`tests/pricing.test.ts:38,45` assert the old prices). Fixed in uncommitted `20270209000001`. |
| Annual = 2 months free | **Built & tested** | `annual_months_charged=10`; `pricing.test.ts:74`. |
| Annual allowances accrue monthly | **Missing** | — |
| No joint Couples billing, partner does not inherit | **Contradicted on main** | Joint package active; inheritance in the invite RPC and webhook. Uncommitted work retires the package and the webhook grant. `accept_partner_invitation` still grants (not changed in the working tree). |
| Couples Experience $19.99 individual add-on | **Missing on main** | Upgrade price unset. Uncommitted migration sets 1999. |
| Build Your Own catalog (7 experiences) | **Missing on main** | No add-on rows. Uncommitted migration adds them inactive. |
| No double billing for included experiences | **Partial** | Elite `all_access` suppresses add-ons (`pricing.ts:175`). No nested-feature check for other tiers. |
| Recommend lowest genuine equivalent, no loss | **Built & tested** | recommend and progressive-benefits tests. |
| 15-day eligibility-based trials | **Built & tested** | trial.test.ts, v41. |
| Final/nonrefundable, no prorated refunds | **Partial** | Cancel at period end exists. Plan change prorates. Refunds are manual owner action with no rule. |
| Easy cancellation | **Built untested** | `/api/membership/cancel`. |
| Stripe Sandbox matrix (duplicate webhooks, failure, upgrade/downgrade, refund, email) | **Missing tests** | No Stripe webhook test file. |

---

## Notes for the founder report

- Credential licensing is mostly the **v1 counselor application** (Nov 24–27 migrations) plus a separate **CONNECT 360
  `business.advisor_credentials`** table. The two are not linked, there is no rules registry, and no credential expiry
  logic runs anywhere.
- The `credentials` storage bucket targets the live Supabase project's storage, whatever environment is configured. No
  app path writes to it today, but its insert policy is open to every authenticated user for their own folder.
- Nothing here was deployed or executed during this audit.
