import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  BACKGROUND_MODES, DEFAULT_BACKGROUND_LIMITS, PROPOSED_REMINDER_DAYS, backgroundLimit, boxBlur, compositeBackground, gradientBackground,
  photoExpiresAt, photoStatus, reminderDue, selectableBackgrounds, visibleToOthers,
} from "../src/lib/photo-refresh.ts";
import { matchmakingBlockers } from "../src/lib/onboarding.ts";
import { BRAND_TERMS } from "../src/lib/brand.ts";

const confirmed = new Date("2026-01-15T12:00:00Z");

test("a photograph is current for 12 months after the member confirms it (directive 53 §2)", () => {
  assert.equal(photoExpiresAt(confirmed).toISOString(), "2027-01-15T12:00:00.000Z");
  assert.equal(photoExpiresAt(new Date("2026-01-31T00:00:00Z"), 1).toISOString(), "2026-02-28T00:00:00.000Z");
  assert.equal(visibleToOthers(confirmed, new Date("2027-01-15T11:59:00Z")), true);
  assert.equal(visibleToOthers(confirmed, new Date("2027-01-15T12:00:00Z")), false);
  assert.equal(visibleToOthers(null), false);
});

test("the member sees a gentle prompt, never a restriction", () => {
  assert.equal(photoStatus(null).state, "missing");
  assert.equal(photoStatus(confirmed, new Date("2026-06-01T00:00:00Z")).state, "current");
  assert.equal(photoStatus(confirmed, new Date("2026-12-20T00:00:00Z")).state, "refresh_soon");
  assert.equal(photoStatus(confirmed, new Date("2027-02-01T00:00:00Z")).state, "expired");
});

test("an expired photograph never blocks matchmaking", () => {
  const ready = { track: "single" as const, dateOfBirth: "1980-01-01", emailConfirmed: true, identityVerified: true, idAgeConfirmed: true,
    agreementsAccepted: true, openSafetyRestriction: false, welcomeStageComplete: true };
  assert.deepEqual(matchmakingBlockers({ ...ready, photoCurrent: false }), []);
});

test("reminders: proposed 30 and 7 days, each once per photograph", () => {
  assert.deepEqual([...PROPOSED_REMINDER_DAYS], [30, 7]);
  const days = PROPOSED_REMINDER_DAYS;
  assert.equal(reminderDue(confirmed, new Date("2026-11-01T00:00:00Z"), days, []), null);
  assert.equal(reminderDue(confirmed, new Date("2026-12-20T00:00:00Z"), days, []), 30);
  assert.equal(reminderDue(confirmed, new Date("2026-12-21T00:00:00Z"), days, [30]), null);
  assert.equal(reminderDue(confirmed, new Date("2027-01-10T00:00:00Z"), days, [30]), 7);
  assert.equal(reminderDue(confirmed, new Date("2027-01-10T00:00:00Z"), days, []), 7); // a missed 30-day reminder is not sent late
  assert.equal(reminderDue(confirmed, new Date("2027-01-11T00:00:00Z"), days, [30, 7]), null);
  assert.equal(reminderDue(confirmed, new Date("2027-02-01T00:00:00Z"), days, []), null);
});

test("digital backgrounds per membership; original and blur are not counted", () => {
  assert.deepEqual(DEFAULT_BACKGROUND_LIMITS, { free: 5, "personal-society": 8, "professional-society": 10, "dual-society": 12, "executive-private": 15, "elite-concierge": 20 });
  assert.equal(backgroundLimit([], false), 5);
  assert.equal(backgroundLimit(["personal-society"], false), 8);
  assert.equal(backgroundLimit(["professional-society"], false), 10);
  assert.equal(backgroundLimit(["dual-society"], false), 12);
  assert.equal(backgroundLimit(["executive-private"], false), 15);
  assert.equal(backgroundLimit([], true), 20);
  assert.equal(backgroundLimit(["personal-society", "executive-private"], false), 15); // the highest, never a reduction
  assert.deepEqual([...BACKGROUND_MODES], ["original", "blur", "digital"]); // no filter or appearance option exists
});

test("a downgrade keeps every saved background; later ones become not selectable", () => {
  const saved = Array.from({ length: 8 }, (_, i) => ({ id: `b${i}`, created_at: `2026-0${i + 1}-01` }));
  const after = selectableBackgrounds(saved, 5);
  assert.equal(after.length, 8);
  assert.deepEqual(after.filter((x) => x.selectable).map((x) => x.item.id), ["b0", "b1", "b2", "b3", "b4"]);
  assert.equal(selectableBackgrounds(saved, 8).every((x) => x.selectable), true);
});

test("compositing changes background pixels only: the person is copied exactly", () => {
  const w = 4, h = 4;
  const photo = new Uint8ClampedArray(w * h * 4).map((_, i) => (i * 37) % 256);
  const mask = Float32Array.from({ length: w * h }, (_, i) => (i % 4 === 0 ? 0 : i % 4 === 1 ? 0.5 : 1));
  const back = gradientBackground(w, h, "#000000", "#FFFFFF");
  const out = compositeBackground(photo, mask, back);
  for (let i = 0; i < mask.length; i++) {
    const o = i * 4;
    if (mask[i] === 1) assert.deepEqual([...out.slice(o, o + 4)], [...photo.slice(o, o + 4)]);
    if (mask[i] === 0) assert.deepEqual([...out.slice(o, o + 3)], [...back.slice(o, o + 3)]);
  }
  const blurred = compositeBackground(photo, mask, boxBlur(photo, w, h, 1));
  for (let i = 0; i < mask.length; i++) if (mask[i] === 1) assert.deepEqual([...blurred.slice(i * 4, i * 4 + 4)], [...photo.slice(i * 4, i * 4 + 4)]);
  assert.throws(() => compositeBackground(photo, mask.slice(1), back));
});

test("photo refresh stays separate from paid identity verification", () => {
  for (const f of ["src/app/actions/photo.ts", "src/lib/photo-refresh.ts", "src/lib/photo-refresh-cron.ts", "src/components/social/PhotoBackgroundPicker.tsx"]) {
    const src = readFileSync(f, "utf8");
    assert.ok(!/identity\.verification|verificationSessions|stripe/i.test(src), f);
  }
  const sql = readFileSync("supabase/migrations/20270210000002_d53_photo_refresh_backgrounds.sql", "utf8");
  assert.ok(!/identity_verified_at\s*=|update public\.subscriptions|experience_access/i.test(sql));
});

test("the new features are in the Brand Terminology Registry", () => {
  const names = BRAND_TERMS.map((t) => t.name) as string[];
  assert.ok(names.includes("Annual Photograph Refresh"));
  assert.ok(names.includes("Photograph Customization"));
});
