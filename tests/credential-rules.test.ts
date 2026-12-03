import { test } from "node:test";
import assert from "node:assert/strict";
import { SERVICE_CATALOG, credentialGapMessage, resolveOne, resolveRequirement, starterRules, type CredentialRule, type Service } from "../src/lib/credential-rules.ts";

// Directive 53 §5: requirements come from profession + service code + jurisdiction. Unknown or ambiguous → review.
const rules = starterRules();

test("clinical counseling requires a license (and insurance) in the jurisdiction", () => {
  const r = resolveOne(rules, { profession: "licensed_clinical", serviceCode: "individual", jurisdiction: "US-NY" });
  assert.equal(r.requirement, "licensed");
  assert.deepEqual(r.credentialKinds, ["license"]);
  assert.equal(r.requiresInsurance, true);
});

test("a job title never grants permission: a coach offering clinical counseling still needs a license", () => {
  assert.equal(resolveOne(rules, { profession: "coach", serviceCode: "couples", jurisdiction: "US-TX" }).requirement, "licensed");
});

test("conditional and experience-based services", () => {
  assert.equal(resolveOne(rules, { profession: "other_nonclinical", serviceCode: "tax_preparation", jurisdiction: "US-CA" }).requirement, "conditional");
  const coaching = resolveOne(rules, { profession: "coach", serviceCode: "life_coaching", jurisdiction: "US-CA" });
  assert.equal(coaching.requirement, "experience_based");
  assert.equal(coaching.requiresInsurance, false);
});

test("services whose requirements vary go to review", () => {
  const r = resolveOne(rules, { profession: "other_nonclinical", serviceCode: "dietitian_services", jurisdiction: "US-FL" });
  assert.equal(r.requirement, "review");
  assert.equal(r.reason, "rule_requires_review");
});

test("unknown service, unknown jurisdiction, missing rules and no matching rule all resolve to review, never allowed", () => {
  assert.equal(resolveOne(rules, { profession: "coach", serviceCode: "astrology_readings", jurisdiction: "US-NY" }).reason, "unknown_service");
  assert.equal(resolveOne(rules, { profession: "coach", serviceCode: "life_coaching", jurisdiction: "ZZ-QQ" }).reason, "unknown_jurisdiction");
  assert.equal(resolveOne(rules, { profession: "coach", serviceCode: "life_coaching", jurisdiction: null }).reason, "unknown_jurisdiction");
  assert.equal(resolveOne(rules, { profession: "coach", serviceCode: "life_coaching", jurisdiction: "new york" }).reason, "unknown_jurisdiction");
  assert.equal(resolveOne(null, { profession: "coach", serviceCode: "life_coaching", jurisdiction: "US-NY" }).reason, "no_active_rules");
  assert.equal(resolveOne([], { profession: "coach", serviceCode: "life_coaching", jurisdiction: "US-NY" }).reason, "no_rule");
  for (const r of [resolveOne([], { profession: "coach", serviceCode: "life_coaching", jurisdiction: "US-NY" })]) assert.equal(r.requirement, "review");
});

test("renaming a service does not bypass its check: rules match the stable code", () => {
  const renamed: Service[] = SERVICE_CATALOG.map((s) => (s.code === "individual" ? { ...s, name: "Friendly wellness chat" } : s));
  const r = resolveOne(rules, { profession: "coach", serviceCode: "individual", jurisdiction: "US-NY" }, { catalog: renamed });
  assert.equal(r.requirement, "licensed");
  // A brand-new name used as if it were a code is unknown, so it goes to review rather than being allowed.
  assert.equal(resolveOne(rules, { profession: "coach", serviceCode: "Friendly wellness chat", jurisdiction: "US-NY" }, { catalog: renamed }).requirement, "review");
});

test("the most specific rule wins: jurisdiction before profession", () => {
  const extra: CredentialRule[] = [
    ...rules,
    { profession: "*", serviceCode: "life_coaching", jurisdiction: "US-CA", requirement: "review", credentialKinds: [], requiresInsurance: false },
    { profession: "coach", serviceCode: "mentoring", jurisdiction: "*", requirement: "conditional", credentialKinds: ["certification"], requiresInsurance: false },
    { profession: "*", serviceCode: "mentoring", jurisdiction: "US", requirement: "experience_based", credentialKinds: [], requiresInsurance: false },
  ];
  assert.equal(resolveOne(extra, { profession: "coach", serviceCode: "life_coaching", jurisdiction: "US-CA" }).requirement, "review");
  assert.equal(resolveOne(extra, { profession: "coach", serviceCode: "life_coaching", jurisdiction: "US-NY" }).requirement, "experience_based");
  // Country-level rule (score 2) beats a profession-specific wildcard rule (score 1).
  assert.equal(resolveOne(extra, { profession: "coach", serviceCode: "mentoring", jurisdiction: "US-NY" }).requirement, "experience_based");
});

test("an ambiguous tie between different requirements goes to review", () => {
  const tie: CredentialRule[] = [
    { profession: "*", serviceCode: "speaking", jurisdiction: "US-NY", requirement: "experience_based", credentialKinds: [], requiresInsurance: false },
    { profession: "*", serviceCode: "speaking", jurisdiction: "US-NY", requirement: "licensed", credentialKinds: ["license"], requiresInsurance: false },
  ];
  assert.equal(resolveOne(tie, { profession: "mentor", serviceCode: "speaking", jurisdiction: "US-NY" }).reason, "ambiguous");
});

test("multiple jurisdictions are each checked; the strictest wins and any review means review", () => {
  const extra: CredentialRule[] = [...rules, { profession: "*", serviceCode: "life_coaching", jurisdiction: "US-CA", requirement: "review", credentialKinds: [], requiresInsurance: false }];
  const both = resolveRequirement(extra, { profession: "coach", serviceCode: "life_coaching", jurisdictions: ["US-NY", "US-CA"] });
  assert.equal(both.overall, "review");
  assert.deepEqual(both.perJurisdiction.map((p) => p.resolution.requirement), ["experience_based", "review"]);
  assert.equal(resolveRequirement(rules, { profession: "coach", serviceCode: "life_coaching", jurisdictions: ["US-NY", "US-TX"] }).overall, "experience_based");
  assert.equal(resolveRequirement(rules, { profession: "coach", serviceCode: "life_coaching", jurisdictions: ["US-NY", "ZZ-QQ"] }).overall, "review");
  assert.equal(resolveRequirement(rules, { profession: "coach", serviceCode: "life_coaching", jurisdictions: [] }).overall, "review");
  const mixed = resolveRequirement(extra, { profession: "licensed_clinical", serviceCode: "individual", jurisdictions: ["US-NY", "US-NJ"] });
  assert.equal(mixed.overall, "licensed");
  assert.equal(mixed.perJurisdiction.length, 2);
});

test("every starter rule needs legal review and every catalog service has exactly one starter rule", () => {
  assert.ok(rules.every((r) => r.legalReviewStatus === "needs_legal_review"));
  assert.equal(new Set(rules.map((r) => r.serviceCode)).size, SERVICE_CATALOG.length);
  assert.ok(rules.every((r) => !(r.requirement === "licensed" || r.requirement === "conditional") || r.credentialKinds.length > 0));
});

test("database reason codes become plain language", () => {
  assert.match(credentialGapMessage("CREDENTIAL_EXPIRED") ?? "", /renewal/);
  assert.match(credentialGapMessage("ERROR: CLIENT_JURISDICTION_REQUIRED") ?? "", /state/);
  assert.equal(credentialGapMessage("SLOT_TAKEN"), null);
});
