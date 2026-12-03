# Directive 52: Journey handoff from Peace to ChatGPT Work

**Date:** December 2, 2026. **From:** Peace (Claude). **To:** ChatGPT Work, which owns Journey's technical functionality.

Peace has not changed any Journey file. The two items below belong to Work, so the two of us don't make conflicting changes.

## 1. Partner allowance inheritance: RESOLVED by Work (commit 5d79260)

No live records needed reconciliation. The original request is kept below for the record.

`src/lib/journey-server.ts`, `membershipFor` (around lines 108–131), has two problems:

- **Partner fallback:** when a member has no subscription of their own, it falls back to a partner's subscription that has `couples_upgrade = true`. The partner then draws Journey from the subscriber's allowance (`journey_usage.holder_id` = the subscriber).
- **Retired package:** it treats `tier_slug = 'couples-membership'` as couples. That joint package is now retired from enrollment.

Directive 52 §2 says "No joint Couples subscription, joint billing … or inherited Executive/Elite status." Each partner's Journey minute balance must stay independent.

**Requested change:**

- Remove the partner fallback. `holder_id` should always be the member themselves, except for an owner test.
- Keep any minutes a member already bought or accumulated. Never move a balance between partners.

**Database side (done by Peace):** `public.member_addons(p)` returns only a member's own entitlements. Accepting a partner invitation no longer grants any access. Security checks v67-5 to v67-11 cover all seven partner scenarios, including balances that stay the same through a downgrade, a separation and a cancellation.

## 2. Couples Experience Journey allowance (founder decision needed)

A member can now hold the Couples Experience on the Free foundation (`tier_slug = 'free'`, `couples_upgrade = true`). `journey_tier_limits` has no row for that combination, so today that member gets no Journey allowance. That is the safe default.

The `couples-membership` row ($10 member / $5 person) belongs to the retired joint package. Directive 52 §2 says "Reconcile custom packages' Journey allowances before sale; do not stack allowances by assumption."

Please don't add or stack an allowance until the founder approves one.

## 3. Share Your Journey (Work's area; rules await founder approval)

Directive 52 lets members intentionally transfer unused minutes to another registered member. It recommends:

- recipient opt-in;
- an atomic ledger debit and credit;
- idempotency and balance validation;
- abuse controls and audit records;
- keeping the original funding provenance.

It isn't built, and today no one can move minutes. Security check v67-18 shows a member cannot create credits or reassign a partner's credits. When Work builds it, intentional transfer should be the **only** path by which a balance changes holder. Please update v67-18 together with us at that point.

## 4. Tests to run together after Work's change

| Scenario | Expected Journey result |
|---|---|
| Elite linked to Free | Free partner: no personalized Journey (credits only); Elite keeps $25 |
| Executive linked to Professional | $15 and $10 respectively, each counted against themselves |
| One partner holds Couples | Partner: their own allowance only |
| Both hold Couples | Two independent allowances, no sharing |
| Downgrade, separation, cancellation | Purchased minutes stay with the purchaser |

## 5. Personal information protection in Journey (Directive 53 §4; Work's area)

**Date:** December 3, 2026. Directive 53 §4 says: "Coordinate Journey-related protections with ChatGPT Work." Peace has not changed any Journey file. The platform side is done; the Journey side is Work's.

**What exists for you to reuse (no new code needed to call it):**

- `src/lib/privacy-shield.ts`: `findPrivate(text, allow?)` returns the categories found (`email`, `phone`, `ssn`, `card`, `bank`, `credentials`, `address`, `location`, `social`); `privacyMessage(categories)` is the member-facing refusal wording. Pure, no imports, safe in any runtime.
- `src/lib/privacy-server.ts`: `privacyRefusal(db, surface, fields)` checks and logs (categories only); `shieldRefusal(db, surface, error)` handles a database refusal.
- Database: `public.shield_findings(text)` is the same rule set (tests/privacy-shield.test.ts proves the two match pattern for pattern). `public.record_privacy_refusal(surface, categories)` writes the refusal log the owner sees in Content moderation. Use surface codes beginning `journey.` (for example `journey.share`, `journey.memory`).

**Requested Journey behaviour:**

1. **Anything Journey makes visible to another person** (Share Your Journey, partner-shared reflections, anything posted from a Journey conversation into Connect, circles or the Professional Society) must pass `findPrivate` first and be refused with `privacyMessage` if it finds anything. The receiving tables are already guarded by the database, so an unchecked path will fail there rather than leak, but the member deserves the friendly message.
2. **Journey's own replies** must never repeat back, store in shared summaries, or volunteer another member's telephone number, address, email, exact location or social media handle, and must never help a member find one ("what is X's Instagram?", "where does X live?").
3. **Private one-to-one conversations with Journey** may contain the member's own details (for example while planning a move). Do not refuse those; instead keep them out of `journey_memories` and long-term summaries unless the member explicitly asks Journey to remember them. Suggested: run `findPrivate` on candidate memories and drop or ask.
4. **Voice transcripts**: apply rule 3 to `journey_voice_sessions.transcript` summaries; never write the private details into growth reports (directive 45 keeps member-reported facts, platform activity and AI observations separate; private contact details belong in none of them).
5. **Refusal log**: when Journey refuses, call `record_privacy_refusal` with the categories only, never the text.
6. **Business contact**: Journey may mention that a business has an approved public business contact, and point members to it in the Professional Society; it must not read out unapproved details.

**Tests to agree together:** a Journey share containing "DM me on insta" is refused with the social-handle message and one `journey.share` row appears in `privacy_refusals` with `{social}` and no text; a memory candidate containing "I live at 42 Oak Street" is not stored as a memory; asking Journey for another member's address is declined.
