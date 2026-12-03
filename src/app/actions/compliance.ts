"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireStaff } from "@/lib/auth";
import { audit, rolesFor } from "@/lib/admin";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/app/actions/admin";

/**
 * Professional Credential Intelligence — Owner Portal compliance actions (directive 53 §5).
 * Each action re-checks the staff role here, then writes with the caller's own session, so the database guards apply
 * as an independent second check: only an owner/admin who is not the provider verifies, always with method and
 * reference; only the owner edits the rules registry and closes a legal review. Every change is audited.
 */
const fail = (message: string): ActionResult => ({ ok: false, message });
const done = (message: string): ActionResult => ({ ok: true, message });
const PATH = "/admin/compliance";
const dbMessage = (e: { message?: string } | null, fallback: string) => {
  const m = e?.message ?? "";
  return /verif|reason|review|owner|frozen|draft|expired|jurisdiction|permanent|provider/i.test(m) && m.length < 240 ? m : fallback;
};

/** Verify, reject or revoke a license, credential or insurance record. */
export async function reviewCredentialRecord(_p: ActionResult, form: FormData): Promise<ActionResult> {
  await requireStaff(rolesFor(PATH));
  const v = z.object({
    table: z.enum(["provider_credentials", "provider_insurance"]),
    id: z.uuid(),
    decision: z.enum(["verified", "rejected", "revoked"]),
    method: z.union([z.literal(""), z.enum(["issuing_authority_lookup", "primary_source_document", "third_party_service", "other"])]),
    reference: z.string().trim().max(1000),
    reason: z.string().trim().max(1000),
  }).safeParse({ table: form.get("table"), id: form.get("id"), decision: form.get("decision"), method: String(form.get("method") ?? ""),
    reference: String(form.get("reference") ?? ""), reason: String(form.get("reason") ?? "") });
  if (!v.success) return fail("Choose a decision.");
  const d = v.data;
  if (d.decision === "verified" && (!d.method || !d.reference)) return fail("Record the verification method and the issuing-authority lookup reference.");
  if (d.decision !== "verified" && !d.reason) return fail("Give a reason.");
  const db = (await createClient())!;
  const patch = d.decision === "verified"
    ? { status: "verified", verification_method: d.method, verification_reference: d.reference }
    : { status: d.decision, rejection_reason: d.reason };
  const { error, count } = await db.schema("counseling").from(d.table).update(patch, { count: "exact" }).eq("id", d.id);
  if (error || !count) return fail(dbMessage(error, "The decision was not saved."));
  await audit(`credential.${d.decision}`, `counseling.${d.table}`, d.id, { method: d.method || null });
  revalidatePath(PATH);
  return done(d.decision === "verified" ? "Verified and recorded with your name, the method and the reference." : "Saved.");
}

/** A short-lived signed link to one stored credential document (never a public URL). Access is audited. */
type DocResult = { ok: boolean; message: string; url?: string } | null;
export async function openCredentialDocument(_p: DocResult, form: FormData): Promise<DocResult> {
  await requireStaff(rolesFor(PATH));
  const path = String(form.get("path") ?? "");
  if (!/^[0-9a-f-]{36}\/[\w./-]{1,250}$/i.test(path) || path.includes("..")) return fail("That document isn't available.");
  const db = (await createClient())!;
  const { data, error } = await db.storage.from("credentials").createSignedUrl(path, 60);
  if (error || !data?.signedUrl) return fail("That document isn't available.");
  await audit("credential.document_viewed", "storage.credentials", path);
  return { ok: true, message: "This link works for 60 seconds.", url: data.signedUrl };
}

/** Administrative + legal review of an uncertain combination. Admins pass it to legal review or deny; the owner closes it. */
export async function decideCredentialReview(_p: ActionResult, form: FormData): Promise<ActionResult> {
  await requireStaff(rolesFor(PATH));
  const v = z.object({
    id: z.uuid(),
    decision: z.enum(["pending_legal_review", "approved", "denied"]),
    notes: z.string().trim().max(2000),
    legalReviewer: z.string().trim().max(200),
    outcome: z.union([z.literal(""), z.enum(["licensed", "conditional", "experience_based"])]),
    kinds: z.array(z.enum(["license", "registration", "certification", "degree", "other"])).max(5),
    insurance: z.boolean(),
  }).safeParse({ id: form.get("id"), decision: form.get("decision"), notes: String(form.get("notes") ?? ""), legalReviewer: String(form.get("legalReviewer") ?? ""),
    outcome: String(form.get("outcome") ?? ""), kinds: form.getAll("kinds").map(String), insurance: form.get("insurance") === "on" });
  if (!v.success) return fail("Choose a decision.");
  const d = v.data;
  const patch: Record<string, unknown> = { status: d.decision };
  if (d.decision === "pending_legal_review") patch.admin_notes = d.notes || null;
  else if (d.decision === "approved") Object.assign(patch, { outcome: d.outcome || null, credential_kinds: d.kinds, requires_insurance: d.insurance,
    legal_reviewer_name: d.legalReviewer || null, legal_reviewed_at: d.legalReviewer ? new Date().toISOString() : null, legal_notes: d.notes || null });
  else patch.legal_notes = d.notes || null;
  const db = (await createClient())!;
  const { error, count } = await db.schema("counseling").from("credential_reviews").update(patch, { count: "exact" }).eq("id", d.id);
  if (error || !count) return fail(dbMessage(error, "The review was not saved."));
  await audit(`credential_review.${d.decision}`, "counseling.credential_reviews", d.id);
  revalidatePath(PATH);
  return done("Review saved.");
}

/** Rules registry (owner): open a draft copy of the active version, edit its rules, then activate it. */
export async function newRulesDraft(_p: ActionResult, form: FormData): Promise<ActionResult> {
  await requireStaff(["owner"]);
  const db = (await createClient())!;
  const { error } = await db.rpc("credential_rules_new_draft", { p_notes: String(form.get("notes") ?? "").slice(0, 2000) || null });
  if (error) return fail(dbMessage(error, "The draft could not be created."));
  await audit("credential_rules.draft", "counseling.credential_rule_versions");
  revalidatePath(PATH);
  return done("Draft version created from the active rules.");
}

export async function saveDraftRule(_p: ActionResult, form: FormData): Promise<ActionResult> {
  await requireStaff(["owner"]);
  const v = z.object({
    versionId: z.uuid(),
    profession: z.enum(["*", "licensed_clinical", "coach", "mentor", "other_nonclinical"]),
    serviceCode: z.string().regex(/^[a-z][a-z0-9_]{1,59}$/),
    jurisdiction: z.string().regex(/^(\*|[A-Z]{2}(-[A-Z0-9]{1,3})?)$/),
    requirement: z.enum(["licensed", "conditional", "experience_based", "review"]),
    kinds: z.array(z.enum(["license", "registration", "certification", "degree", "other"])).max(5),
    insurance: z.boolean(),
    legalReviewer: z.string().trim().max(200),
    note: z.string().trim().max(2000),
  }).safeParse({ versionId: form.get("versionId"), profession: form.get("profession"), serviceCode: form.get("serviceCode"),
    jurisdiction: String(form.get("jurisdiction") ?? "").trim().toUpperCase().replace(/^\*$/, "*"), requirement: form.get("requirement"),
    kinds: form.getAll("kinds").map(String), insurance: form.get("insurance") === "on", legalReviewer: String(form.get("legalReviewer") ?? ""), note: String(form.get("note") ?? "") });
  if (!v.success) return fail("Complete the rule: profession, service, jurisdiction (e.g. US-NY, US or *) and requirement.");
  const d = v.data;
  if ((d.requirement === "licensed" || d.requirement === "conditional") && !d.kinds.length) return fail("Choose the credentials this rule requires.");
  const db = (await createClient())!;
  const { error } = await db.schema("counseling").from("credential_rules").upsert({
    version_id: d.versionId, profession: d.profession, service_code: d.serviceCode, jurisdiction: d.jurisdiction, requirement: d.requirement,
    credential_kinds: d.kinds, requires_insurance: d.insurance, source_note: d.note || null,
    legal_review_status: d.legalReviewer ? "legally_reviewed" : "needs_legal_review",
    legal_reviewed_by_name: d.legalReviewer || null, legal_reviewed_at: d.legalReviewer ? new Date().toISOString() : null,
  }, { onConflict: "version_id,profession,service_code,jurisdiction" });
  if (error) return fail(dbMessage(error, "The rule was not saved."));
  await audit("credential_rules.edit", "counseling.credential_rules", `${d.serviceCode}:${d.jurisdiction}:${d.profession}`);
  revalidatePath(PATH);
  return done("Rule saved in the draft version.");
}

export async function deleteDraftRule(_p: ActionResult, form: FormData): Promise<ActionResult> {
  await requireStaff(["owner"]);
  const id = z.uuid().safeParse(form.get("id"));
  if (!id.success) return fail("That rule wasn't found.");
  const db = (await createClient())!;
  const { error } = await db.schema("counseling").from("credential_rules").delete().eq("id", id.data);
  if (error) return fail(dbMessage(error, "The rule was not removed."));
  await audit("credential_rules.remove", "counseling.credential_rules", id.data);
  revalidatePath(PATH);
  return done("Rule removed from the draft.");
}

export async function activateRulesDraft(_p: ActionResult, form: FormData): Promise<ActionResult> {
  await requireStaff(["owner"]);
  const id = z.uuid().safeParse(form.get("versionId"));
  if (!id.success) return fail("Choose the draft version.");
  if (form.get("confirm") !== "ACTIVATE") return fail("Type ACTIVATE to confirm. The active rules decide applications and bookings.");
  const db = (await createClient())!;
  const { error } = await db.rpc("credential_rules_activate", { p_version: id.data });
  if (error) return fail(dbMessage(error, "The draft was not activated."));
  await audit("credential_rules.activate", "counseling.credential_rule_versions", id.data);
  revalidatePath(PATH);
  return done("Draft activated. The previous version is retired and kept for the record.");
}

export async function discardRulesDraft(_p: ActionResult, form: FormData): Promise<ActionResult> {
  await requireStaff(["owner"]);
  const id = z.uuid().safeParse(form.get("versionId"));
  if (!id.success) return fail("Choose the draft version.");
  const db = (await createClient())!;
  const { error } = await db.rpc("credential_rules_discard_draft", { p_version: id.data });
  if (error) return fail(dbMessage(error, "The draft was not discarded."));
  await audit("credential_rules.discard", "counseling.credential_rule_versions", id.data);
  revalidatePath(PATH);
  return done("Draft discarded.");
}

/** Mark an owner alert (lapsed license or insurance) as handled. */
export async function resolveComplianceAlert(_p: ActionResult, form: FormData): Promise<ActionResult> {
  const viewer = await requireStaff(rolesFor(PATH));
  const id = z.uuid().safeParse(form.get("id"));
  if (!id.success) return fail("That alert wasn't found.");
  const db = (await createClient())!;
  const { error, count } = await db.schema("counseling").from("compliance_alerts")
    .update({ resolved_by: viewer.id, resolved_at: new Date().toISOString() }, { count: "exact" }).eq("id", id.data);
  if (error || !count) return fail("The alert was not updated.");
  await audit("compliance_alert.resolve", "counseling.compliance_alerts", id.data);
  revalidatePath(PATH);
  return done("Marked as handled.");
}
