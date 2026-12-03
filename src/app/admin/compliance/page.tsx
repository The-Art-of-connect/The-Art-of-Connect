import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { date, rolesFor } from "@/lib/admin";
import { brandName } from "@/lib/brand";
import { REQUIREMENT_LABEL, type Requirement } from "@/lib/credential-rules";
import { createClient } from "@/lib/supabase/server";
import { ActionForm } from "@/components/admin/ActionForm";
import { CredentialDocumentButton } from "@/components/admin/CredentialDocumentButton";
import { Empty, PageHeader, Panel } from "@/components/admin/ui";
import {
  activateRulesDraft, decideCredentialReview, deleteDraftRule, discardRulesDraft, newRulesDraft, resolveComplianceAlert, reviewCredentialRecord, saveDraftRule,
} from "@/app/actions/compliance";

export const dynamic = "force-dynamic";

const KINDS = ["license", "registration", "certification", "degree", "other"] as const;
const METHODS = [["issuing_authority_lookup", "Issuing authority lookup"], ["primary_source_document", "Primary-source document"], ["third_party_service", "Third-party verification service"], ["other", "Other"]] as const;
const soon = (iso: string | null, days: number) => Boolean(iso && new Date(iso).getTime() < Date.now() + days * 86_400_000);

/**
 * Professional Credential Intelligence (directive 53 §5): the Owner Portal's compliance area beside Professional
 * applications. Rules registry (versioned), credential and insurance review queue, expiring/lapsed list and the
 * administrative + legal review queue. Documents open only through 60-second signed links.
 */
export default async function CompliancePage() {
  const viewer = await requireStaff(rolesFor("/admin/compliance"));
  const isOwner = viewer.roles.includes("owner");
  const db = await createClient();
  const c = db?.schema("counseling");
  const horizon = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);
  const [versions, rules, catalog, creds, insurance, reviews, alerts, settings, uploads] = c && db
    ? await Promise.all([
        c.from("credential_rule_versions").select("id, version, status, notes, activated_at, created_at").order("version", { ascending: false }).limit(10),
        c.from("credential_rules").select("id, version_id, profession, service_code, jurisdiction, requirement, credential_kinds, requires_insurance, legal_review_status, legal_reviewed_by_name, source_note").order("service_code").order("jurisdiction"),
        c.from("service_catalog").select("code, name, category, active").order("category").order("code"),
        c.from("provider_credentials").select("*").order("created_at", { ascending: false }).limit(300),
        c.from("provider_insurance").select("*").order("created_at", { ascending: false }).limit(300),
        c.from("credential_reviews").select("*").order("created_at", { ascending: false }).limit(200),
        c.from("compliance_alerts").select("*").is("resolved_at", null).order("created_at", { ascending: false }).limit(100),
        c.from("compliance_settings").select("reminder_days, reminder_days_approved, note").maybeSingle(),
        db.from("platform_settings").select("value").eq("key", "credential_uploads_open").maybeSingle(),
      ])
    : Array(9).fill({ data: null });
  const versionRows = (versions.data ?? []) as any[];
  const active = versionRows.find((v) => v.status === "active");
  const draft = versionRows.find((v) => v.status === "draft");
  const ruleRows = (rules.data ?? []) as any[];
  const shown = ruleRows.filter((r) => r.version_id === (draft ?? active)?.id);
  const services = (catalog.data ?? []) as { code: string; name: string; category: string; active: boolean }[];
  const serviceName = new Map(services.map((s) => [s.code, s.name]));
  const credRows = (creds.data ?? []) as any[];
  const insRows = (insurance.data ?? []) as any[];
  const queue = [...credRows.map((r) => ({ ...r, table: "provider_credentials" })), ...insRows.map((r) => ({ ...r, table: "provider_insurance" }))].filter((r) => r.status === "submitted");
  const expiring = [...credRows.map((r) => ({ ...r, table: "provider_credentials" })), ...insRows.map((r) => ({ ...r, table: "provider_insurance" }))]
    .filter((r) => (r.status === "verified" && r.expires_on && r.expires_on <= horizon) || r.status === "expired")
    .sort((a, b) => String(a.expires_on).localeCompare(String(b.expires_on)));
  const reviewRows = (reviews.data ?? []) as any[];
  const openReviews = reviewRows.filter((r) => r.status === "pending_admin_review" || r.status === "pending_legal_review");

  return (
    <>
      <PageHeader eyebrow="People" title={brandName("credential-intelligence")} />
      <p className="mb-6 max-w-3xl text-sm text-muted">
        Credential requirements come from each provider&apos;s profession, the services they offer (by permanent service code) and every
        jurisdiction involved. Unknown or uncertain requirements go to administrative and legal review, never to approval. Licenses are
        verified with the issuing authority by a reviewer who is not the provider. Applications themselves are reviewed in{" "}
        <Link href="/admin/counselors" className="text-gold underline">Professional applications</Link>.
      </p>
      <div className="mb-6 grid gap-3 text-sm sm:grid-cols-3">
        <p className="glass p-4"><span className="font-semibold">Credential uploads:</span> {uploads.data?.value === true ? "open" : "restricted (off). Only test accounts can upload."}</p>
        <p className="glass p-4"><span className="font-semibold">Reminders:</span> {(settings.data?.reminder_days ?? [60, 30, 7]).join(" / ")} days before expiry · {settings.data?.reminder_days_approved ? "approved" : "pending founder approval"}</p>
        <p className="glass p-4"><span className="font-semibold">Active rules:</span> {active ? `version ${active.version}` : "none (everything goes to review)"} · every seeded rule needs legal review</p>
      </div>

      <Panel title={`Owner alerts (${(alerts.data ?? []).length})`}>
        <div className="divide-y divide-line text-sm">
          {((alerts.data ?? []) as any[]).map((a) => (
            <div key={a.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
              <p><span className="chip chip-locked mr-2">{a.kind.replace("_", " ")}</span>{a.message} <span className="text-faint">· {date(a.created_at)}</span></p>
              <ActionForm action={resolveComplianceAlert}><input type="hidden" name="id" value={a.id} /><button className="btn btn-ghost btn-sm">Mark handled</button></ActionForm>
            </div>
          ))}
        </div>
        {!(alerts.data ?? []).length && <Empty>No lapsed licenses or insurance.</Empty>}
      </Panel>

      <div className="mt-6">
        <Panel title={`Credential and insurance review queue (${queue.length})`}>
          <div className="divide-y divide-line">
            {queue.map((r) => (
              <div key={r.id} className="grid gap-4 p-5 lg:grid-cols-[1.1fr_1fr]">
                <div className="text-sm">
                  <p className="font-semibold text-text">{r.table === "provider_insurance" ? `Insurance · ${r.carrier}` : `${r.kind} · ${r.credential_type}`}</p>
                  <p className="mt-1 text-muted">
                    {r.table === "provider_insurance"
                      ? `Policy ${r.policy_number} · ${r.coverage_type?.replaceAll("_", " ")} · expires ${date(r.expires_on)}`
                      : `${r.jurisdiction ?? "no jurisdiction"} · ${r.issuer ?? "issuer not given"} · #${r.credential_number ?? "—"} · issued ${date(r.issued_on)} · expires ${date(r.expires_on)}`}
                  </p>
                  {r.scope && <p className="mt-1 text-faint">Scope: {r.scope}</p>}
                  <p className="mt-1 text-faint">Provider {String(r.user_id).slice(0, 8)} · submitted {date(r.created_at)}</p>
                  <div className="mt-2 flex flex-wrap gap-3 text-xs">
                    {(r.document_paths ?? []).map((p: string, i: number) => <CredentialDocumentButton key={p} path={p} label={`document ${i + 1}`} />)}
                    {!(r.document_paths ?? []).length && <span className="text-faint">No documents (verify with the issuing authority)</span>}
                  </div>
                </div>
                <ActionForm action={reviewCredentialRecord} className="space-y-2 text-sm">
                  <input type="hidden" name="table" value={r.table} />
                  <input type="hidden" name="id" value={r.id} />
                  <select name="method" className="field !min-h-[40px]" defaultValue="issuing_authority_lookup">{METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
                  <input name="reference" placeholder="Lookup reference (record number, URL or confirmation)" className="field !min-h-[40px]" />
                  <input name="reason" placeholder="Reason (for reject)" className="field !min-h-[40px]" />
                  <div className="flex flex-wrap gap-2">
                    <button name="decision" value="verified" className="btn btn-gold btn-sm">Verify</button>
                    <button name="decision" value="rejected" className="btn btn-ghost btn-sm text-danger">Reject</button>
                  </div>
                </ActionForm>
              </div>
            ))}
          </div>
          {!queue.length && <Empty>Nothing waiting for verification.</Empty>}
        </Panel>
      </div>

      <div className="mt-6">
        <Panel title={`Expiring within 60 days or lapsed (${expiring.length})`}>
          <table className="data-table">
            <thead><tr><th>Record</th><th>Provider</th><th>Jurisdiction</th><th>Expires</th><th>Status</th></tr></thead>
            <tbody>
              {expiring.map((r) => (
                <tr key={r.id}>
                  <td>{r.table === "provider_insurance" ? `Insurance · ${r.carrier}` : `${r.kind} · ${r.credential_type}`}</td>
                  <td>{String(r.user_id).slice(0, 8)}</td><td>{r.jurisdiction ?? "—"}</td>
                  <td className={soon(r.expires_on, 7) ? "text-danger" : ""}>{date(r.expires_on)}</td>
                  <td>{r.status === "expired" ? "Lapsed: bookings that need it are blocked" : "Verified"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!expiring.length && <Empty>No licenses or insurance expire in the next 60 days.</Empty>}
        </Panel>
      </div>

      <div className="mt-6">
        <Panel title={`Administrative and legal review (${openReviews.length} open)`}>
          <div className="divide-y divide-line">
            {reviewRows.slice(0, 60).map((r) => (
              <div key={r.id} className="grid gap-4 p-5 lg:grid-cols-[1fr_1.1fr]">
                <div className="text-sm">
                  <p className="font-semibold text-text">{serviceName.get(r.service_code) ?? r.service_code} · {r.jurisdiction}</p>
                  <p className="mt-1 text-muted">Profession: {r.profession.replaceAll("_", " ")} · reason: {r.reason.replaceAll("_", " ")} · provider {String(r.provider_id).slice(0, 8)}</p>
                  <p className="mt-1"><span className="chip">{r.status.replaceAll("_", " ")}</span>{r.outcome && <span className="ml-2 text-faint">Outcome: {REQUIREMENT_LABEL[r.outcome as Requirement]}</span>}</p>
                  {r.legal_reviewer_name && <p className="mt-1 text-faint">Legal review: {r.legal_reviewer_name}, {date(r.legal_reviewed_at)}</p>}
                </div>
                {(r.status === "pending_admin_review" || r.status === "pending_legal_review") && (
                  <ActionForm action={decideCredentialReview} className="space-y-2 text-sm">
                    <input type="hidden" name="id" value={r.id} />
                    <textarea name="notes" placeholder="Notes and sources consulted" className="field !min-h-[60px]" />
                    {r.status === "pending_legal_review" && isOwner && (
                      <>
                        <input name="legalReviewer" placeholder="Qualified legal reviewer (name, firm)" className="field !min-h-[40px]" />
                        <select name="outcome" className="field !min-h-[40px]" defaultValue="">
                          <option value="">Outcome…</option>
                          {(["licensed", "conditional", "experience_based"] as const).map((o) => <option key={o} value={o}>{REQUIREMENT_LABEL[o]}</option>)}
                        </select>
                        <div className="flex flex-wrap gap-3 text-xs">
                          {KINDS.map((k) => <label key={k} className="flex items-center gap-1"><input type="checkbox" name="kinds" value={k} /> {k}</label>)}
                          <label className="flex items-center gap-1"><input type="checkbox" name="insurance" /> insurance required</label>
                        </div>
                      </>
                    )}
                    <div className="flex flex-wrap gap-2">
                      {r.status === "pending_admin_review" && <button name="decision" value="pending_legal_review" className="btn btn-gold btn-sm">Send to legal review</button>}
                      {r.status === "pending_legal_review" && isOwner && <button name="decision" value="approved" className="btn btn-gold btn-sm">Record legal decision</button>}
                      <button name="decision" value="denied" className="btn btn-ghost btn-sm text-danger">Deny</button>
                    </div>
                  </ActionForm>
                )}
              </div>
            ))}
          </div>
          {!reviewRows.length && <Empty>No uncertain combinations. Unknown services or jurisdictions on submitted applications appear here automatically.</Empty>}
        </Panel>
      </div>

      <div className="mt-6">
        <Panel title={draft ? `Rules registry: draft version ${draft.version} (not in effect)` : `Rules registry: version ${active?.version ?? "—"} (in effect)`}
          action={isOwner ? (draft ? undefined : (
            <ActionForm action={newRulesDraft} className="flex gap-2"><input name="notes" placeholder="Why (optional)" className="field !min-h-[36px] text-xs" /><button className="btn btn-ghost btn-sm">Start a draft version</button></ActionForm>
          )) : undefined}>
          <table className="data-table">
            <thead><tr><th>Service (code)</th><th>Profession</th><th>Jurisdiction</th><th>Requirement</th><th>Legal review</th>{draft && isOwner && <th />}</tr></thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id}>
                  <td><p className="text-text">{serviceName.get(r.service_code) ?? r.service_code}</p><p className="text-xs text-faint">{r.service_code}</p></td>
                  <td>{r.profession === "*" ? "Any" : r.profession.replaceAll("_", " ")}</td>
                  <td>{r.jurisdiction === "*" ? "Any known" : r.jurisdiction}</td>
                  <td>{REQUIREMENT_LABEL[r.requirement as Requirement]}{r.credential_kinds?.length ? ` (${r.credential_kinds.join(", ")})` : ""}{r.requires_insurance ? " + insurance" : ""}</td>
                  <td>{r.legal_review_status === "legally_reviewed" ? `Reviewed by ${r.legal_reviewed_by_name}` : "Needs legal review"}</td>
                  {draft && isOwner && <td><ActionForm action={deleteDraftRule}><input type="hidden" name="id" value={r.id} /><button className="text-xs text-danger underline">Remove</button></ActionForm></td>}
                </tr>
              ))}
            </tbody>
          </table>
          {draft && isOwner && (
            <div className="grid gap-6 border-t border-line p-5 lg:grid-cols-2">
              <ActionForm action={saveDraftRule} className="space-y-2 text-sm">
                <p className="font-semibold">Add or change a rule in the draft</p>
                <input type="hidden" name="versionId" value={draft.id} />
                <div className="grid gap-2 sm:grid-cols-3">
                  <select name="serviceCode" className="field !min-h-[40px]">{services.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}</select>
                  <select name="profession" className="field !min-h-[40px]" defaultValue="*">{["*", "licensed_clinical", "coach", "mentor", "other_nonclinical"].map((p) => <option key={p} value={p}>{p === "*" ? "Any profession" : p.replaceAll("_", " ")}</option>)}</select>
                  <input name="jurisdiction" placeholder="US-NY, US or *" className="field !min-h-[40px]" required />
                </div>
                <select name="requirement" className="field !min-h-[40px]">{(["licensed", "conditional", "experience_based", "review"] as const).map((o) => <option key={o} value={o}>{REQUIREMENT_LABEL[o]}</option>)}</select>
                <div className="flex flex-wrap gap-3 text-xs">
                  {KINDS.map((k) => <label key={k} className="flex items-center gap-1"><input type="checkbox" name="kinds" value={k} /> {k}</label>)}
                  <label className="flex items-center gap-1"><input type="checkbox" name="insurance" /> insurance required</label>
                </div>
                <input name="legalReviewer" placeholder="Qualified legal reviewer (leave empty if not yet reviewed)" className="field !min-h-[40px]" />
                <textarea name="note" placeholder="Authoritative source and review date" className="field !min-h-[60px]" />
                <button className="btn btn-gold btn-sm">Save rule</button>
              </ActionForm>
              <div className="space-y-3 text-sm">
                <ActionForm action={activateRulesDraft} className="space-y-2">
                  <p className="font-semibold">Put the draft into effect</p>
                  <p className="text-xs text-muted">The active rules decide submissions, approvals and bookings. The current version is retired and kept for the record.</p>
                  <input type="hidden" name="versionId" value={draft.id} />
                  <input name="confirm" placeholder="Type ACTIVATE" className="field !min-h-[40px]" />
                  <button className="btn btn-gold btn-sm">Activate version {draft.version}</button>
                </ActionForm>
                <ActionForm action={discardRulesDraft}><input type="hidden" name="versionId" value={draft.id} /><button className="btn btn-ghost btn-sm">Discard draft</button></ActionForm>
              </div>
            </div>
          )}
          {!shown.length && <Empty>No rules in this version. Every combination goes to administrative and legal review.</Empty>}
        </Panel>
      </div>
      <p className="mt-6 text-xs text-faint">Version history: {versionRows.map((v) => `v${v.version} ${v.status}`).join(" · ") || "—"}</p>
    </>
  );
}
