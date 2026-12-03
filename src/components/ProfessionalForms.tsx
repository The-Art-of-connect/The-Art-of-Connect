"use client";
import { useActionState, useState } from "react";
import { Turnstile, useTurnstileReady } from "@/components/Turnstile";
import { LEGAL_TITLES, PROFESSIONAL_DOCS } from "@/lib/legal-requirements";
import { SERVICE_CATALOG, US_JURISDICTIONS } from "@/lib/credential-rules";
import { submitProfessionalApplication, submitProfessionalInterest, type ProState } from "@/app/actions/professionals";

const TYPES = [
  ["licensed_clinical", "Licensed mental health professional", "e.g. LPC, LMFT, LCSW, psychologist"],
  ["coach", "Coach", "Life, relationship, executive or wellness coach"],
  ["mentor", "Business mentor", "Founders, executives and industry advisors"],
  ["other_nonclinical", "Other professional", "Other nonclinical expertise"],
] as const;
const EXPS = [["business", "In Business"], ["counseling", "In Life"], ["relationships", "In Love"]] as const;

function Label({ children }: { children: React.ReactNode }) {
  return <span className="mb-2 block text-sm text-muted">{children}</span>;
}

function TypePicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <fieldset>
      <legend className="mb-3 text-sm text-muted">I am a… <span className="text-gold">*</span></legend>
      <div className="grid gap-3 sm:grid-cols-2">
        {TYPES.map(([v, label, hint]) => (
          <label key={v} className={`cursor-pointer rounded-2xl border p-4 transition-colors ${value === v ? "border-gold bg-gold/10" : "border-line-strong hover:border-gold/50"}`}>
            <input type="radio" name="professionalType" value={v} checked={value === v} onChange={() => onChange(v)} className="sr-only" />
            <span className="block font-semibold">{label}</span>
            <span className="mt-1 block text-sm text-muted">{hint}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function ExperiencePicker() {
  return (
    <fieldset>
      <legend className="mb-3 text-sm text-muted">Where I’d like to serve</legend>
      <div className="flex flex-wrap gap-2">
        {EXPS.map(([v, label]) => (
          <label key={v} className="chip min-h-11 cursor-pointer !px-4 has-[:checked]:border-gold has-[:checked]:bg-gold/10 has-[:checked]:text-text">
            <input type="checkbox" name="experiences" value={v} className="sr-only" />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Done({ state }: { state: ProState }) {
  return (
    <div className="py-10 text-center" role="status">
      <p className="display text-3xl text-gold-bright">Thank you.</p>
      <p className="mt-3 text-muted">{state?.message}</p>
    </div>
  );
}

export function ProfessionalInterestForm() {
  const [state, action, pending] = useActionState<ProState, FormData>(submitProfessionalInterest, null);
  const [verified, setVerified] = useTurnstileReady();
  const [type, setType] = useState("licensed_clinical");
  if (state?.ok) return <Done state={state} />;
  const licensed = type === "licensed_clinical";
  return (
    <form action={action} className="space-y-6">
      <TypePicker value={type} onChange={setType} />
      <div className="grid gap-4 sm:grid-cols-2">
        <label><Label>Full name *</Label><input name="fullName" required autoComplete="name" className="field" /></label>
        <label><Label>Email *</Label><input name="email" type="email" required autoComplete="email" className="field" /></label>
        <label><Label>{licensed ? "License type *" : "Certifications (optional)"}</Label><input name="credentials" required={licensed} className="field" placeholder={licensed ? "e.g. LMFT" : "e.g. ICF PCC"} /></label>
        <label><Label>{licensed ? "State of licensure *" : "Location (optional)"}</Label><input name="licenseState" required={licensed} className="field" /></label>
      </div>
      <label className="block"><Label>Areas of specialization</Label><input name="specialties" className="field" placeholder="e.g. premarital, communication, leadership" /></label>
      <ExperiencePicker />
      <label className="block"><Label>Website or professional profile</Label><input name="website" type="url" className="field" placeholder="https://" /></label>
      <label className="block"><Label>Anything you’d like us to know</Label><textarea name="message" className="field" /></label>
      <input type="text" name="company" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden="true" />
      <Turnstile action="pro_interest" resetSignal={state} onReady={setVerified} />
      {state && !state.ok && <p className="text-sm text-danger" role="alert">{state.message}</p>}
      <button className="btn btn-gold w-full sm:w-auto" disabled={pending || !verified}>{pending ? "Sending…" : verified ? "Express interest" : "Verifying…"}</button>
      <p className="text-xs text-faint">Please don’t include client information. Credential documents are requested securely during the full application.</p>
    </form>
  );
}

export function ProfessionalApplicationForm() {
  const [state, action, pending] = useActionState<ProState, FormData>(submitProfessionalApplication, null);
  const [verified, setVerified] = useTurnstileReady();
  const [type, setType] = useState("licensed_clinical");
  if (state?.ok) return <Done state={state} />;
  const licensed = type === "licensed_clinical";
  return (
    <form action={action} className="space-y-6">
      <TypePicker value={type} onChange={setType} />
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="sm:col-span-2"><Label>Legal name *</Label><input name="legalName" required className="field" /></label>
        {licensed ? (
          <>
            <label><Label>License type *</Label><input name="licenseType" required className="field" /></label>
            <label><Label>License number *</Label><input name="licenseNumber" required className="field" /></label>
            <label><Label>State of licensure *</Label><input name="licenseState" required className="field" /></label>
            <label><Label>License expiration</Label><input name="licenseExpires" type="date" className="field" /></label>
          </>
        ) : (
          <label className="sm:col-span-2"><Label>Certifications & training</Label><input name="certifications" className="field" /></label>
        )}
        <label><Label>Years of experience *</Label><input name="years" type="number" min={0} max={80} required className="field" /></label>
        <label><Label>Website</Label><input name="website" type="url" className="field" placeholder="https://" /></label>
      </div>
      <label className="block"><Label>Specializations (comma separated)</Label><input name="specialties" className="field" /></label>
      <fieldset>
        <legend><Label>Services you would offer *</Label></legend>
        <p className="mb-2 text-xs text-faint">Each service is checked separately against the rules for every place you serve. Your title alone never decides what you may offer.</p>
        <div className="grid gap-1.5 text-sm sm:grid-cols-2">
          {SERVICE_CATALOG.map((s) => <label key={s.code} className="flex items-center gap-2"><input type="checkbox" name="services" value={s.code} className="accent-[var(--champagne)]" /> {s.name}</label>)}
        </div>
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <label><Label>Where you practice *</Label>
          <select name="practiceJurisdiction" required className="field" defaultValue="">
            <option value="" disabled>Choose a state</option>
            {US_JURISDICTIONS.map((j) => <option key={j} value={j}>{j.slice(3)}</option>)}
          </select>
        </label>
        <label><Label>Where your clients are * (hold Ctrl or ⌘ to choose several)</Label>
          <select name="clientJurisdictions" multiple required className="field !min-h-[120px]">
            {US_JURISDICTIONS.map((j) => <option key={j} value={j}>{j.slice(3)}</option>)}
          </select>
        </label>
      </div>
      <ExperiencePicker />
      <label className="flex items-start gap-3 text-sm">
        <input type="checkbox" name="agree" className="mt-1 h-4 w-4 accent-[var(--champagne)]" />
        <span>
          I have read and agree to the{" "}
          {PROFESSIONAL_DOCS.map((slug, i) => (
            <span key={slug}>
              <a href={`/legal/${slug}`} target="_blank" rel="noreferrer" className="text-gold underline">{LEGAL_TITLES[slug]}</a>
              {i < PROFESSIONAL_DOCS.length - 2 ? ", " : i === PROFESSIONAL_DOCS.length - 2 ? " and " : "."}
            </span>
          ))}{" "}
          I consent to verification of my credentials and identity.
        </span>
      </label>
      <Turnstile action="pro_application" resetSignal={state} onReady={setVerified} />
      {state && !state.ok && <p className="text-sm text-danger" role="alert">{state.message}</p>}
      <div className="flex flex-wrap gap-3">
        <button name="intent" value="submit" className="btn btn-gold w-full sm:w-auto" disabled={pending || !verified}>{pending ? "Submitting…" : verified ? "Sign and submit application" : "Verifying…"}</button>
        <button name="intent" value="draft" className="btn btn-ghost w-full sm:w-auto" disabled={pending || !verified}>Save as draft</button>
      </div>
      <p className="text-xs text-faint">Nothing is prechecked. Your agreements are signed only when you check the box and submit. Credentials are verified independently with issuing authorities; approval comes before any listing or payment.</p>
    </form>
  );
}
