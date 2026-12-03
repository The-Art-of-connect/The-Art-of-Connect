import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CATEGORIES, RULES, findPrivate, findPrivateIn, privacyMessage, shieldCategories } from "../src/lib/privacy-shield.ts";
import { screen } from "../src/lib/circle.ts";

const POSITIVE: [string, string][] = [
  // Telephone numbers, including international formats.
  ["Call me at (404) 555-1212", "phone"], ["404.555.1212", "phone"], ["+44 20 7946 0958", "phone"], ["+234 803 123 4567", "phone"],
  ["+33 1 23 45 67 89", "phone"], ["0044 20 7946 0958", "phone"], ["07911 123456", "phone"], ["text me at 555 1234", "phone"],
  // Private email addresses, including spelled-out ones.
  ["write to jane.doe@gmail.com", "email"], ["jane at gmail dot com", "email"], ["jane [at] outlook [dot] com", "email"],
  // Residential addresses.
  ["I live at 42 Peachtree Street", "address"], ["123 Main St, Springfield, IL 62704", "address"], ["My home address is 9 Elm", "address"],
  ["Send it to P.O. Box 1234", "address"], ["London SW1A 1AA", "address"], ["we live on 17 Birch", "address"], ["45 Old Mill Road", "address"],
  // Precise locations.
  ["40.7128, -74.0060", "location"], ["https://maps.app.goo.gl/abc", "location"], ["https://www.google.com/maps/@40.7,-74.0,15z", "location"],
  ["8FVC9G8F+6X", "location"], ["///filled.count.soap", "location"], ["I live next to the church", "location"],
  ["I live across the street from the park", "location"], ["40° 26' N", "location"], ["my exact location is here", "location"],
  // Social media handles and contact links.
  ["instagram.com/janedoe", "social"], ["https://www.tiktok.com/@jane", "social"], ["facebook.com/jane.doe", "social"], ["wa.me/14045551212", "social"],
  ["t.me/janedoe", "social"], ["https://x.com/jane", "social"], ["linkedin.com/in/jane", "social"], ["DM me on insta", "social"], ["add me on snap", "social"],
  ["find me on x", "social"], ["hit me up on whatsapp", "social"], ["my ig is jane.doe", "social"], ["Snap: @janedoe", "social"],
  ["@janedoe on tiktok", "social"], ["@jane_doe (IG)", "social"], ["telegram @janedoe", "social"],
  // Unchanged categories.
  ["SSN 123-45-6789", "ssn"], ["4242 4242 4242 4242", "card"], ["account number 123456789", "bank"], ["my password is hunter2", "credentials"],
];

const NEGATIVE = [
  "Tickets are $1,250.00 and doors open at 7:30 pm", "We met on 12/05/2024 and again in 2025", "From 2019-2024 I grew", "Visit theartofconnect.com",
  "Thanks @maria for the insight!", "@james great point", "It is 5 miles down the road", "a 20 minute drive", "I have 3 kids and 2 dogs",
  "I love Instagram for photos", "my instagram is full of travel photos", "my linkedin is up to date", "Our revenue grew 25% to 1.5 million",
  "Room 101 at the conference", "I live near Atlanta", "I live in Chicago", "I live at peace with myself", "Order #123456 shipped", "Score was 3-2",
  "Call me when you can", "The 4 wheel drive", "x: a variable", "ISO 9001 certified", "Population 8,336,817", "pin your favorites", "Version 2.0.1",
  "+1 for this idea", "Top 10 best places", "Meet at the cafe on 5th Avenue", "Our 2025 goals: grow 3x", "Born in 1985, married in 2010",
];

test("each new category is detected, including international formats and obfuscation", () => {
  for (const [text, category] of POSITIVE) assert.ok(findPrivate(text).includes(category as never), `${text} → ${category} (got ${findPrivate(text)})`);
});

test("ordinary text is not flagged: prices, dates, years, distances, websites and plain @mentions", () => {
  for (const text of NEGATIVE) assert.deepEqual(findPrivate(text), [], text);
});

test("a designated field may hold only its own kind of contact", () => {
  assert.deepEqual(findPrivate("+1 404 555 0100", ["phone"]), []);
  assert.deepEqual(findPrivate("200 Peachtree Street, SSN 123-45-6789", ["address"]), ["ssn"]);
  assert.deepEqual(findPrivate("200 Peachtree Street, DM me on insta", ["address"]), ["social"]);
  assert.deepEqual(findPrivateIn(["Call 404-555-1212", "my ig is jane.doe", null]), ["phone", "social"]);
});

test("refusal messages say what was found and why, and never repeat the text", () => {
  const msg = privacyMessage(["phone", "address"]);
  assert.match(msg, /a telephone number and a home or street address/);
  assert.match(msg, /For your privacy and safety/);
  assert.match(privacyMessage([]), /personal contact or account details/);
  assert.deepEqual(shieldCategories("ERROR: SAFETY_SHIELD:address,phone"), ["address", "phone"]);
  assert.equal(shieldCategories("duplicate key"), null);
});

test("the database detector carries exactly the same patterns (one rule set, two places)", () => {
  const sql = readFileSync(new URL("../supabase/migrations/20270210000003_d53_personal_information_protection.sql", import.meta.url), "utf8");
  const fn = sql.slice(sql.indexOf("create or replace function public.shield_findings(t text)"), sql.indexOf("create or replace function public.shield_findings_allowing"));
  for (const r of RULES) {
    const literal = `t ${r.caseInsensitive ? "~*" : "~"} '${r.pattern.replaceAll("'", "''")}'`;
    assert.ok(fn.includes(literal), `missing in SQL: ${literal}`);
  }
  assert.equal((fn.match(/ t ~\*? '/g) ?? []).length, RULES.length, "the SQL has no pattern the TypeScript lacks");
  for (const c of CATEGORIES) assert.ok(fn.includes(`then '${c}' end`), c);
});

test("Circle screening uses the shared detector", () => {
  for (const s of ["DM me on insta", "I live next to the church", "+44 20 7946 0958"]) {
    const r = screen(s);
    assert.ok(!r.ok && r.kind === "personal", s);
  }
});
