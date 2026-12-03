# Directive 53: review report (December 3, 2026)

Branch `claude/github-repo-review-ffbtq0` holds all the work for founder review. It is not merged to `main`, not
deployed, and none of its migrations have been applied to the production database. All four commercial launch
switches are still off, pricing is unpublished, held add-ons are unavailable, and no paid infrastructure was added.

## Status, kept distinct as the directive asks

| Area | Implemented | Automated tests | Deployed | Independent functional verification |
|---|---|---|---|---|
| §1 Billing F1–F4 | Yes | Yes (v68, 7 unit tests); Stripe Sandbox mechanism checks | No | No (needs deploy + Sandbox QA run) |
| §2 Annual photograph refresh | Yes | Yes (v69, unit tests) | No | No |
| §3 Background customization | Yes; on-device replacement switched off | Yes (v69) | No | No (on-device accuracy untested on real devices) |
| §4 Personal information protection | Yes | Yes (v70, 10 unit tests, 62-sample cross-check) | No | No |
| §5 Professional Credential Intelligence | Yes (extends the existing counseling system) | Yes (v71, 33 checks; 11 unit tests) | No | No |
| §6 Journey | ChatGPT Work's area; requirements in the handoff doc §§5–7 | Joint tests listed | No | No |
| Fix found during review: Connect event links | Yes | Yes (v72) | No | No |

Whole-branch results after merging everything: **800 of 800 database security checks pass; 305 unit tests pass,
0 fail, 4 skipped (the same 4 that were skipped before); type-check clean; production build succeeds.**

## §1 Billing corrections

- **F1, downgrades:** scheduled for the next renewal through a Stripe subscription schedule. The member keeps every
  benefit until then, and no prorated credit is issued. Verified in Sandbox: no credit lines, $0 balance.
- **F2, upgrades:** the member is shown the prorated amount due today and confirms it. The charge is collected
  immediately, and the new membership activates only once payment succeeds. Verified in Sandbox: $30.00 charged; with
  a failing card, nothing changes.
- **F3, duplicate checkouts:** server claim with an advisory lock, plus a database unique index that allows one checkout
  in progress per member. A superseded Stripe session is expired. If a duplicate subscription still occurs, it is
  cancelled automatically and its charge refunded. Each correction is recorded in `billing_corrections` and the owner is
  alerted.
- **F4, welcome email:** sent once, on the first successful activation, including after a failed first payment
  recovers. Every send is recorded in `email_deliveries` (no message bodies stored). Existing memberships are marked as
  already welcomed, so nobody receives a late welcome.
- **Also:** checkout now requires a current photograph on the server (§2).

## §2 Annual photograph refresh

- A current photo is required at enrollment, both on the enrollment page and at checkout.
- Photos expire after 12 months; the 12 is an owner-editable setting.
- Other members see an expired photo as the branded question mark. The database enforces this in the directory, the
  gallery and signed file links.
- Memberships, matchmaking and paid privileges are never affected. The dormant matchmaking blocker was removed.
- Voluntary updates are allowed at any time, with no link to paid identity verification.
- Existing photos are dated from upload, but no earlier than 11 months before the migration, so no one is hidden on
  day one.
- Reminders are built but switched off until timing is approved.

## §3 Background customization

- Counts are owner-editable: Free 5, Singles 8, Professional 10, Dual 12, Executive 15, Elite 20.
- Keep or blur the original background is always available, and there are no facial, body or beauty changes.
- Changing a background never resets the photo's expiry; the database enforces this.
- Digital backgrounds are labelled.
- On a downgrade, saved backgrounds are kept but can't be newly selected beyond the new limit.
- **Device-side processing:** researched in `docs/research/d53-on-device-photo-backgrounds.md`. The recommendation is
  MediaPipe selfie segmentation in the member's browser: $0, no new external host, about 10 MB to download. It stays
  off (`photo_background_on_device`) until approved and tested on real devices. Until then, members can save a choice,
  but others see the original.

## §4 Personal information protection

- **Detection:** one detector, in the database and the app, kept identical by a test. It covers residential addresses,
  phone numbers, private emails (including spelled-out ones), precise locations and social media handles.
- **Where it applies:** profiles, messages, comments, communities, circles, events, business areas, webinars,
  Business Deal Room titles and notes, and photo captions.
- **Refused, not edited:** a refused entry is not saved, and the member sees a clear message naming what was found.
- **Public business contact:** opt-in, approved by staff, visible only to Professional Society members, and never
  across a block.
- **Reporting:** members can report "private information". Moderators can view the reported item and remove it, and a
  refusal log stores only the place and the category, never the text.
- **Not covered:** text inside images is not scanned, because that would need paid infrastructure. Location data is
  stripped from uploads, and reporting and removal cover images.
- **Journey:** the requirements for ChatGPT Work are in the handoff doc, §7.

## §5 Professional Credential Intelligence

- Extends the existing counseling and provider system.
- **Requirements by profession, service and jurisdiction:** a versioned rules registry covering all 50 states plus DC
  and 21 service codes. Every seeded rule is marked as needing legal review. An unknown or uncertain case goes to admin
  and legal review.
- **Licenses and insurance:** a provider can hold multiple licenses and insurance policies, each verified
  independently. An owner or admin verifies, never the provider, and must record the verification method and a
  reference.
- **Before an application is submitted:** the provider must accept the exact versions of the required agreements.
- **Before activation:** admin approval.
- **Ongoing monitoring:**
  - daily expiry monitoring, with 60/30/7-day reminders and owner alerts;
  - bookings are blocked for a lapsed or missing credential in the client's jurisdiction.
- **Storage:** private, with documents viewed through 60-second audited links. Real uploads stay closed
  (`credential_uploads_open` = false).
- **Labels:** verification labels that are separate from the orange Identity Verified checkmark.
- **Owner Portal:** a compliance page at `/admin/compliance`.
- **Restrictions kept:** clinical services, real uploads and professional enrollment stay restricted, and no provider
  pricing is published (v71-33).

## §6 Journey (ChatGPT Work)

The founder's approvals, the billing effects and the privacy requirements are recorded in
`docs/audits/directive-52-journey-handoff-for-work.md` §§5–7, together with the joint tests. No Journey code was
changed here.

## Fix found during review

Saving a Connect event with a link always failed, because the database check used a regular-expression bound above
PostgreSQL's limit. This affects the live site today. The fix is migration
`20270210000005_social_event_link_check_fix.sql`, tested in v72.

## Remaining dependencies

1. **Founder approval to deploy.** This means merging to `main`, applying migrations 20270210000001 to
   20270210000005 to production, and a Netlify deploy. It needs a temporary Supabase token again.
2. **Independent functional verification after deployment:**
   - a Sandbox QA run of upgrade, downgrade, duplicate and recovered-payment welcome;
   - photo expiry display;
   - personal-information refusals;
   - the credential review queue.
3. **Joint Journey tests** with ChatGPT Work.
4. **Before credential uploads can open:** legal review of the credential rules, the service catalog and the insurance
   minimums; publishing the professional agreements; drafting the Credential Accuracy Declaration and Scope of Practice
   documents; malware scanning and a retention policy.

## Founder decisions requested

- **Photo refresh reminder timing:** 30 and 7 days is proposed.
- **Credential reminder timing:** 60, 30 and 7 days is proposed.
- **Background counts and downgrade handling:** confirm the counts, and that saved backgrounds are kept on a
  downgrade.
- **Device-side background processing:** approve or decline MediaPipe, which costs $0.
- **Personal information:**
  - refuse (current) or redact;
  - whether event venues may contain a street address;
  - whether Business Deal Rooms and accepted business conversations keep allowing contact details (the earlier rule);
  - who qualifies for public business contact.
- **Official names for `src/lib/brand.ts`:**
  - working names now: "Annual Photograph Refresh", "Photograph Customization", "Professional Credential
    Intelligence", "License Verified", "Credential Verified" and "Experience Reviewed";
  - still unnamed: "Public business contact".
- **Still open from before:** the professional reverification interval, the provider fee, and the Couples Journey
  allowance.

## Known limits

- **Profiles:** moderators can't clear Professional Society profile text yet (posts can be removed).
- **Credentials:**
  - there's no Owner Portal toggle for `credential_uploads_open`;
  - an applicant can't yet edit a saved draft from the website;
  - only counseling bookings are gated by credentials.
- **Photos:** an old profile photo can reappear in the member's own shared gallery after they set a new one; that
  gallery is their choice to share. The "Digital background" label shows on the profile, people cards and feed
  authors, not on every small avatar.
- **Not checked in a browser or on a phone yet.**
