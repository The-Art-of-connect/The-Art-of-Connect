import { savePublicBusinessContact } from "@/app/actions/business";
import { ActionForm } from "@/components/admin/ActionForm";

/** The business's public contact fields (directive 53 §4). Shown to other members only after review, only in the Professional Society. */
export type PublicContact = {
  business_phone: string | null; business_email: string | null; website: string | null; business_address: string | null;
  status: "pending" | "approved" | "declined" | "withdrawn"; review_note?: string | null;
};

const STATUS: Record<PublicContact["status"], string> = {
  pending: "Waiting for review. Not shown to members yet.",
  approved: "Approved. Shown to Professional Society members on your business profile and board posts.",
  declined: "Not approved. Please review the note below and update your details.",
  withdrawn: "Withdrawn. Not shown to anyone.",
};

export function PublicContactForm({ contact }: { contact: PublicContact | null }) {
  return (
    <section className="glass p-7">
      <h2 className="text-lg font-semibold">Public business contact</h2>
      <p className="mt-2 text-xs text-muted">
        Optional. Your business’s own telephone, email, website and address, for other Professional Society members. Our review team confirms them
        before they are shown. Personal numbers, home addresses and personal social media accounts aren’t accepted here or anywhere else.
      </p>
      {contact && <p className="mt-3 text-xs font-semibold text-gold">{STATUS[contact.status]}</p>}
      {contact?.status === "declined" && contact.review_note && <p className="mt-1 text-xs text-muted">{contact.review_note}</p>}
      <ActionForm action={savePublicBusinessContact} className="mt-4 space-y-3 text-sm">
        <input name="businessPhone" defaultValue={contact?.business_phone ?? ""} maxLength={25} placeholder="Business telephone" aria-label="Business telephone" className="field" />
        <input name="businessEmail" type="email" defaultValue={contact?.business_email ?? ""} maxLength={200} placeholder="Business email" aria-label="Business email" className="field" />
        <input name="website" type="url" defaultValue={contact?.website ?? ""} maxLength={300} placeholder="https://your-business.com" aria-label="Business website" className="field" />
        <input name="businessAddress" defaultValue={contact?.business_address ?? ""} maxLength={300} placeholder="Business address (not a home address)" aria-label="Business address" className="field" />
        <label className="flex items-start gap-2 text-xs"><input type="checkbox" name="declared" className="mt-0.5 accent-[var(--champagne)]" /> These are my business’s public contact details, not personal ones.</label>
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-gold btn-sm">Send for review</button>
          {contact && contact.status !== "withdrawn" && <button name="withdraw" value="1" formNoValidate className="btn btn-ghost btn-sm">Withdraw</button>}
        </div>
      </ActionForm>
    </section>
  );
}

/** Approved details, for display inside the Professional Society only (row-level security returns approved rows alone). */
export function PublicContactDetails({ contact }: { contact: Pick<PublicContact, "business_phone" | "business_email" | "website" | "business_address"> | null }) {
  if (!contact) return null;
  const rows: [string, string | null, string | null][] = [
    ["Telephone", contact.business_phone, contact.business_phone ? `tel:${contact.business_phone.replace(/[^+\d]/g, "")}` : null],
    ["Email", contact.business_email, contact.business_email ? `mailto:${contact.business_email}` : null],
    ["Website", contact.website, contact.website],
    ["Address", contact.business_address, null],
  ];
  return (
    <div className="mt-4 rounded-2xl border border-line p-4 text-sm">
      <p className="text-xs font-semibold tracking-wide text-gold uppercase">Business contact · reviewed</p>
      <dl className="mt-2 space-y-1">
        {rows.filter(([, v]) => v).map(([k, v, href]) => (
          <div key={k} className="flex gap-2"><dt className="w-20 shrink-0 text-muted">{k}</dt><dd className="min-w-0 break-words">{href ? <a href={href} className="underline" rel="nofollow noopener" target={k === "Website" ? "_blank" : undefined}>{v}</a> : v}</dd></div>
        ))}
      </dl>
    </div>
  );
}
