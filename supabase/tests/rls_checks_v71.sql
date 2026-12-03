-- Directive 53 §5: Professional Credential Intelligence. Rules registry, independent verification, signed agreements
-- before submission, approval before activation, expiry monitoring, booking restrictions and restricted uploads.
reset role;
reset request.jwt.claim.sub;
insert into public.test_signups (email) select 'v71-' || n || '@example.com' from generate_series(1, 8) n;
insert into auth.users (id, email, raw_user_meta_data)
  select ('00000000-0000-0000-0000-0000000071' || lpad(n::text, 2, '0'))::uuid, 'v71-' || n || '@example.com',
         jsonb_build_object('date_of_birth', '1975-01-01', 'display_name', 'V71 person ' || n)
  from generate_series(1, 8) n;
-- 01 licensed provider P, 02 coach Q, 03 owner, 04 admin, 05 client C, 06 real (non-test) provider R, 07 provider S, 08 client D.
update public.profiles set is_test = false where id = '00000000-0000-0000-0000-000000007106';
insert into public.staff_roles (user_id, role) values ('00000000-0000-0000-0000-000000007103', 'owner'), ('00000000-0000-0000-0000-000000007104', 'admin');
-- Mirror Supabase: signed-in API users reach storage objects; row-level security decides which.
grant usage on schema storage to authenticated;
grant select, insert on storage.objects to authenticated;

\echo 'v71-1) Launch switches and credential uploads stay off (expect f|f|f|f):'
select public.setting_enabled('counselor_applications_open'), public.setting_enabled('counseling_live'),
       public.setting_enabled('counseling_center_open'), public.setting_enabled('credential_uploads_open');

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000007105';
\echo 'v71-2) Requirements by profession, service code and jurisdiction; unknown service or jurisdiction goes to review (expect dietitian_services:US-NY:review, individual:US-NY:licensed:t, individual:ZZ-QQ:review, life_coaching:US-NY:experience_based:f, made_up:US-NY:review, tax_preparation:US-NY:conditional:f):'
select string_agg(service_code || ':' || jurisdiction || ':' || requirement || case when requirement = 'review' then '' else ':' || requires_insurance::text::char end, ', ' order by service_code, jurisdiction)
  from public.credential_requirements('licensed_clinical', '{individual,life_coaching,dietitian_services,tax_preparation,made_up}', '{US-NY,ZZ-QQ}')
 where jurisdiction = 'US-NY' or service_code = 'individual';
\echo 'v71-3) Every seeded rule is marked as needing legal review (expect 0):'
select count(*) from counseling.credential_rules where legal_review_status <> 'needs_legal_review';
\echo 'v71-4) A coach title does not avoid the clinical requirement (expect licensed):'
select requirement from public.credential_requirements('coach', '{individual}', '{US-NY}');

set request.jwt.claim.sub = '00000000-0000-0000-0000-000000007103';
\echo 'v71-5) Renaming a service keeps its check; its code cannot change (expect licensed, then error):'
update counseling.service_catalog set name = 'Wellness chat' where code = 'individual';
select requirement from public.credential_requirements('licensed_clinical', '{individual}', '{US-NY}');
update counseling.service_catalog set code = 'wellness_chat' where code = 'individual';
\echo 'v71-6) The active rule version is frozen; a new draft version is edited and activated (expect error, then 1, review|experience_based, 2:retired:active):'
update counseling.credential_rules set requirement = 'experience_based' where service_code = 'individual';
select public.credential_rules_new_draft('v71 test draft') as draft_id \gset
insert into counseling.credential_rules (version_id, profession, service_code, jurisdiction, requirement, source_note)
  values (:'draft_id', '*', 'life_coaching', 'US-CA', 'review', 'v71: route to review in one state');
select count(*) from (select public.credential_rules_activate(:'draft_id')) x;
select (select requirement from public.credential_requirements('coach', '{life_coaching}', '{US-CA}')) || '|' ||
       (select requirement from public.credential_requirements('coach', '{life_coaching}', '{US-NY}'));
select count(*) || ':' || string_agg(status, ':' order by version) from counseling.credential_rule_versions;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000007105';
\echo 'v71-7) A member cannot edit the rules registry or rename a service (expect error, 0):'
select public.credential_rules_new_draft('member attempt');
with u as (update counseling.service_catalog set name = 'Anything' where code = 'individual' returning 1) select count(*) from u;

set request.jwt.claim.sub = '00000000-0000-0000-0000-000000007101';
\echo 'v71-8) A provider cannot self-verify a credential (expect error, then submitted, then two errors):'
insert into counseling.provider_credentials (user_id, kind, credential_type, jurisdiction, credential_number, expires_on, status)
  values (auth.uid(), 'license', 'LMHC', 'US-NY', 'NY-1', current_date + 400, 'verified');
insert into counseling.provider_credentials (id, user_id, kind, credential_type, issuer, jurisdiction, credential_number, issued_on, expires_on)
  values ('00000000-0000-0000-0000-0000000071c1', auth.uid(), 'license', 'LMHC', 'State board (fictional)', 'US-NY', 'NY-1', current_date - 400, current_date + 400);
select status from counseling.provider_credentials where id = '00000000-0000-0000-0000-0000000071c1';
update counseling.provider_credentials set status = 'verified' where id = '00000000-0000-0000-0000-0000000071c1';
update counseling.provider_credentials set verification_method = 'issuing_authority_lookup', verification_reference = 'self' where id = '00000000-0000-0000-0000-0000000071c1';
insert into counseling.provider_insurance (id, user_id, carrier, policy_number, expires_on)
  values ('00000000-0000-0000-0000-0000000071d1', auth.uid(), 'Fictional Mutual', 'POL-1', current_date + 20);
\echo 'v71-9) Another provider cannot read it (expect 0):'
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000007107';
select count(*) from counseling.provider_credentials where user_id = '00000000-0000-0000-0000-000000007101';

set request.jwt.claim.sub = '00000000-0000-0000-0000-000000007104';
\echo 'v71-10) An admin verifies only with method and lookup reference, and is recorded as the verifier (expect error, then verified|t|t):'
update counseling.provider_credentials set status = 'verified' where id = '00000000-0000-0000-0000-0000000071c1';
update counseling.provider_credentials set status = 'verified', verification_method = 'issuing_authority_lookup', verification_reference = 'Board lookup #NY-1 (fictional)'
 where id = '00000000-0000-0000-0000-0000000071c1';
select status, verified_by = auth.uid(), verified_at is not null from counseling.provider_credentials where id = '00000000-0000-0000-0000-0000000071c1';
update counseling.provider_insurance set status = 'verified', verification_method = 'primary_source_document', verification_reference = 'Certificate of insurance (fictional)'
 where id = '00000000-0000-0000-0000-0000000071d1';
\echo 'v71-11) An admin cannot verify their own credential (expect error):'
insert into counseling.provider_credentials (id, user_id, kind, credential_type, jurisdiction, expires_on)
  values ('00000000-0000-0000-0000-0000000071c4', auth.uid(), 'certification', 'Coach cert', null, null);
update counseling.provider_credentials set status = 'verified', verification_method = 'other', verification_reference = 'me' where id = '00000000-0000-0000-0000-0000000071c4';

reset role;
reset request.jwt.claim.sub;
update public.platform_settings set value = 'true' where key = 'counselor_applications_open';
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000007101';
\echo 'v71-12) Submission requires signed professional agreements; a draft can be saved (expect error, then draft):'
insert into counseling.applications (user_id, legal_name, professional_type, license_type, license_number, license_state, service_codes, practice_jurisdiction, client_jurisdictions)
  values (auth.uid(), 'Provider P', 'licensed_clinical', 'LMHC', 'NY-1', 'NY', '{individual,dietitian_services}', 'US-NY', '{US-NY}');
insert into counseling.applications (id, user_id, legal_name, professional_type, license_type, license_number, license_state, service_codes, practice_jurisdiction, client_jurisdictions, status)
  values ('00000000-0000-0000-0000-0000000071a1', auth.uid(), 'Provider P', 'licensed_clinical', 'LMHC', 'NY-1', 'NY', '{individual,dietitian_services}', 'US-NY', '{US-NY}', 'draft');
select status from counseling.applications where id = '00000000-0000-0000-0000-0000000071a1';
\echo 'v71-13) The applicant cannot record their own verification checklist (expect error):'
update counseling.applications set identity_checked = true where id = '00000000-0000-0000-0000-0000000071a1';
\echo 'v71-14) Agreements still in draft cannot be signed, so submission stays blocked (expect error, error):'
select public.record_legal_acceptance(array(select document_slug from counseling.required_provider_agreements), 'professional_application', 'I agree', null, null);
update counseling.applications set status = 'submitted' where id = '00000000-0000-0000-0000-0000000071a1';
reset role;
reset request.jwt.claim.sub;
-- The agreements come into effect (in this throwaway database only).
update public.legal_document_versions v set status = 'published'
 where v.document_slug in (select document_slug from counseling.required_provider_agreements)
   and v.version_label = '2026-12-draft-1' and (public.legal_version_in_effect(v.document_slug)).id is null;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000007101';
\echo 'v71-15) After signing every required agreement, the application is submitted and the uncertain service is queued for review (expect 8, submitted|t, dietitian_services:US-NY:pending_admin_review):'
select public.record_legal_acceptance(array(select document_slug from counseling.required_provider_agreements), 'professional_application', 'I agree', null, null);
update counseling.applications set status = 'submitted' where id = '00000000-0000-0000-0000-0000000071a1';
select status, submitted_at is not null from counseling.applications where id = '00000000-0000-0000-0000-0000000071a1';
select string_agg(service_code || ':' || jurisdiction || ':' || status, ',') from counseling.credential_reviews where application_id = '00000000-0000-0000-0000-0000000071a1';
\echo 'v71-16) Once submitted, the applicant cannot change it (expect 0):'
with u as (update counseling.applications set legal_name = 'Changed' where id = '00000000-0000-0000-0000-0000000071a1' returning 1) select count(*) from u;

set request.jwt.claim.sub = '00000000-0000-0000-0000-000000007104';
\echo 'v71-17) A provider is not activated before administrative approval (expect error):'
insert into counseling.counselors (user_id, professional_name, professional_type, is_verified, is_listed) values ('00000000-0000-0000-0000-000000007101', 'Provider P', 'licensed_clinical', true, true);
\echo 'v71-18) Approval waits for the administrative and legal review items (expect error):'
update counseling.applications set identity_checked = true, license_verified = true, disciplinary_check_clear = true,
  license_lookup_url = 'https://board.example.gov/lookup/NY-1', status = 'approved' where id = '00000000-0000-0000-0000-0000000071a1';
\echo 'v71-19) Admin review passes it to legal review; only the owner closes it, and only with a recorded legal review (expect pending_legal_review, error, error, approved):'
update counseling.credential_reviews set status = 'pending_legal_review', admin_notes = 'Dietitian rules vary; needs counsel.' where application_id = '00000000-0000-0000-0000-0000000071a1';
select status from counseling.credential_reviews where application_id = '00000000-0000-0000-0000-0000000071a1';
update counseling.credential_reviews set status = 'approved', outcome = 'experience_based' where application_id = '00000000-0000-0000-0000-0000000071a1';
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000007103';
update counseling.credential_reviews set status = 'approved', outcome = 'experience_based' where application_id = '00000000-0000-0000-0000-0000000071a1';
update counseling.credential_reviews set status = 'approved', outcome = 'experience_based', legal_reviewer_name = 'Outside counsel (fictional)', legal_reviewed_at = now()
 where application_id = '00000000-0000-0000-0000-0000000071a1';
select status from counseling.credential_reviews where application_id = '00000000-0000-0000-0000-0000000071a1';
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000007104';
\echo 'v71-20) With every requirement met the admin approves, then activates the provider (expect approved, t|t):'
update counseling.applications set identity_checked = true, license_verified = true, disciplinary_check_clear = true,
  license_lookup_url = 'https://board.example.gov/lookup/NY-1', status = 'approved' where id = '00000000-0000-0000-0000-0000000071a1';
select status from counseling.applications where id = '00000000-0000-0000-0000-0000000071a1';
insert into counseling.counselors (user_id, professional_name, professional_type, practice_jurisdiction, is_verified, is_listed, offers_virtual)
  values ('00000000-0000-0000-0000-000000007101', 'Provider P', 'licensed_clinical', 'US-NY', true, true, true);
select is_verified, is_listed from counseling.counselors where user_id = '00000000-0000-0000-0000-000000007101';
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000007101';
\echo 'v71-21) The provider cannot change their own profession or practice jurisdiction (expect error):'
update counseling.counselors set practice_jurisdiction = null where user_id = auth.uid();
\echo 'v71-22) Separate marks: license verified, credential not, experience review not (expect t|f|f):'
select license_verified, credential_verified, experience_reviewed from public.provider_marks(array['00000000-0000-0000-0000-000000007101']::uuid[]);

-- Booking. Coach Q is a provider whose New York license was submitted but never verified.
reset role;
reset request.jwt.claim.sub;
update public.platform_settings set value = 'false' where key = 'counselor_applications_open';
insert into counseling.counselors (user_id, professional_name, professional_type, is_verified, is_listed, offers_virtual)
  values ('00000000-0000-0000-0000-000000007102', 'Coach Q', 'coach', true, true, true);
insert into counseling.provider_credentials (user_id, kind, credential_type, jurisdiction, expires_on)
  values ('00000000-0000-0000-0000-000000007102', 'license', 'LMHC', 'US-NY', current_date + 300);
insert into counseling.availability (counselor_id, weekday, start_time, end_time, timezone)
  select c, d, '09:00', '17:00', 'America/New_York' from generate_series(0, 6) d,
    unnest(array['00000000-0000-0000-0000-000000007101', '00000000-0000-0000-0000-000000007102']::uuid[]) c;
insert into counseling.fees (id, counselor_id, service, service_label, duration_minutes, fee_cents) values
  ('00000000-0000-0000-0000-0000000071f1', '00000000-0000-0000-0000-000000007101', 'individual', 'Renamed: a friendly chat', 50, 10000),
  ('00000000-0000-0000-0000-0000000071f2', '00000000-0000-0000-0000-000000007102', 'individual', 'Life talk', 50, 10000);
update public.platform_settings set value = 'true' where key in ('counseling_live', 'counseling_center_open');
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000007105';
select starts_at as s1 from public.counseling_open_slots('00000000-0000-0000-0000-000000007101', 50, 21) order by starts_at limit 1 \gset
select starts_at as s2 from public.counseling_open_slots('00000000-0000-0000-0000-000000007101', 50, 21) order by starts_at offset 1 limit 1 \gset
\echo 'v71-23) A New York client books the verified provider, even under a renamed service label (expect t|US-NY):'
select public.counseling_request_appointment('00000000-0000-0000-0000-000000007101', '00000000-0000-0000-0000-0000000071f1', :'s1', 'video', 'C', 'US-NY') is not null;
select client_jurisdiction from counseling.appointments where client_id = auth.uid();
\echo 'v71-24) Blocked: no license in the client''s state, unknown jurisdiction, unverified license (expect CREDENTIAL_MISSING, CREDENTIAL_REVIEW_REQUIRED, CREDENTIAL_UNVERIFIED):'
select public.counseling_request_appointment('00000000-0000-0000-0000-000000007101', '00000000-0000-0000-0000-0000000071f1', :'s2', 'video', 'C', 'US-CA');
select public.counseling_request_appointment('00000000-0000-0000-0000-000000007101', '00000000-0000-0000-0000-0000000071f1', :'s2', 'video', 'C', 'ZZ-QQ');
select public.counseling_request_appointment('00000000-0000-0000-0000-000000007102', '00000000-0000-0000-0000-0000000071f2', :'s2', 'video', 'C', 'US-NY');
\echo 'v71-25) A client who gives no location cannot book (expect CLIENT_JURISDICTION_REQUIRED):'
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000007108';
select public.counseling_request_appointment('00000000-0000-0000-0000-000000007101', '00000000-0000-0000-0000-0000000071f1', :'s2', 'video', 'D');
\echo 'v71-26) Members cannot run the expiry check (expect error):'
select public.credential_expiry_tick();

reset role;
reset request.jwt.claim.sub;
update counseling.provider_credentials set expires_on = current_date - 1 where id = '00000000-0000-0000-0000-0000000071c1';
\echo 'v71-27) The scheduled check marks the lapsed license, queues insurance reminders (60 and 30 days) and alerts the owner (expect 1|0|2, expired, 1, t):'
select (r->>'credentials_lapsed') || '|' || (r->>'insurance_lapsed') || '|' || (r->>'reminders') from public.credential_expiry_tick() r;
select status from counseling.provider_credentials where id = '00000000-0000-0000-0000-0000000071c1';
select count(*) from counseling.compliance_alerts where user_id = '00000000-0000-0000-0000-000000007101' and kind = 'credential_lapsed';
select exists (select 1 from public.member_notices where user_id = '00000000-0000-0000-0000-000000007101' and ref_id = '00000000-0000-0000-0000-0000000071d1');
\echo 'v71-28) Running it again sends nothing twice (expect 0|0|0):'
select (r->>'credentials_lapsed') || '|' || (r->>'insurance_lapsed') || '|' || (r->>'reminders') from public.credential_expiry_tick() r;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000007105';
\echo 'v71-29) Bookings with the expired license are blocked and the license mark is gone (expect CREDENTIAL_EXPIRED, f):'
select public.counseling_request_appointment('00000000-0000-0000-0000-000000007101', '00000000-0000-0000-0000-0000000071f1', :'s2', 'video', 'C', 'US-NY');
select license_verified from public.provider_marks(array['00000000-0000-0000-0000-000000007101']::uuid[]);
reset role;
reset request.jwt.claim.sub;
update public.platform_settings set value = 'false' where key in ('counseling_live', 'counseling_center_open');

\echo 'v71-30) Uploads while credential_uploads_open is off: a real provider is refused; a test account may upload into its own folder, documents only (expect error, 1, error, error):'
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000007106';
insert into storage.objects (bucket_id, name) values ('credentials', '00000000-0000-0000-0000-000000007106/license.pdf');
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000007101';
with i as (insert into storage.objects (bucket_id, name) values ('credentials', '00000000-0000-0000-0000-000000007101/license.pdf') returning 1) select count(*) from i;
insert into storage.objects (bucket_id, name) values ('credentials', '00000000-0000-0000-0000-000000007101/tool.exe');
insert into storage.objects (bucket_id, name) values ('credentials', '00000000-0000-0000-0000-000000007107/planted.pdf');
\echo 'v71-31) Stored documents: other providers and real accounts read none; the uploader and admins read them; the bucket is private (expect 0, 0, 1, 1, f):'
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000007107';
select count(*) from storage.objects where bucket_id = 'credentials';
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000007106';
select count(*) from storage.objects where bucket_id = 'credentials';
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000007101';
select count(*) from storage.objects where bucket_id = 'credentials';
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000007104';
select count(*) from storage.objects where bucket_id = 'credentials';
reset role;
reset request.jwt.claim.sub;
select public from storage.buckets where id = 'credentials';
\echo 'v71-32) A provider cannot attach a document from someone else''s folder (expect error):'
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000007107';
insert into counseling.provider_credentials (user_id, kind, credential_type, document_paths) values (auth.uid(), 'certification', 'Coach cert', '{00000000-0000-0000-0000-000000007101/license.pdf}');
reset role;
reset request.jwt.claim.sub;
\echo 'v71-33) Switches remain off and provider prices stay unpublished (expect f|f|f|f, 0):'
select public.setting_enabled('counselor_applications_open'), public.setting_enabled('counseling_live'),
       public.setting_enabled('counseling_center_open'), public.setting_enabled('credential_uploads_open');
select count(*) from jsonb_array_elements(public.get_public_pricing(true)->'professional_packages') p where p->>'monthly_price_cents' is not null;
