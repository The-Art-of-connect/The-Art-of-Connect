-- ════════════════════════════════════════════════════════════════════
-- Directive 53 §5 — Professional Credential Intelligence.
-- Completes the EXISTING professional application system (counseling.applications, its approval guard, the Owner Portal
-- queue, the private "credentials" bucket and the counseling booking path). Nothing here is a parallel system.
--
--   1. Owner-editable, versioned rules registry keyed on STABLE service codes (renaming a service never changes a check),
--      profession and jurisdiction. Unknown or ambiguous combinations resolve to 'review' (administrative + legal review),
--      never to "allowed". Every seeded rule is marked needs_legal_review: it is conservative structure, not legal advice.
--   2. Multiple licenses and credentials per provider, plus insurance records, each with its own verification state.
--   3. Independent verification: only an owner/admin who is not the provider records verification, with method and
--      reference (e.g. the issuing-authority lookup). Providers cannot set verified state.
--   4. Signed professional agreements (the existing legal acceptance system) are required before submission.
--   5. Administrative approval is required before a provider is activated (verified or listed).
--   6. Expiration monitoring for licenses and insurance with reminders and owner alerts (timing pending founder approval).
--   7. The booking path refuses a provider whose required credentials are missing, expired or unverified for the
--      client's jurisdiction, or whose requirements are unknown.
--   8. Credential uploads stay RESTRICTED behind credential_uploads_open (off); only test accounts may exercise them.
--   9. Separate provider marks: license verified, credential verified, experience reviewed (identity stays separate).
-- No launch switch is changed. Provider pricing stays unpublished.
-- ════════════════════════════════════════════════════════════════════

-- ─── Restricted switch for real credential uploads (default OFF) ─────
insert into public.platform_settings (key, value, description) values
  ('credential_uploads_open', 'false', 'Allow professionals to upload credential documents to secure storage (keep off until the founder approves secure storage, retention and malware scanning; test accounts may exercise uploads)')
on conflict (key) do nothing;

-- ─── Jurisdictions the registry knows (anything else is unknown → review) ─
create table counseling.jurisdictions (
  code text primary key check (code ~ '^[A-Z]{2}(-[A-Z0-9]{1,3})?$'),
  name text not null check (char_length(name) between 2 and 80),
  active boolean not null default true
);
insert into counseling.jurisdictions (code, name) values
  ('US-AL','Alabama'),('US-AK','Alaska'),('US-AZ','Arizona'),('US-AR','Arkansas'),('US-CA','California'),('US-CO','Colorado'),
  ('US-CT','Connecticut'),('US-DE','Delaware'),('US-DC','District of Columbia'),('US-FL','Florida'),('US-GA','Georgia'),
  ('US-HI','Hawaii'),('US-ID','Idaho'),('US-IL','Illinois'),('US-IN','Indiana'),('US-IA','Iowa'),('US-KS','Kansas'),
  ('US-KY','Kentucky'),('US-LA','Louisiana'),('US-ME','Maine'),('US-MD','Maryland'),('US-MA','Massachusetts'),
  ('US-MI','Michigan'),('US-MN','Minnesota'),('US-MS','Mississippi'),('US-MO','Missouri'),('US-MT','Montana'),
  ('US-NE','Nebraska'),('US-NV','Nevada'),('US-NH','New Hampshire'),('US-NJ','New Jersey'),('US-NM','New Mexico'),
  ('US-NY','New York'),('US-NC','North Carolina'),('US-ND','North Dakota'),('US-OH','Ohio'),('US-OK','Oklahoma'),
  ('US-OR','Oregon'),('US-PA','Pennsylvania'),('US-RI','Rhode Island'),('US-SC','South Carolina'),('US-SD','South Dakota'),
  ('US-TN','Tennessee'),('US-TX','Texas'),('US-UT','Utah'),('US-VT','Vermont'),('US-VA','Virginia'),('US-WA','Washington'),
  ('US-WV','West Virginia'),('US-WI','Wisconsin'),('US-WY','Wyoming');

-- ─── Service catalog: stable codes; names are display text only ─────
-- The five counseling fee codes (counseling.fees.service) are the first entries, so bookings resolve by code.
create table counseling.service_catalog (
  code text primary key check (code ~ '^[a-z][a-z0-9_]{1,59}$'),
  name text not null check (char_length(name) between 2 and 120),
  category text not null check (category in ('clinical', 'regulated', 'varies', 'unregulated')),
  active boolean not null default true,
  updated_at timestamptz not null default now()
);
create trigger touch_service_catalog before update on counseling.service_catalog for each row execute function public.touch_updated_at();
insert into counseling.service_catalog (code, name, category) values
  ('individual', 'Individual counseling', 'clinical'),
  ('couples', 'Couples counseling', 'clinical'),
  ('family', 'Family counseling', 'clinical'),
  ('initial_consultation', 'Initial counseling consultation', 'clinical'),
  ('specialized', 'Specialized counseling', 'clinical'),
  ('legal_services', 'Legal services', 'regulated'),
  ('public_accounting', 'Public accounting (CPA) services', 'regulated'),
  ('investment_advice', 'Investment advice', 'regulated'),
  ('insurance_services', 'Insurance services', 'regulated'),
  ('real_estate_services', 'Real estate brokerage', 'regulated'),
  ('dietitian_services', 'Dietitian and nutrition services', 'varies'),
  ('tax_preparation', 'Tax preparation', 'varies'),
  ('bookkeeping', 'Bookkeeping', 'unregulated'),
  ('life_coaching', 'Life coaching (nonclinical)', 'unregulated'),
  ('relationship_coaching', 'Relationship coaching (nonclinical)', 'unregulated'),
  ('executive_coaching', 'Executive coaching', 'unregulated'),
  ('career_coaching', 'Career coaching', 'unregulated'),
  ('business_consulting', 'Business consulting', 'unregulated'),
  ('resume_services', 'Résumé services', 'unregulated'),
  ('speaking', 'Speaking', 'unregulated'),
  ('mentoring', 'Mentoring', 'unregulated');
-- A code is permanent: rename the display name instead (rules and bookings key on the code).
create or replace function counseling.guard_service_code()
returns trigger language plpgsql as $$
begin
  if new.code is distinct from old.code then raise exception 'Service codes are permanent; change the display name instead'; end if;
  return new;
end $$;
create trigger guard_service_code before update on counseling.service_catalog for each row execute function counseling.guard_service_code();

-- ─── Versioned rules registry ───────────────────────────────────────
create table counseling.credential_rule_versions (
  id uuid primary key default gen_random_uuid(),
  version integer not null unique check (version > 0),
  status text not null default 'draft' check (status in ('draft', 'active', 'retired')),
  notes text check (char_length(notes) <= 2000),
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  activated_by uuid references public.profiles (id),
  activated_at timestamptz,
  retired_at timestamptz
);
create unique index credential_rule_versions_one_active on counseling.credential_rule_versions ((true)) where status = 'active';

create table counseling.credential_rules (
  id uuid primary key default gen_random_uuid(),
  version_id uuid not null references counseling.credential_rule_versions (id) on delete cascade,
  -- A professional_type value or '*' (any profession). Job titles never grant permission.
  profession text not null check (profession in ('*', 'licensed_clinical', 'coach', 'mentor', 'other_nonclinical')),
  service_code text not null references counseling.service_catalog (code) on update restrict,
  -- '*' (any known jurisdiction), a country ('US') or a subdivision ('US-NY'). The most specific match wins.
  jurisdiction text not null check (jurisdiction = '*' or jurisdiction ~ '^[A-Z]{2}(-[A-Z0-9]{1,3})?$'),
  requirement text not null check (requirement in ('licensed', 'conditional', 'experience_based', 'review')),
  credential_kinds text[] not null default '{}' check (credential_kinds <@ array['license', 'registration', 'certification', 'degree', 'other']),
  requires_insurance boolean not null default false,
  legal_review_status text not null default 'needs_legal_review' check (legal_review_status in ('needs_legal_review', 'legally_reviewed')),
  legal_reviewed_by_name text check (char_length(legal_reviewed_by_name) <= 200),
  legal_reviewed_at timestamptz,
  source_note text check (char_length(source_note) <= 2000),
  created_at timestamptz not null default now(),
  unique (version_id, profession, service_code, jurisdiction),
  check (requirement not in ('licensed', 'conditional') or cardinality(credential_kinds) > 0),
  check (legal_review_status = 'needs_legal_review' or (legal_reviewed_by_name is not null and legal_reviewed_at is not null))
);

-- Rules change only inside a draft version; the active version is frozen (start a new draft to change it).
create or replace function counseling.guard_credential_rule()
returns trigger language plpgsql security definer set search_path = public, counseling as $$
declare st text;
begin
  select status into st from counseling.credential_rule_versions where id = coalesce(new.version_id, old.version_id);
  if tg_op = 'UPDATE' and new.version_id is distinct from old.version_id then raise exception 'A rule cannot move between versions'; end if;
  if auth.uid() is not null and st is distinct from 'draft' then
    raise exception 'Active and retired rule versions are frozen; start a new draft version to change the rules';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger guard_credential_rule before insert or update or delete on counseling.credential_rules
  for each row execute function counseling.guard_credential_rule();

-- Version 1: conservative structure only. Every rule needs qualified legal review; no rule asserts real-world law.
insert into counseling.credential_rule_versions (id, version, status, notes, activated_at) values
  ('d5300000-0000-0000-0000-000000000001', 1, 'active',
   'Directive 53 starter structure. Every rule needs legal review; unknown or ambiguous combinations go to administrative and legal review.', now());
insert into counseling.credential_rules (version_id, profession, service_code, jurisdiction, requirement, credential_kinds, requires_insurance, source_note)
select 'd5300000-0000-0000-0000-000000000001', '*', s.code, '*',
       case s.category when 'clinical' then 'licensed' when 'regulated' then 'licensed' when 'unregulated' then 'experience_based'
                       else (case s.code when 'tax_preparation' then 'conditional' else 'review' end) end,
       case s.category when 'clinical' then array['license'] when 'regulated' then array['license', 'registration']
                       else (case s.code when 'tax_preparation' then array['registration', 'certification'] else array[]::text[] end) end,
       s.category = 'clinical',
       case s.category
         when 'clinical' then 'Clinical services: a verified license in the client''s jurisdiction and verified liability insurance (conservative default; needs legal review).'
         when 'regulated' then 'Regulated profession: a verified license or registration in the client''s jurisdiction (conservative default; needs legal review).'
         when 'unregulated' then 'Generally no occupational license for unregulated activity (directive 52 §7 example); never covers clinical or regulated services. Needs legal review.'
         else 'Requirements vary by jurisdiction; route to administrative and legal review unless a reviewed rule exists.' end
from counseling.service_catalog s;

-- Signed agreements required before submission (the existing Legal & Policy Center documents; owner-editable list).
create table counseling.required_provider_agreements (
  document_slug text primary key references public.legal_documents (slug) on update cascade on delete restrict,
  added_at timestamptz not null default now()
);
insert into counseling.required_provider_agreements (document_slug)
select slug from public.legal_documents
where slug in ('professional-agreement', 'terms-of-service', 'privacy-policy', 'electronic-communications', 'community-standards',
               'subscription-auto-renewal', 'refund-policy', 'counseling-disclaimer');

-- Expiration reminder timing (PENDING FOUNDER APPROVAL) — one row.
create table counseling.compliance_settings (
  id boolean primary key default true check (id),
  reminder_days integer[] not null default '{60,30,7}' check (cardinality(reminder_days) between 1 and 6 and 0 < all (reminder_days) and 366 > all (reminder_days)),
  reminder_days_approved boolean not null default false,
  note text default 'Reminder timing (60/30/7 days) is proposed and pending founder approval.',
  updated_by uuid references public.profiles (id),
  updated_at timestamptz not null default now()
);
insert into counseling.compliance_settings (id) values (true);

-- ─── Provider credentials and insurance ─────────────────────────────
create table counseling.provider_credentials (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('license', 'registration', 'certification', 'degree', 'other')),
  credential_type text not null check (char_length(credential_type) between 2 and 120),
  issuer text check (char_length(issuer) <= 200),
  jurisdiction text check (jurisdiction ~ '^[A-Z]{2}(-[A-Z0-9]{1,3})?$'),
  credential_number text check (char_length(credential_number) <= 80),
  scope text check (char_length(scope) <= 1000),
  issued_on date,
  expires_on date,
  status text not null default 'submitted' check (status in ('submitted', 'verified', 'rejected', 'expired', 'revoked')),
  verification_method text check (verification_method in ('issuing_authority_lookup', 'primary_source_document', 'third_party_service', 'other')),
  verification_reference text check (char_length(verification_reference) <= 1000),
  verified_by uuid references public.profiles (id),
  verified_at timestamptz,
  rejection_reason text check (char_length(rejection_reason) <= 1000),
  document_paths text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (expires_on is null or issued_on is null or expires_on >= issued_on)
);
create index provider_credentials_user_idx on counseling.provider_credentials (user_id, kind, jurisdiction);
create index provider_credentials_expiry_idx on counseling.provider_credentials (expires_on) where status = 'verified';
create trigger touch_provider_credentials before update on counseling.provider_credentials for each row execute function public.touch_updated_at();

create table counseling.provider_insurance (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  carrier text not null check (char_length(carrier) between 2 and 200),
  policy_number text not null check (char_length(policy_number) between 1 and 80),
  coverage_type text not null default 'professional_liability' check (coverage_type in ('professional_liability', 'errors_and_omissions', 'general_liability', 'other')),
  coverage_per_claim_cents bigint check (coverage_per_claim_cents >= 0),
  coverage_aggregate_cents bigint check (coverage_aggregate_cents >= 0),
  effective_on date,
  expires_on date not null,
  status text not null default 'submitted' check (status in ('submitted', 'verified', 'rejected', 'expired', 'revoked')),
  verification_method text check (verification_method in ('issuing_authority_lookup', 'primary_source_document', 'third_party_service', 'other')),
  verification_reference text check (char_length(verification_reference) <= 1000),
  verified_by uuid references public.profiles (id),
  verified_at timestamptz,
  rejection_reason text check (char_length(rejection_reason) <= 1000),
  document_paths text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (effective_on is null or expires_on >= effective_on)
);
create index provider_insurance_user_idx on counseling.provider_insurance (user_id);
create trigger touch_provider_insurance before update on counseling.provider_insurance for each row execute function public.touch_updated_at();

-- Independent verification: the provider enters facts; only an owner/admin who is NOT that provider records
-- verification, always with the method and a reference (e.g. the issuing authority's lookup record).
create or replace function counseling.guard_provider_record()
returns trigger language plpgsql security definer set search_path = public, counseling as $$
declare
  reviewer boolean := public.has_staff_role(array['owner','admin']::public.staff_role[]);
  p text;
begin
  if auth.uid() is null then return new; end if; -- database maintenance and the scheduled expiry check
  if tg_op = 'UPDATE' and new.user_id is distinct from old.user_id then raise exception 'Not permitted'; end if;
  if reviewer and new.user_id <> auth.uid() then
    if new.status is distinct from coalesce(old.status, 'submitted') or tg_op = 'INSERT' then
      if new.status = 'verified' then
        if new.verification_method is null or coalesce(trim(new.verification_reference), '') = '' then
          raise exception 'Record how the credential was verified (method and lookup reference) before marking it verified';
        end if;
        if new.expires_on is not null and new.expires_on < current_date then raise exception 'An expired credential cannot be verified'; end if;
        if tg_table_name = 'provider_credentials' then
          if to_jsonb(new) ->> 'kind' in ('license', 'registration') and (new.expires_on is null or to_jsonb(new) ->> 'jurisdiction' is null) then
            raise exception 'Record the issuing jurisdiction and expiration date before verifying a license or registration';
          end if;
        end if;
        new.verified_by := auth.uid();
        new.verified_at := now();
      elsif new.status = 'rejected' and coalesce(trim(new.rejection_reason), '') = '' then
        raise exception 'Give a reason when rejecting a credential';
      end if;
    end if;
    return new;
  end if;
  -- The provider (or anyone else): own records only, never verification fields.
  if new.user_id <> auth.uid() then raise exception 'Not permitted'; end if;
  if tg_op = 'INSERT' then
    if new.status <> 'submitted' or new.verified_by is not null or new.verified_at is not null or new.verification_method is not null
       or new.verification_reference is not null then
      raise exception 'Only an independent reviewer can verify credentials';
    end if;
  else
    if new.status is distinct from old.status or new.verified_by is distinct from old.verified_by or new.verified_at is distinct from old.verified_at
       or new.verification_method is distinct from old.verification_method or new.verification_reference is distinct from old.verification_reference
       or new.rejection_reason is distinct from old.rejection_reason then
      raise exception 'Only an independent reviewer can verify credentials';
    end if;
    if old.status <> 'submitted' then
      raise exception 'A reviewed credential cannot be edited; add the renewed or corrected credential as a new record';
    end if;
  end if;
  foreach p in array new.document_paths loop
    if p not like auth.uid()::text || '/%' then raise exception 'Documents must be in your own secure folder'; end if;
  end loop;
  return new;
end $$;
create trigger guard_provider_credential before insert or update on counseling.provider_credentials for each row execute function counseling.guard_provider_record();
create trigger guard_provider_insurance before insert or update on counseling.provider_insurance for each row execute function counseling.guard_provider_record();

-- ─── Administrative + legal review queue for uncertain cases ────────
create table counseling.credential_reviews (
  id uuid primary key default gen_random_uuid(),
  provider_id uuid not null references public.profiles (id) on delete cascade,
  application_id uuid references counseling.applications (id) on delete cascade,
  profession text not null,
  service_code text not null references counseling.service_catalog (code),
  jurisdiction text not null,
  reason text not null check (char_length(reason) <= 200),
  status text not null default 'pending_admin_review' check (status in ('pending_admin_review', 'pending_legal_review', 'approved', 'denied')),
  outcome text check (outcome in ('licensed', 'conditional', 'experience_based')),
  credential_kinds text[] not null default '{}' check (credential_kinds <@ array['license', 'registration', 'certification', 'degree', 'other']),
  requires_insurance boolean not null default false,
  admin_reviewed_by uuid references public.profiles (id),
  admin_reviewed_at timestamptz,
  admin_notes text check (char_length(admin_notes) <= 2000),
  legal_reviewer_name text check (char_length(legal_reviewer_name) <= 200),
  legal_reviewed_at timestamptz,
  legal_notes text check (char_length(legal_notes) <= 2000),
  decided_by uuid references public.profiles (id),
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index credential_reviews_once on counseling.credential_reviews (provider_id, service_code, jurisdiction, coalesce(application_id, '00000000-0000-0000-0000-000000000000'::uuid));

create or replace function counseling.guard_credential_review()
returns trigger language plpgsql security definer set search_path = public, counseling as $$
begin
  if auth.uid() is null then return new; end if;
  -- Items queued automatically when an application is submitted.
  if tg_op = 'INSERT' and current_setting('counseling.queue_reviews', true) = 'on' and new.status = 'pending_admin_review' then return new; end if;
  if not public.has_staff_role(array['owner','admin']::public.staff_role[]) then raise exception 'Not permitted'; end if;
  if new.provider_id = auth.uid() then raise exception 'A provider cannot review their own credentials'; end if;
  if tg_op = 'UPDATE' and old.status in ('approved', 'denied') and new.status is distinct from old.status then
    raise exception 'This review is closed; open a new review item';
  end if;
  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    if new.status = 'pending_legal_review' then
      new.admin_reviewed_by := auth.uid(); new.admin_reviewed_at := now();
    elsif new.status = 'approved' then
      if not public.is_owner() then raise exception 'Only the owner records the final decision after legal review'; end if;
      if old.status <> 'pending_legal_review' or new.admin_reviewed_by is null then raise exception 'Administrative review comes first'; end if;
      if coalesce(trim(new.legal_reviewer_name), '') = '' or new.legal_reviewed_at is null then raise exception 'Record the qualified legal review before approving'; end if;
      if new.outcome is null or (new.outcome in ('licensed', 'conditional') and cardinality(new.credential_kinds) = 0) then
        raise exception 'Record the outcome and the credentials it requires';
      end if;
      new.decided_by := auth.uid(); new.decided_at := now();
    elsif new.status = 'denied' then
      new.decided_by := auth.uid(); new.decided_at := now();
    end if;
  end if;
  return new;
end $$;
create trigger guard_credential_review before insert or update on counseling.credential_reviews for each row execute function counseling.guard_credential_review();

-- ─── Expiration monitoring records ──────────────────────────────────
create table counseling.credential_reminders (
  id uuid primary key default gen_random_uuid(),
  record_kind text not null check (record_kind in ('credential', 'insurance')),
  record_id uuid not null,
  user_id uuid not null references public.profiles (id) on delete cascade,
  expires_on date not null,
  days_before integer not null,
  created_at timestamptz not null default now(),
  unique (record_kind, record_id, expires_on, days_before)
);
create table counseling.compliance_alerts (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('credential_lapsed', 'insurance_lapsed')),
  record_id uuid not null,
  user_id uuid not null references public.profiles (id) on delete cascade,
  message text not null,
  created_at timestamptz not null default now(),
  resolved_by uuid references public.profiles (id),
  resolved_at timestamptz,
  unique (kind, record_id)
);

-- ─── Applications: services, jurisdictions, drafts ──────────────────
alter table counseling.applications
  add column if not exists service_codes text[] not null default '{}',
  add column if not exists practice_jurisdiction text check (practice_jurisdiction ~ '^[A-Z]{2}(-[A-Z0-9]{1,3})?$'),
  add column if not exists client_jurisdictions text[] not null default '{}',
  add column if not exists submitted_at timestamptz;
alter table counseling.applications drop constraint if exists applications_status_check;
alter table counseling.applications add constraint applications_status_check
  check (status in ('draft', 'submitted', 'in_review', 'approved', 'rejected', 'more_info'));

alter table counseling.counselors add column if not exists practice_jurisdiction text check (practice_jurisdiction ~ '^[A-Z]{2}(-[A-Z0-9]{1,3})?$');
alter table counseling.clients add column if not exists jurisdiction text check (jurisdiction ~ '^[A-Z]{2}(-[A-Z0-9]{1,3})?$');
alter table counseling.appointments add column if not exists client_jurisdiction text check (client_jurisdiction ~ '^[A-Z]{2}(-[A-Z0-9]{1,3})?$');

-- ─── Rule resolution ────────────────────────────────────────────────
-- One jurisdiction at a time. Unknown service, unknown jurisdiction, no active rules, no matching rule or an ambiguous
-- tie between different requirements all resolve to 'review'. Mirrored in src/lib/credential-rules.ts (unit tested).
create or replace function counseling.resolve_credential_requirement(p_profession text, p_service text, p_jurisdiction text)
returns table (requirement text, credential_kinds text[], requires_insurance boolean, rule_id uuid, legal_review_status text, reason text)
language plpgsql stable security definer set search_path = public, counseling as $$
declare
  v uuid;
  country text := split_part(coalesce(p_jurisdiction, ''), '-', 1);
  top integer;
  variants integer;
begin
  if p_service is null or not exists (select 1 from counseling.service_catalog s where s.code = p_service and s.active) then
    return query select 'review'::text, '{}'::text[], false, null::uuid, null::text, 'unknown_service'::text; return;
  end if;
  if p_jurisdiction is null or not exists (select 1 from counseling.jurisdictions j where j.code = p_jurisdiction and j.active) then
    return query select 'review'::text, '{}'::text[], false, null::uuid, null::text, 'unknown_jurisdiction'::text; return;
  end if;
  select id into v from counseling.credential_rule_versions where status = 'active';
  if v is null then
    return query select 'review'::text, '{}'::text[], false, null::uuid, null::text, 'no_active_rules'::text; return;
  end if;
  select max(x.score), count(distinct (x.requirement, x.credential_kinds, x.requires_insurance)) filter (where x.score = x.top)
    into top, variants
  from (
    select r.requirement, r.credential_kinds, r.requires_insurance, sc.score, max(sc.score) over () as top
    from counseling.credential_rules r
    cross join lateral (select (case when r.profession = p_profession then 1 else 0 end)
                             + (case when r.jurisdiction = p_jurisdiction then 4 when r.jurisdiction = country then 2 else 0 end) as score) sc
    where r.version_id = v and r.service_code = p_service and r.profession in (p_profession, '*')
      and r.jurisdiction in (p_jurisdiction, country, '*')
  ) x;
  if top is null then
    return query select 'review'::text, '{}'::text[], false, null::uuid, null::text, 'no_rule'::text; return;
  end if;
  if variants > 1 then
    return query select 'review'::text, '{}'::text[], false, null::uuid, null::text, 'ambiguous'::text; return;
  end if;
  return query
    select r.requirement, r.credential_kinds, r.requires_insurance, r.id, r.legal_review_status,
           case when r.requirement = 'review' then 'rule_requires_review' else 'rule' end
    from counseling.credential_rules r
    where r.version_id = v and r.service_code = p_service and r.profession in (p_profession, '*')
      and r.jurisdiction in (p_jurisdiction, country, '*')
      and (case when r.profession = p_profession then 1 else 0 end)
        + (case when r.jurisdiction = p_jurisdiction then 4 when r.jurisdiction = country then 2 else 0 end) = top
    order by r.id limit 1;
end $$;

-- Null when this provider meets the requirement for (service, jurisdiction); otherwise a reason code.
create or replace function counseling.credential_gap(p_user uuid, p_profession text, p_service text, p_jurisdiction text)
returns text language plpgsql stable security definer set search_path = public, counseling as $$
declare
  r record;
  req text;
  kinds text[];
  ins boolean;
begin
  select * into r from counseling.resolve_credential_requirement(p_profession, p_service, p_jurisdiction);
  req := r.requirement; kinds := r.credential_kinds; ins := r.requires_insurance;
  if req = 'review' then
    -- Only a review the owner closed after administrative AND legal review can settle an uncertain combination.
    select cr.outcome, cr.credential_kinds, cr.requires_insurance into req, kinds, ins
    from counseling.credential_reviews cr
    where cr.provider_id = p_user and cr.service_code = p_service and cr.jurisdiction = p_jurisdiction and cr.status = 'approved'
      and r.reason not in ('unknown_service', 'unknown_jurisdiction')
    order by cr.decided_at desc limit 1;
    if not found then return 'CREDENTIAL_REVIEW_REQUIRED'; end if;
  end if;
  if req in ('licensed', 'conditional') then
    if not exists (select 1 from counseling.provider_credentials c
                   where c.user_id = p_user and c.kind = any (kinds) and c.status not in ('rejected', 'revoked')
                     and (c.jurisdiction = p_jurisdiction or (req = 'conditional' and c.jurisdiction is null))) then
      return 'CREDENTIAL_MISSING';
    end if;
    if not exists (select 1 from counseling.provider_credentials c
                   where c.user_id = p_user and c.kind = any (kinds) and c.status = 'verified'
                     and (c.expires_on is null or c.expires_on >= current_date)
                     and (c.jurisdiction = p_jurisdiction or (req = 'conditional' and c.jurisdiction is null))) then
      if exists (select 1 from counseling.provider_credentials c
                 where c.user_id = p_user and c.kind = any (kinds) and c.status in ('verified', 'expired') and c.expires_on < current_date
                   and (c.jurisdiction = p_jurisdiction or (req = 'conditional' and c.jurisdiction is null))) then
        return 'CREDENTIAL_EXPIRED';
      end if;
      return 'CREDENTIAL_UNVERIFIED';
    end if;
  end if;
  if ins then
    if not exists (select 1 from counseling.provider_insurance i where i.user_id = p_user and i.status not in ('rejected', 'revoked')) then
      return 'INSURANCE_MISSING';
    end if;
    if not exists (select 1 from counseling.provider_insurance i where i.user_id = p_user and i.status = 'verified' and i.expires_on >= current_date) then
      if exists (select 1 from counseling.provider_insurance i where i.user_id = p_user and i.status in ('verified', 'expired') and i.expires_on < current_date) then
        return 'INSURANCE_EXPIRED';
      end if;
      return 'INSURANCE_UNVERIFIED';
    end if;
  end if;
  return null;
end $$;
revoke all on function counseling.resolve_credential_requirement(text, text, text), counseling.credential_gap(uuid, text, text, text) from public, anon, authenticated;

-- Owner Portal / provider helper: requirement for each requested combination (no other provider's data).
create or replace function public.credential_requirements(p_profession text, p_services text[], p_jurisdictions text[])
returns table (service_code text, jurisdiction text, requirement text, credential_kinds text[], requires_insurance boolean, legal_review_status text, reason text)
language sql stable security definer set search_path = public, counseling as $$
  select s, j, r.requirement, r.credential_kinds, r.requires_insurance, r.legal_review_status, r.reason
  from unnest(coalesce(p_services, '{}')) s, unnest(coalesce(p_jurisdictions, '{}')) j,
       lateral counseling.resolve_credential_requirement(p_profession, s, j) r
  where auth.uid() is not null and cardinality(p_services) <= 40 and cardinality(p_jurisdictions) <= 60;
$$;
revoke all on function public.credential_requirements(text, text[], text[]) from public, anon;
grant execute on function public.credential_requirements(text, text[], text[]) to authenticated, service_role;

-- ─── Signed agreements before submission ────────────────────────────
-- Every required document must have a version in effect AND an acceptance of exactly that version by this person.
-- While the agreements are drafts (not in effect), nobody can submit: professional enrollment stays restricted.
create or replace function counseling.provider_agreements_signed(p_user uuid)
returns boolean language sql stable security definer set search_path = public, counseling as $$
  select exists (select 1 from counseling.required_provider_agreements)
     and not exists (
       select 1 from counseling.required_provider_agreements r
       cross join lateral public.legal_version_in_effect(r.document_slug) v
       where v.id is null
          or not exists (select 1 from public.legal_acceptances a where a.user_id = p_user and a.version_id = v.id));
$$;
revoke all on function counseling.provider_agreements_signed(uuid) from public, anon, authenticated;

create or replace function public.my_provider_agreements_signed()
returns boolean language sql stable security definer set search_path = public, counseling as $$
  select auth.uid() is not null and counseling.provider_agreements_signed(auth.uid());
$$;
revoke all on function public.my_provider_agreements_signed() from public, anon;
grant execute on function public.my_provider_agreements_signed() to authenticated;

-- Applicants: own drafts only, never review fields; submission requires signed agreements and known services.
create or replace function counseling.guard_application_submission()
returns trigger language plpgsql security definer set search_path = public, counseling as $$
declare
  reviewer boolean := public.has_staff_role(array['owner','admin']::public.staff_role[]);
  applicant boolean := new.user_id = auth.uid();
  s text;
  j text;
begin
  if auth.uid() is null then return new; end if;
  if not applicant and not reviewer then raise exception 'Not permitted'; end if;
  if applicant then
    if tg_op = 'INSERT' then
      if new.status not in ('draft', 'submitted') then raise exception 'A new application starts as a draft or a submission'; end if;
      if new.identity_checked or new.license_verified or new.disciplinary_check_clear or new.insurance_confirmed or new.references_checked
         or new.license_lookup_url is not null or new.reviewer_id is not null or new.reviewed_at is not null or new.reviewer_notes is not null then
        raise exception 'Only an independent reviewer records verification';
      end if;
    else
      if new.user_id is distinct from old.user_id
         or new.identity_checked is distinct from old.identity_checked or new.license_verified is distinct from old.license_verified
         or new.disciplinary_check_clear is distinct from old.disciplinary_check_clear or new.insurance_confirmed is distinct from old.insurance_confirmed
         or new.references_checked is distinct from old.references_checked or new.license_lookup_url is distinct from old.license_lookup_url
         or new.reviewer_id is distinct from old.reviewer_id or new.reviewed_at is distinct from old.reviewed_at
         or new.reviewer_notes is distinct from old.reviewer_notes then
        raise exception 'Only an independent reviewer records verification';
      end if;
      if old.status not in ('draft', 'more_info') or new.status not in ('draft', 'submitted') then
        raise exception 'A submitted application changes only through review';
      end if;
    end if;
  end if;
  if new.status = 'submitted' and (tg_op = 'INSERT' or old.status is distinct from 'submitted') and applicant then
    if not counseling.provider_agreements_signed(new.user_id) then
      raise exception 'AGREEMENTS_REQUIRED: sign every required professional agreement before submitting';
    end if;
    foreach s in array new.service_codes loop
      if not exists (select 1 from counseling.service_catalog c where c.code = s and c.active) then raise exception 'Unknown service: %', s; end if;
    end loop;
    foreach j in array new.client_jurisdictions loop
      if j !~ '^[A-Z]{2}(-[A-Z0-9]{1,3})?$' then raise exception 'Unknown jurisdiction: %', j; end if;
    end loop;
    new.submitted_at := now();
  end if;
  return new;
end $$;
create trigger guard_submission before insert or update on counseling.applications for each row execute function counseling.guard_application_submission();

-- Applicants may edit their own draft (or answer a request for more information) and submit it.
create policy "applicant edits own draft" on counseling.applications for update
  using (user_id = auth.uid() and status in ('draft', 'more_info'))
  with check (user_id = auth.uid() and status in ('draft', 'submitted'));

-- Uncertain combinations on a submitted application go to the administrative + legal review queue.
create or replace function counseling.queue_credential_reviews()
returns trigger language plpgsql security definer set search_path = public, counseling as $$
declare s text; j text; r record;
begin
  if new.status <> 'submitted' or (tg_op = 'UPDATE' and old.status = 'submitted') then return null; end if;
  perform set_config('counseling.queue_reviews', 'on', true);
  foreach s in array new.service_codes loop
    foreach j in array array_remove(array(select distinct x from unnest(array_append(new.client_jurisdictions, new.practice_jurisdiction)) x), null) loop
      select * into r from counseling.resolve_credential_requirement(new.professional_type::text, s, j);
      if r.requirement = 'review' then
        insert into counseling.credential_reviews (provider_id, application_id, profession, service_code, jurisdiction, reason)
        select new.user_id, new.id, new.professional_type::text, s, j, r.reason
        where exists (select 1 from counseling.service_catalog c where c.code = s)
        on conflict do nothing;
      end if;
    end loop;
  end loop;
  perform set_config('counseling.queue_reviews', 'off', true);
  return null;
end $$;
create trigger queue_credential_reviews after insert or update of status on counseling.applications for each row execute function counseling.queue_credential_reviews();

-- ─── Approval guard, extended ───────────────────────────────────────
create or replace function counseling.guard_application_approval()
returns trigger language plpgsql security definer set search_path = public, counseling as $$
declare s text; j text; gap text;
begin
  if new.status = 'approved' and old.status is distinct from 'approved' then
    if not new.identity_checked then
      raise exception 'Confirm the applicant''s identity before approval';
    end if;
    if new.professional_type = 'licensed_clinical'
       and not (new.license_verified and new.disciplinary_check_clear and coalesce(new.license_lookup_url, '') <> '') then
      raise exception 'Verify the license with the issuing board (record the lookup) and check disciplinary history before approval';
    end if;
    -- Directive 53: independent, complete review.
    if auth.uid() is not null and auth.uid() = new.user_id then raise exception 'A provider cannot approve their own application before approval'; end if;
    if old.status = 'draft' then raise exception 'A draft cannot be approved: it must be submitted with signed agreements before approval'; end if;
    if exists (select 1 from counseling.credential_reviews r where r.application_id = new.id and r.status in ('pending_admin_review', 'pending_legal_review')) then
      raise exception 'Finish the administrative and legal review items before approval';
    end if;
    foreach s in array new.service_codes loop
      foreach j in array array_remove(array(select distinct x from unnest(array_append(new.client_jurisdictions, new.practice_jurisdiction)) x), null) loop
        gap := counseling.credential_gap(new.user_id, new.professional_type::text, s, j);
        if gap is not null then
          raise exception 'Credential requirements are not met for % in % (%) before approval', s, j, gap;
        end if;
      end loop;
    end loop;
  end if;
  return new;
end;
$$;

-- ─── Activation only after administrative approval ──────────────────
-- A provider is verified or listed only with an approved application. Providers never change their own verification,
-- profession or practice jurisdiction (those decide which rules apply).
create or replace function counseling.guard_counselor_activation()
returns trigger language plpgsql security definer set search_path = public, counseling as $$
declare reviewer boolean := public.has_staff_role(array['owner','admin']::public.staff_role[]);
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'UPDATE' and not reviewer
     and (new.professional_type is distinct from old.professional_type or new.practice_jurisdiction is distinct from old.practice_jurisdiction) then
    raise exception 'Only the platform can change a provider''s profession or practice jurisdiction';
  end if;
  if ((new.is_verified and (tg_op = 'INSERT' or not old.is_verified)) or (new.is_listed and (tg_op = 'INSERT' or not old.is_listed)))
     and not exists (select 1 from counseling.applications a where a.user_id = new.user_id and a.status = 'approved') then
    raise exception 'A provider is activated only after administrative approval of their application';
  end if;
  return new;
end $$;
create trigger guard_activation before insert or update on counseling.counselors for each row execute function counseling.guard_counselor_activation();

-- ─── Booking: credential checks in the database path ────────────────
-- Runs for every appointment written through the API (members, counselors, the service role) as a constraint after
-- row-level security has accepted the row. Only database maintenance (no API role, no signed-in user) is exempt.
create or replace function counseling.fill_client_jurisdiction()
returns trigger language plpgsql security definer set search_path = public, counseling as $$
begin
  new.client_jurisdiction := coalesce(new.client_jurisdiction, (select cl.jurisdiction from counseling.clients cl where cl.user_id = new.client_id));
  return new;
end $$;
create trigger fill_client_jurisdiction before insert on counseling.appointments for each row execute function counseling.fill_client_jurisdiction();

create or replace function counseling.require_provider_credentials()
returns trigger language plpgsql security definer set search_path = public, counseling as $$
declare
  f counseling.fees;
  c counseling.counselors;
  j text;
  gap text;
begin
  if auth.uid() is null and coalesce(current_setting('role', true), 'none') not in ('authenticated', 'anon', 'service_role') then return null; end if;
  select * into f from counseling.fees where id = new.fee_id;
  if not found then raise exception 'CREDENTIAL_REVIEW_REQUIRED: the service for this appointment is unknown'; end if;
  select * into c from counseling.counselors where user_id = new.counselor_id;
  if new.client_jurisdiction is null then raise exception 'CLIENT_JURISDICTION_REQUIRED'; end if;
  foreach j in array array_remove(array(select distinct x from unnest(array[new.client_jurisdiction, c.practice_jurisdiction]) x), null) loop
    gap := counseling.credential_gap(new.counselor_id, c.professional_type::text, f.service, j);
    if gap is not null then raise exception '%', gap; end if;
  end loop;
  return null;
end $$;
create constraint trigger require_provider_credentials after insert on counseling.appointments
  for each row execute function counseling.require_provider_credentials();

-- The request function now takes the client's location for the session (the jurisdiction whose rules apply).
drop function if exists public.counseling_request_appointment(uuid, uuid, timestamptz, text, text);
create or replace function public.counseling_request_appointment(p_counselor uuid, p_fee uuid, p_starts timestamptz, p_format text, p_name text, p_jurisdiction text default null)
returns uuid language plpgsql security definer set search_path = public, counseling as $$
declare
  me uuid := auth.uid();
  st text;
  c counseling.counselors;
  f counseling.fees;
  nm text := left(trim(coalesce(p_name, '')), 80);
  jur text := nullif(upper(trim(coalesce(p_jurisdiction, ''))), '');
  new_id uuid;
begin
  if me is null then raise exception 'NOT_SIGNED_IN'; end if;
  st := public.counseling_booking_status(p_counselor);
  if st = 'not_open' then raise exception 'BOOKING_NOT_OPEN'; end if;
  if st = 'fictional_only' then raise exception 'FICTIONAL_ONLY'; end if;
  if me = p_counselor then raise exception 'NOT_PERMITTED'; end if;
  select * into c from counseling.counselors where user_id = p_counselor and is_verified and is_listed;
  if not found then raise exception 'COUNSELOR_UNAVAILABLE'; end if;
  select * into f from counseling.fees where id = p_fee and counselor_id = p_counselor;
  if not found then raise exception 'FEE_REQUIRED'; end if;
  if p_format not in ('video', 'phone', 'in_person') then raise exception 'FORMAT_UNAVAILABLE'; end if;
  if (p_format = 'in_person' and not (c.offers_in_person and f.format in ('in_person', 'any')))
     or (p_format <> 'in_person' and not (c.offers_virtual and f.format in ('virtual', 'any'))) then
    raise exception 'FORMAT_UNAVAILABLE';
  end if;
  if char_length(nm) < 1 then raise exception 'NAME_REQUIRED'; end if;
  if jur is not null and jur !~ '^[A-Z]{2}(-[A-Z0-9]{1,3})?$' then raise exception 'CLIENT_JURISDICTION_REQUIRED'; end if;
  if not exists (select 1 from public.counseling_open_slots(p_counselor, f.duration_minutes, 60) s where s.starts_at = p_starts) then
    raise exception 'SLOT_UNAVAILABLE';
  end if;
  insert into counseling.clients (user_id, preferred_name, jurisdiction) values (me, nm, jur)
    on conflict (user_id) do update set preferred_name = excluded.preferred_name, jurisdiction = coalesce(excluded.jurisdiction, counseling.clients.jurisdiction);
  insert into counseling.appointments (counselor_id, client_id, starts_at, ends_at, format, status, fee_id, quoted_fee_cents, client_jurisdiction)
    values (p_counselor, me, p_starts, p_starts + make_interval(mins => f.duration_minutes), p_format, 'requested', f.id, f.fee_cents, jur)
    returning id into new_id;
  insert into public.member_notices (user_id, kind, title, body, href, ref_id)
    values (p_counselor, 'system', 'New appointment request', 'A member has requested a time with you. Review it in My Counseling Practice.', '/app/wellness/practice', new_id)
    on conflict do nothing;
  return new_id;
end $$;
revoke all on function public.counseling_request_appointment(uuid, uuid, timestamptz, text, text, text) from public, anon;
grant execute on function public.counseling_request_appointment(uuid, uuid, timestamptz, text, text, text) to authenticated, service_role;

-- ─── Expiration monitoring (scheduled daily by netlify/functions/credentials-dispatch.mts) ─
create or replace function public.credential_expiry_tick()
returns jsonb language plpgsql security definer set search_path = public, counseling as $$
declare
  lapsed_c integer; lapsed_i integer; reminders integer;
  days integer[] := (select reminder_days from counseling.compliance_settings where id);
begin
  with x as (
    update counseling.provider_credentials set status = 'expired' where status = 'verified' and expires_on < current_date returning id, user_id, credential_type
  ), a as (
    insert into counseling.compliance_alerts (kind, record_id, user_id, message)
    select 'credential_lapsed', x.id, x.user_id, 'A verified ' || left(x.credential_type, 80) || ' has expired; affected regulated bookings are blocked until a renewed credential is verified.' from x
    on conflict do nothing returning user_id, record_id
  ), n as (
    insert into public.member_notices (user_id, kind, title, body, href, ref_id)
    select a.user_id, 'system', 'A credential has expired', 'Bookings that require it are paused. Add your renewed credential for verification.', '/app/wellness/practice/credentials', a.record_id from a
    on conflict (user_id, kind, ref_id) do update set title = excluded.title, body = excluded.body, created_at = now(), read_at = null
    returning 1
  ) select count(*) into lapsed_c from x;
  with x as (
    update counseling.provider_insurance set status = 'expired' where status = 'verified' and expires_on < current_date returning id, user_id, carrier
  ), a as (
    insert into counseling.compliance_alerts (kind, record_id, user_id, message)
    select 'insurance_lapsed', x.id, x.user_id, 'Liability insurance with ' || left(x.carrier, 80) || ' has expired; services that require insurance are blocked.' from x
    on conflict do nothing returning user_id, record_id
  ), n as (
    insert into public.member_notices (user_id, kind, title, body, href, ref_id)
    select a.user_id, 'system', 'Your liability insurance has expired', 'Bookings that require insurance are paused. Add your renewed policy for verification.', '/app/wellness/practice/credentials', a.record_id from a
    on conflict (user_id, kind, ref_id) do update set title = excluded.title, body = excluded.body, created_at = now(), read_at = null
    returning 1
  ) select count(*) into lapsed_i from x;
  with due as (
    select 'credential'::text as k, c.id, c.user_id, c.expires_on, d from counseling.provider_credentials c, unnest(days) d
    where c.status = 'verified' and c.expires_on between current_date and current_date + d
    union all
    select 'insurance', i.id, i.user_id, i.expires_on, d from counseling.provider_insurance i, unnest(days) d
    where i.status = 'verified' and i.expires_on between current_date and current_date + d
  ), r as (
    insert into counseling.credential_reminders (record_kind, record_id, user_id, expires_on, days_before)
    select k, id, user_id, expires_on, d from due on conflict do nothing returning record_kind, record_id, user_id, expires_on
  ), n as (
    insert into public.member_notices (user_id, kind, title, body, href, ref_id)
    select distinct on (r.record_id) r.user_id, 'system',
           case r.record_kind when 'insurance' then 'Your liability insurance expires soon' else 'A credential expires soon' end,
           'It expires ' || to_char(r.expires_on, 'FMMonth FMDD, YYYY') || '. Add the renewal for verification so your bookings are not paused.',
           '/app/wellness/practice/credentials', r.record_id
    from r
    on conflict (user_id, kind, ref_id) do update set title = excluded.title, body = excluded.body, created_at = now(), read_at = null
    returning 1
  ) select count(*) into reminders from r;
  return jsonb_build_object('credentials_lapsed', lapsed_c, 'insurance_lapsed', lapsed_i, 'reminders', reminders);
end $$;
revoke all on function public.credential_expiry_tick() from public, anon, authenticated;
grant execute on function public.credential_expiry_tick() to service_role;

-- ─── Rules registry editing (owner only) ────────────────────────────
create or replace function public.credential_rules_new_draft(p_notes text default null)
returns uuid language plpgsql security definer set search_path = public, counseling as $$
declare src uuid; nid uuid;
begin
  if not public.is_owner() then raise exception 'Only the owner edits the credential rules registry'; end if;
  if exists (select 1 from counseling.credential_rule_versions where status = 'draft') then
    raise exception 'A draft version is already open; activate or discard it first';
  end if;
  select id into src from counseling.credential_rule_versions where status = 'active';
  insert into counseling.credential_rule_versions (version, status, notes, created_by)
    values ((select coalesce(max(version), 0) + 1 from counseling.credential_rule_versions), 'draft', left(p_notes, 2000), auth.uid())
    returning id into nid;
  insert into counseling.credential_rules (version_id, profession, service_code, jurisdiction, requirement, credential_kinds, requires_insurance,
                                           legal_review_status, legal_reviewed_by_name, legal_reviewed_at, source_note)
  select nid, profession, service_code, jurisdiction, requirement, credential_kinds, requires_insurance,
         legal_review_status, legal_reviewed_by_name, legal_reviewed_at, source_note
  from counseling.credential_rules where version_id = src;
  return nid;
end $$;

create or replace function public.credential_rules_activate(p_version uuid)
returns void language plpgsql security definer set search_path = public, counseling as $$
begin
  if not public.is_owner() then raise exception 'Only the owner edits the credential rules registry'; end if;
  if not exists (select 1 from counseling.credential_rule_versions where id = p_version and status = 'draft') then raise exception 'Only a draft version can be activated'; end if;
  update counseling.credential_rule_versions set status = 'retired', retired_at = now() where status = 'active';
  update counseling.credential_rule_versions set status = 'active', activated_by = auth.uid(), activated_at = now() where id = p_version;
end $$;

create or replace function public.credential_rules_discard_draft(p_version uuid)
returns void language plpgsql security definer set search_path = public, counseling as $$
begin
  if not public.is_owner() then raise exception 'Only the owner edits the credential rules registry'; end if;
  delete from counseling.credential_rule_versions where id = p_version and status = 'draft';
end $$;
revoke all on function public.credential_rules_new_draft(text), public.credential_rules_activate(uuid), public.credential_rules_discard_draft(uuid) from public, anon;
grant execute on function public.credential_rules_new_draft(text), public.credential_rules_activate(uuid), public.credential_rules_discard_draft(uuid) to authenticated;

-- ─── Provider marks (separate from the Identity Verified checkmark) ─
-- license_verified: a verified, unexpired license. credential_verified: a verified, unexpired certification,
-- registration or degree. experience_reviewed: an approved application reviewed on experience (not a license).
create or replace function public.provider_marks(p_ids uuid[])
returns table (user_id uuid, license_verified boolean, credential_verified boolean, experience_reviewed boolean)
language sql stable security definer set search_path = public, counseling as $$
  select c.user_id,
    exists (select 1 from counseling.provider_credentials x where x.user_id = c.user_id and x.kind = 'license' and x.status = 'verified' and x.expires_on >= current_date),
    exists (select 1 from counseling.provider_credentials x where x.user_id = c.user_id and x.kind in ('certification', 'registration', 'degree') and x.status = 'verified'
            and (x.expires_on is null or x.expires_on >= current_date)),
    exists (select 1 from counseling.applications a where a.user_id = c.user_id and a.status = 'approved' and a.professional_type <> 'licensed_clinical')
  from counseling.counselors c
  where c.user_id = any (p_ids[1:200]) and auth.uid() is not null
    and ((c.is_verified and c.is_listed) or c.user_id = auth.uid() or public.has_staff_role(array['owner','admin']::public.staff_role[]));
$$;
revoke all on function public.provider_marks(uuid[]) from public, anon;
grant execute on function public.provider_marks(uuid[]) to authenticated;

-- ─── Row-level security ─────────────────────────────────────────────
alter table counseling.jurisdictions enable row level security;
alter table counseling.service_catalog enable row level security;
alter table counseling.credential_rule_versions enable row level security;
alter table counseling.credential_rules enable row level security;
alter table counseling.required_provider_agreements enable row level security;
alter table counseling.compliance_settings enable row level security;
alter table counseling.provider_credentials enable row level security;
alter table counseling.provider_insurance enable row level security;
alter table counseling.credential_reviews enable row level security;
alter table counseling.credential_reminders enable row level security;
alter table counseling.compliance_alerts enable row level security;

-- Reference data: readable by signed-in people (Journey may explain requirements; it never approves anyone).
create policy "signed in read" on counseling.jurisdictions for select using (auth.uid() is not null);
create policy "owner edits" on counseling.jurisdictions for all using (public.is_owner()) with check (public.is_owner());
create policy "signed in read" on counseling.service_catalog for select using (auth.uid() is not null);
create policy "owner edits" on counseling.service_catalog for all using (public.is_owner()) with check (public.is_owner());
create policy "read active or staff" on counseling.credential_rule_versions for select
  using (status = 'active' and auth.uid() is not null or public.has_staff_role(array['owner','admin','executive']::public.staff_role[]));
create policy "read active or staff" on counseling.credential_rules for select
  using (public.has_staff_role(array['owner','admin','executive']::public.staff_role[])
         or (auth.uid() is not null and exists (select 1 from counseling.credential_rule_versions v where v.id = version_id and v.status = 'active')));
create policy "owner edits draft rules" on counseling.credential_rules for all using (public.is_owner()) with check (public.is_owner());
create policy "staff read" on counseling.required_provider_agreements for select using (auth.uid() is not null);
create policy "owner edits" on counseling.required_provider_agreements for all using (public.is_owner()) with check (public.is_owner());
create policy "staff read" on counseling.compliance_settings for select using (public.has_staff_role(array['owner','admin','executive']::public.staff_role[]));
create policy "owner edits" on counseling.compliance_settings for update using (public.is_owner()) with check (public.is_owner());

create policy "own or reviewers read" on counseling.provider_credentials for select
  using (user_id = auth.uid() or public.has_staff_role(array['owner','admin']::public.staff_role[]));
create policy "provider adds own" on counseling.provider_credentials for insert with check (user_id = auth.uid());
create policy "provider edits own or reviewers" on counseling.provider_credentials for update
  using (user_id = auth.uid() or public.has_staff_role(array['owner','admin']::public.staff_role[]))
  with check (user_id = auth.uid() or public.has_staff_role(array['owner','admin']::public.staff_role[]));
create policy "own or reviewers read" on counseling.provider_insurance for select
  using (user_id = auth.uid() or public.has_staff_role(array['owner','admin']::public.staff_role[]));
create policy "provider adds own" on counseling.provider_insurance for insert with check (user_id = auth.uid());
create policy "provider edits own or reviewers" on counseling.provider_insurance for update
  using (user_id = auth.uid() or public.has_staff_role(array['owner','admin']::public.staff_role[]))
  with check (user_id = auth.uid() or public.has_staff_role(array['owner','admin']::public.staff_role[]));

create policy "own or reviewers read" on counseling.credential_reviews for select
  using (provider_id = auth.uid() or public.has_staff_role(array['owner','admin']::public.staff_role[]));
create policy "reviewers write" on counseling.credential_reviews for insert with check (public.has_staff_role(array['owner','admin']::public.staff_role[]));
create policy "reviewers update" on counseling.credential_reviews for update
  using (public.has_staff_role(array['owner','admin']::public.staff_role[])) with check (public.has_staff_role(array['owner','admin']::public.staff_role[]));
create policy "own or reviewers read" on counseling.credential_reminders for select
  using (user_id = auth.uid() or public.has_staff_role(array['owner','admin']::public.staff_role[]));
create policy "reviewers read" on counseling.compliance_alerts for select using (public.has_staff_role(array['owner','admin']::public.staff_role[]));
create policy "reviewers resolve" on counseling.compliance_alerts for update
  using (public.has_staff_role(array['owner','admin']::public.staff_role[])) with check (public.has_staff_role(array['owner','admin']::public.staff_role[]));

grant select on counseling.jurisdictions, counseling.service_catalog, counseling.credential_rule_versions, counseling.credential_rules,
  counseling.required_provider_agreements, counseling.compliance_settings, counseling.credential_reminders to authenticated;
grant insert, update, delete on counseling.jurisdictions, counseling.service_catalog, counseling.credential_rules, counseling.required_provider_agreements to authenticated;
grant update on counseling.compliance_settings to authenticated;
grant select, insert, update on counseling.provider_credentials, counseling.provider_insurance, counseling.credential_reviews to authenticated;
grant select, update on counseling.compliance_alerts to authenticated;
grant all on counseling.jurisdictions, counseling.service_catalog, counseling.credential_rule_versions, counseling.credential_rules,
  counseling.required_provider_agreements, counseling.compliance_settings, counseling.provider_credentials, counseling.provider_insurance,
  counseling.credential_reviews, counseling.credential_reminders, counseling.compliance_alerts to service_role;

-- ─── Secure credential storage (private bucket, restricted) ─────────
-- Uploads only into the uploader's own folder, only document/image types, and only while credential_uploads_open is on
-- (test accounts may exercise it while it is off). Owners/admins and the uploader read; no one else. No update or
-- delete policy: documents are retained under the retention policy pending founder/legal approval. Reviewers use
-- short-lived signed URLs (src/app/actions/compliance.ts); the bucket is never public.
update storage.buckets set public = false where id = 'credentials';
do $$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'storage' and table_name = 'buckets' and column_name = 'file_size_limit') then
    execute $q$update storage.buckets set file_size_limit = 10485760,
      allowed_mime_types = array['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/heic'] where id = 'credentials'$q$;
  end if;
end $$;
drop policy if exists "applicant uploads own credentials" on storage.objects;
drop policy if exists "applicant and admins read credentials" on storage.objects;
create policy "provider uploads own credentials when open" on storage.objects for insert to authenticated
  with check (bucket_id = 'credentials'
              and (storage.foldername(name))[1] = auth.uid()::text
              and lower(name) ~ '\.(pdf|png|jpe?g|webp|heic)$'
              and char_length(name) <= 300
              and (public.setting_enabled('credential_uploads_open')
                   or exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_test)));
create policy "provider and reviewers read credentials" on storage.objects for select to authenticated
  using (bucket_id = 'credentials'
         and ((storage.foldername(name))[1] = auth.uid()::text
              or public.has_staff_role(array['owner','admin']::public.staff_role[])));

-- ─── Development tracker ────────────────────────────────────────────
insert into public.dev_tracker (key, area, title, detail, status, next_step, sort_order, designed, built, tests_passed, merged, deployed, operational, awaiting) values
  ('d53-credential-rules', 'Professionals', 'Professional Credential Intelligence: versioned rules registry',
   'Owner-editable, versioned rules keyed on stable service codes, profession and jurisdiction; licensed, conditional and experience-based; unknown or ambiguous combinations go to administrative and legal review. Seeded rules all need legal review.',
   'awaiting_legal', 'Qualified legal review of every rule by jurisdiction; founder approval of the service catalog.', 536, true, true, true, false, false, false, 'legal'),
  ('d53-credential-verification', 'Professionals', 'Multiple credentials, insurance, independent verification and approval before activation',
   'Licenses, certifications and insurance per provider with jurisdiction, issuer, number and dates; only an independent owner/admin verifies with method and lookup reference; signed agreements before submission; approval before activation (tested in v71).',
   'awaiting_owner_approval', 'Founder: publish the professional agreements after legal review; approve the Credential Accuracy Declaration and Scope of Practice documents.', 537, true, true, true, false, false, false, 'owner'),
  ('d53-credential-monitoring', 'Professionals', 'Expiration monitoring, booking restrictions and restricted secure uploads',
   'Daily check marks lapsed licenses and insurance, queues 60/30/7-day reminders (timing pending approval) and owner alerts; bookings refused for missing, expired, unverified or unknown requirements; uploads behind credential_uploads_open (off).',
   'awaiting_owner_approval', 'Founder: approve reminder timing, secure storage, retention and malware scanning before turning on credential uploads.', 538, true, true, true, false, false, false, 'owner')
on conflict (key) do nothing;
