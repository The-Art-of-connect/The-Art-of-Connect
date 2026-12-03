"use server";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getViewer, isInsidePreview } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { JURISDICTION_PATTERN } from "@/lib/credential-rules";

/**
 * A provider's own licenses, credentials and insurance (directive 53 §5). Providers enter the facts; verification is
 * recorded only by an independent reviewer (the database refuses anything else). Document uploads go to the private
 * "credentials" bucket in the provider's own folder and are refused by storage policy while credential_uploads_open
 * is off (test accounts excepted). No public URL is ever created.
 */
type R = { ok: boolean; message: string; url?: string } | null;
const ok = (message: string): R => ({ ok: true, message });
const fail = (message: string): R => ({ ok: false, message });
const PATH = "/app/wellness/practice/credentials";
const date = z.union([z.literal(""), z.iso.date()]).transform((v) => v || null);
const optional = (max: number) => z.string().trim().max(max).transform((v) => v || null);

async function me() {
  const viewer = await getViewer();
  if (!viewer || isInsidePreview(viewer) || viewer.viewAs) return null;
  const db = await createClient();
  return db ? { viewer, db, c: db.schema("counseling") } : null;
}

export async function addCredential(_p: R, f: FormData): Promise<R> {
  const m = await me(); if (!m) return fail("Sign in with your own account to save.");
  const v = z.object({
    kind: z.enum(["license", "registration", "certification", "degree", "other"]),
    credentialType: z.string().trim().min(2).max(120),
    issuer: optional(200),
    jurisdiction: z.union([z.literal(""), z.string().regex(JURISDICTION_PATTERN)]).transform((x) => x || null),
    number: optional(80),
    scope: optional(1000),
    issued: date,
    expires: date,
  }).safeParse({ kind: f.get("kind"), credentialType: f.get("credentialType"), issuer: String(f.get("issuer") ?? ""), jurisdiction: String(f.get("jurisdiction") ?? ""),
    number: String(f.get("number") ?? ""), scope: String(f.get("scope") ?? ""), issued: String(f.get("issued") ?? ""), expires: String(f.get("expires") ?? "") });
  if (!v.success) return fail("Add the credential type, and use dates and a state from the lists.");
  const d = v.data;
  if ((d.kind === "license" || d.kind === "registration") && (!d.jurisdiction || !d.expires || !d.number)) {
    return fail("For a license or registration, add the issuing state, the number and the expiration date.");
  }
  const { error } = await m.c.from("provider_credentials").insert({
    user_id: m.viewer.id, kind: d.kind, credential_type: d.credentialType, issuer: d.issuer, jurisdiction: d.jurisdiction,
    credential_number: d.number, scope: d.scope, issued_on: d.issued, expires_on: d.expires,
  });
  if (error) return fail("That couldn't be saved. Please check the dates and try again.");
  revalidatePath(PATH);
  return ok("Added. Our team will verify it with the issuing authority before it counts.");
}

export async function addInsurance(_p: R, f: FormData): Promise<R> {
  const m = await me(); if (!m) return fail("Sign in with your own account to save.");
  const v = z.object({
    carrier: z.string().trim().min(2).max(200),
    policy: z.string().trim().min(1).max(80),
    coverageType: z.enum(["professional_liability", "errors_and_omissions", "general_liability", "other"]),
    perClaim: z.coerce.number().int().min(0).max(1_000_000_000).optional(),
    aggregate: z.coerce.number().int().min(0).max(1_000_000_000).optional(),
    effective: date,
    expires: z.iso.date(),
  }).safeParse({ carrier: f.get("carrier"), policy: f.get("policy"), coverageType: f.get("coverageType"),
    perClaim: f.get("perClaim") || undefined, aggregate: f.get("aggregate") || undefined, effective: String(f.get("effective") ?? ""), expires: f.get("expires") });
  if (!v.success) return fail("Add the carrier, policy number, coverage type and expiration date.");
  const d = v.data;
  const { error } = await m.c.from("provider_insurance").insert({
    user_id: m.viewer.id, carrier: d.carrier, policy_number: d.policy, coverage_type: d.coverageType,
    coverage_per_claim_cents: d.perClaim != null ? d.perClaim * 100 : null, coverage_aggregate_cents: d.aggregate != null ? d.aggregate * 100 : null,
    effective_on: d.effective, expires_on: d.expires,
  });
  if (error) return fail("That couldn't be saved. Please check the dates and try again.");
  revalidatePath(PATH);
  return ok("Added. Our team will verify your coverage before it counts.");
}

const TYPES: Record<string, string> = { "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/heic": "heic" };
const MAX_BYTES = 10 * 1024 * 1024;

/** Restricted: refused by storage policy unless credential_uploads_open is on (test accounts may exercise it). */
export async function uploadCredentialDocument(_p: R, f: FormData): Promise<R> {
  const m = await me(); if (!m) return fail("Sign in with your own account to upload.");
  const table = f.get("table") === "provider_insurance" ? "provider_insurance" : "provider_credentials";
  const id = z.uuid().safeParse(f.get("id"));
  const file = f.get("file");
  if (!id.success || !(file instanceof File) || file.size === 0) return fail("Choose a document to upload.");
  const ext = TYPES[file.type];
  if (!ext) return fail("Upload a PDF or a photo (PNG, JPEG, WebP or HEIC).");
  if (file.size > MAX_BYTES) return fail("Documents can be up to 10 MB.");
  const { data: rec } = await m.c.from(table).select("id, status, document_paths").eq("id", id.data).eq("user_id", m.viewer.id).maybeSingle();
  if (!rec) return fail("That record wasn't found.");
  if (rec.status !== "submitted") return fail("This record has been reviewed. Add a new record for a renewed or corrected credential.");
  if ((rec.document_paths ?? []).length >= 5) return fail("Up to five documents per record.");
  const path = `${m.viewer.id}/${id.data}/${randomUUID()}.${ext}`;
  const { error: upErr } = await m.db.storage.from("credentials").upload(path, file, { contentType: file.type, upsert: false });
  if (upErr) return fail("Secure document uploads are not open yet. Our team will verify your credential directly with the issuing authority.");
  const { error } = await m.c.from(table).update({ document_paths: [...(rec.document_paths ?? []), path] }).eq("id", id.data);
  if (error) return fail("The document was stored but could not be attached. Please contact support.");
  revalidatePath(PATH);
  return ok("Uploaded privately. Only you and our verification team can open it.");
}
