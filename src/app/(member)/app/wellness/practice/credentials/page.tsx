import Link from "next/link";
import { getViewer, isInsidePreview } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { US_JURISDICTIONS } from "@/lib/credential-rules";
import { MemberForm } from "@/components/MemberForm";
import { addCredential, addInsurance, uploadCredentialDocument } from "@/app/actions/credentials";

export const dynamic = "force-dynamic";
export const metadata = { title: "Credentials and insurance" };

const STATUS: Record<string, string> = {
  submitted: "Waiting for verification", verified: "Verified by our team", rejected: "Not verified", expired: "Expired: renew to keep bookings open", revoked: "Withdrawn",
};
const fmt = (d: string | null) => (d ? new Intl.DateTimeFormat("en-US", { dateStyle: "medium" }).format(new Date(`${d}T12:00:00`)) : "—");

/** A provider's own licenses, credentials and insurance (directive 53 §5). Verification is done by our team, never self-attested. */
export default async function Credentials() {
  const viewer = (await getViewer())!;
  const db = await createClient();
  const c = db?.schema("counseling");
  const own = c && !isInsidePreview(viewer) && !viewer.viewAs;
  const [{ data: apps }, { data: creds }, { data: ins }, { data: open }, { data: prof }] = own
    ? await Promise.all([
        c.from("applications").select("id").eq("user_id", viewer.id).limit(1),
        c.from("provider_credentials").select("*").eq("user_id", viewer.id).order("created_at", { ascending: false }),
        c.from("provider_insurance").select("*").eq("user_id", viewer.id).order("created_at", { ascending: false }),
        db!.from("platform_settings").select("value").eq("key", "credential_uploads_open").maybeSingle(),
        db!.from("profiles").select("is_test").eq("id", viewer.id).maybeSingle(),
      ])
    : [{ data: null }, { data: null }, { data: null }, { data: null }, { data: null }];
  if (!own || !apps?.length) {
    return (
      <section className="glass mx-auto mt-6 max-w-2xl p-8 text-center">
        <p className="eyebrow">Credentials and insurance</p>
        <h1 className="display mt-3 text-4xl">For professional applicants</h1>
        <p className="mt-3 text-muted">This space opens once you have started a professional application.</p>
        <div className="mt-5 flex justify-center"><Link href="/professionals" className="btn btn-gold btn-sm">For professionals</Link></div>
      </section>
    );
  }
  // Real uploads stay restricted until the founder opens them; fictional test accounts may exercise the flow.
  const uploadsOpen = open?.value === true || prof?.is_test === true;
  const records = [...(creds ?? []).map((r: any) => ({ ...r, table: "provider_credentials" })), ...(ins ?? []).map((r: any) => ({ ...r, table: "provider_insurance" }))];

  return (
    <>
      <Link href="/app/wellness/practice" className="text-sm font-semibold text-gold">← My Counseling Practice</Link>
      <section className="glass mt-6 p-6 sm:p-8">
        <p className="eyebrow">Credentials and insurance</p>
        <h1 className="display mt-2 text-4xl">Your licenses, credentials and insurance</h1>
        <p className="mt-3 max-w-2xl text-sm text-muted">
          Add every license and credential you rely on, one record each, with the place it was issued. Our team verifies each one with the
          issuing authority; you can&apos;t mark your own records verified. Services that need a license stay unavailable in a state until a
          current license for that state is verified, and pause automatically if it expires.
        </p>
        {!uploadsOpen && <p className="mt-4 rounded-xl border border-gold/30 bg-gold/5 p-4 text-sm text-gold">Secure document uploads are not open yet. Please don&apos;t send documents another way; we verify directly with issuing authorities.</p>}
      </section>

      <section className="mt-6 grid gap-6 lg:grid-cols-2">
        <div className="glass p-6">
          <h2 className="display text-2xl">Add a license or credential</h2>
          <MemberForm action={addCredential} className="mt-4 space-y-3 text-sm">
            <div className="grid gap-3 sm:grid-cols-2">
              <label>Kind<select name="kind" className="field mt-1">{["license", "registration", "certification", "degree", "other"].map((k) => <option key={k} value={k}>{k}</option>)}</select></label>
              <label>Type (e.g. LPC, LMFT)<input name="credentialType" required maxLength={120} className="field mt-1" /></label>
              <label>Issued by<input name="issuer" maxLength={200} className="field mt-1" placeholder="Board or organization" /></label>
              <label>State<select name="jurisdiction" className="field mt-1" defaultValue=""><option value="">Not state-specific</option>{US_JURISDICTIONS.map((j) => <option key={j} value={j}>{j.slice(3)}</option>)}</select></label>
              <label>Number<input name="number" maxLength={80} className="field mt-1" /></label>
              <label>Scope (optional)<input name="scope" maxLength={1000} className="field mt-1" /></label>
              <label>Issued<input name="issued" type="date" className="field mt-1" /></label>
              <label>Expires<input name="expires" type="date" className="field mt-1" /></label>
            </div>
            <button className="btn btn-gold btn-sm">Add for verification</button>
          </MemberForm>
        </div>
        <div className="glass p-6">
          <h2 className="display text-2xl">Add liability insurance</h2>
          <MemberForm action={addInsurance} className="mt-4 space-y-3 text-sm">
            <div className="grid gap-3 sm:grid-cols-2">
              <label>Carrier<input name="carrier" required maxLength={200} className="field mt-1" /></label>
              <label>Policy number<input name="policy" required maxLength={80} className="field mt-1" /></label>
              <label>Coverage<select name="coverageType" className="field mt-1"><option value="professional_liability">Professional liability</option><option value="errors_and_omissions">Errors and omissions</option><option value="general_liability">General liability</option><option value="other">Other</option></select></label>
              <label>Per claim (USD)<input name="perClaim" type="number" min={0} className="field mt-1" /></label>
              <label>Aggregate (USD)<input name="aggregate" type="number" min={0} className="field mt-1" /></label>
              <label>Effective<input name="effective" type="date" className="field mt-1" /></label>
              <label>Expires<input name="expires" type="date" required className="field mt-1" /></label>
            </div>
            <button className="btn btn-gold btn-sm">Add for verification</button>
          </MemberForm>
        </div>
      </section>

      <section className="glass mt-6 p-6">
        <h2 className="display text-2xl">Your records</h2>
        <ul className="mt-4 divide-y divide-line text-sm">
          {records.map((r) => (
            <li key={r.id} className="grid gap-3 py-4 lg:grid-cols-[1.2fr_1fr]">
              <div>
                <p className="font-semibold">{r.table === "provider_insurance" ? `Insurance · ${r.carrier}` : `${r.credential_type} (${r.kind})`}</p>
                <p className="text-muted">{r.table === "provider_insurance" ? `Policy ${r.policy_number}` : `${r.jurisdiction?.slice(3) ?? "Not state-specific"} · #${r.credential_number ?? "—"}`} · expires {fmt(r.expires_on)}</p>
                <p className="mt-1"><span className="chip">{STATUS[r.status] ?? r.status}</span> <span className="text-faint">{(r.document_paths ?? []).length} document(s)</span></p>
                {r.status === "rejected" && r.rejection_reason && <p className="mt-1 text-danger">{r.rejection_reason}</p>}
              </div>
              {uploadsOpen && r.status === "submitted" && (
                <MemberForm action={uploadCredentialDocument} className="space-y-2">
                  <input type="hidden" name="table" value={r.table} />
                  <input type="hidden" name="id" value={r.id} />
                  <input type="file" name="file" accept="application/pdf,image/png,image/jpeg,image/webp,image/heic" required className="text-xs" />
                  <button className="btn btn-ghost btn-sm">Upload privately</button>
                </MemberForm>
              )}
            </li>
          ))}
        </ul>
        {!records.length && <p className="mt-3 text-sm text-muted">No records yet.</p>}
      </section>
    </>
  );
}
