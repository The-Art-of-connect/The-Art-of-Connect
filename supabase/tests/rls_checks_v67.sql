-- Directive 52: individual memberships for linked partners. Seven relationship scenarios: in every one, each partner's
-- entitlements, Journey balance, billing and personal records stay their own, and shared relationship records survive.
reset role;
reset request.jwt.claim.sub;
insert into public.test_signups (email) select 'v67-' || n || '@example.com' from generate_series(1, 16) n;
insert into auth.users (id, email, raw_user_meta_data)
  select ('00000000-0000-0000-0000-0000000067' || lpad(n::text, 2, '0'))::uuid, 'v67-' || n || '@example.com',
         jsonb_build_object('date_of_birth', '1980-01-01', 'display_name', 'V67 member ' || n)
  from generate_series(1, 16) n;
-- Pairs: (01,02) Elite+Free, (03,04) Executive+Professional, (05,06) one Couples, (07,08) both Couples,
-- (09,10) downgrade, (11,12) separate, (13,14) cancel. Each subscription belongs to one person and is billed to them alone.
insert into public.subscriptions (user_id, status, kind, tier_slug, experiences, couples_upgrade, addons, amount_cents, stripe_subscription_id) values
  ('00000000-0000-0000-0000-000000006701', 'active', 'member', 'elite-concierge', '{business,counseling,relationships}', false, '{}', 24999, 'sub_v67_01'),
  ('00000000-0000-0000-0000-000000006703', 'active', 'member', 'executive-private', '{business,counseling,relationships}', false, '{}', 9999, 'sub_v67_03'),
  ('00000000-0000-0000-0000-000000006704', 'active', 'member', 'professional-society', '{business}', false, '{}', 4999, 'sub_v67_04'),
  ('00000000-0000-0000-0000-000000006705', 'active', 'member', 'free', '{relationships}', true, '{}', 1999, 'sub_v67_05'),
  ('00000000-0000-0000-0000-000000006707', 'active', 'member', 'free', '{relationships}', true, '{}', 1999, 'sub_v67_07'),
  ('00000000-0000-0000-0000-000000006708', 'active', 'member', 'professional-society', '{business,relationships}', true, '{}', 6998, 'sub_v67_08'),
  ('00000000-0000-0000-0000-000000006709', 'active', 'member', 'executive-private', '{business,counseling,relationships}', true, '{}', 11998, 'sub_v67_09'),
  ('00000000-0000-0000-0000-000000006710', 'active', 'member', 'personal-society', '{relationships}', false, '{}', 3999, 'sub_v67_10'),
  ('00000000-0000-0000-0000-000000006711', 'active', 'member', 'free', '{relationships}', true, '{}', 1999, 'sub_v67_11'),
  ('00000000-0000-0000-0000-000000006712', 'active', 'member', 'dual-society', '{business,relationships}', true, '{}', 8998, 'sub_v67_12'),
  ('00000000-0000-0000-0000-000000006713', 'active', 'member', 'free', '{relationships}', true, '{}', 1999, 'sub_v67_13'),
  ('00000000-0000-0000-0000-000000006714', 'active', 'member', 'free', '{relationships}', true, '{}', 1999, 'sub_v67_14'),
  ('00000000-0000-0000-0000-000000006715', 'active', 'member', 'executive-private', '{business,counseling,relationships}', false, '{}', 9999, 'sub_v67_15');
-- Each partner's own purchased Journey credits (the journey balance that must never move between partners).
insert into public.journey_message_credits (holder_id, source, messages, amount_cents, kind)
  select ('00000000-0000-0000-0000-0000000067' || lpad(n::text, 2, '0'))::uuid, 'purchase', n, 57, 'messages' from generate_series(1, 16) n;
-- Personal records of the partners who will separate (pair 11/12): private reflections and private milestones.
insert into relationships.private_reflections (user_id, body) values
  ('00000000-0000-0000-0000-000000006711', 'v67 private reflection 11'), ('00000000-0000-0000-0000-000000006712', 'v67 private reflection 12');
insert into public.milestones (user_id, kind, title) values
  ('00000000-0000-0000-0000-000000006711', 'career', 'v67 milestone 11'), ('00000000-0000-0000-0000-000000006712', 'career', 'v67 milestone 12');
-- Couples, each with a shared goal (a shared milestone record). Pair 05/06 is linked through a real invitation below.
insert into relationships.couples (id, created_by)
  select ('00000000-0000-0000-0000-0000000067c' || n)::uuid, ('00000000-0000-0000-0000-0000000067' || lpad((2 * n - 1)::text, 2, '0'))::uuid from generate_series(1, 7) n;
insert into relationships.couple_members (couple_id, user_id)
  select ('00000000-0000-0000-0000-0000000067c' || n)::uuid, ('00000000-0000-0000-0000-0000000067' || lpad(m::text, 2, '0'))::uuid
  from generate_series(1, 7) n, lateral (values (2 * n - 1), (2 * n)) v(m) where n <> 3 or m = 5;
insert into relationships.couple_goals (couple_id, created_by, title)
  select ('00000000-0000-0000-0000-0000000067c' || n)::uuid, ('00000000-0000-0000-0000-0000000067' || lpad((2 * n - 1)::text, 2, '0'))::uuid, 'Our shared goal ' || n from generate_series(1, 7) n;
-- A legacy grant inherited under the former joint model, next to the partner's own grants, to show only it is withdrawn.
insert into public.experience_access (user_id, experience, status, source) values
  ('00000000-0000-0000-0000-000000006706', 'relationships', 'active', 'couples_upgrade'),
  ('00000000-0000-0000-0000-000000006706', 'business', 'active', 'comp');

\echo 'v67-1) Catalog: seven add-ons at the approved prices, one purchasable Couples Experience, joint Couples Membership retired (expect couples-experience:1999:t,singles-experience:3999:t,professional-experience:4999:t,connect-360:2999:f,my-intelligence-office:2499:f,capital-funding:1999:f,career-advancement:1499:f|1999|f):'
select string_agg(slug || ':' || price_cents || ':' || purchasable::text::char, ',' order by sort_order) from public.membership_addons
 where is_active and slug in ('couples-experience','singles-experience','professional-experience','connect-360','my-intelligence-office','capital-funding','career-advancement');
select couples_upgrade_monthly_cents from public.pricing_config;
select is_active from public.membership_packages where slug = 'couples-membership';
\echo 'v67-2) Annual billing charges 10 months, so $39.99 is $399.90 a year (monthly prices are checked in v3-0) (expect 10):'
select annual_months_charged::int from public.pricing_config;
\echo 'v67-3) Included experiences are never sold again: what each package already includes (expect t|t|t|f|f|t):'
select public.addon_included('couples-experience', 'elite-concierge'), public.addon_included('connect-360', 'executive-private'),
       public.addon_included('career-advancement', 'professional-society'), public.addon_included('couples-experience', 'executive-private'),
       public.addon_included('connect-360', 'dual-society'), public.addon_included('singles-experience', 'personal-society');
\echo 'v67-4) Public catalog withholds unapproved provider prices (expect 0):'
select count(*) from jsonb_array_elements(public.get_public_pricing(true)->'professional_packages') p where p->>'monthly_price_cents' is not null;

\echo 'v67-5) Scenario 1, Elite linked to Free: Elite holds everything, the Free partner inherits nothing (expect 7|0|0|elite| with no level for the Free partner):'
select cardinality(public.member_addons('00000000-0000-0000-0000-000000006701')), cardinality(public.member_addons('00000000-0000-0000-0000-000000006702')),
       (select count(*) from public.experience_access where user_id = '00000000-0000-0000-0000-000000006702' and status = 'active'),
       public.intel_level('00000000-0000-0000-0000-000000006701'), public.intel_level('00000000-0000-0000-0000-000000006702');
\echo 'v67-6) Scenario 2, Executive linked to Professional: each holds only their own (expect capital-funding,career-advancement,connect-360,my-intelligence-office,professional-experience,singles-experience|career-advancement,professional-experience|executive| with no level for the Professional partner):'
select array_to_string(public.member_addons('00000000-0000-0000-0000-000000006703'), ','), array_to_string(public.member_addons('00000000-0000-0000-0000-000000006704'), ','),
       public.intel_level('00000000-0000-0000-0000-000000006703'), public.intel_level('00000000-0000-0000-0000-000000006704');

\echo 'v67-7) Scenario 3, one partner buys Couples: the partner accepts the invitation and receives no access (expect t|couples-experience||relationships:revoked:couples_upgrade,business:active:comp):'
insert into relationships.partner_invitations (couple_id, inviter_id, invitee_email, token_hash)
  values ('00000000-0000-0000-0000-0000000067c3', '00000000-0000-0000-0000-000000006705', 'v67-6@example.com', encode(sha256('v67-token'::bytea), 'hex'));
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000006706';
select relationships.accept_partner_invitation('v67-token') is not null;
reset role;
reset request.jwt.claim.sub;
-- The migration's withdrawal step, exactly as written: only access inherited from a partner's upgrade.
update public.experience_access set status = 'revoked' where source = 'couples_upgrade' and status = 'active';
select array_to_string(public.member_addons('00000000-0000-0000-0000-000000006705'), ','), array_to_string(public.member_addons('00000000-0000-0000-0000-000000006706'), ',');
select string_agg(experience || ':' || status || ':' || source, ',' order by experience desc) from public.experience_access where user_id = '00000000-0000-0000-0000-000000006706';
\echo 'v67-8) Scenario 4, both buy Couples: two separate subscriptions, each billed to its own member (expect 2|2|1999,6998):'
select count(*) from public.subscriptions where user_id in ('00000000-0000-0000-0000-000000006707', '00000000-0000-0000-0000-000000006708') and couples_upgrade;
select count(*) from unnest(public.member_addons('00000000-0000-0000-0000-000000006707') || public.member_addons('00000000-0000-0000-0000-000000006708')) x where x = 'couples-experience';
select string_agg(amount_cents::text, ',' order by amount_cents) from public.subscriptions where user_id in ('00000000-0000-0000-0000-000000006707', '00000000-0000-0000-0000-000000006708');

\echo 'v67-9) Scenario 5, one partner downgrades Executive to Professional: only their own access changes (expect before 7|1, after 3|1 (Professional: career, professional, couples), partner credits 10, shared goal 1|members 2):'
select cardinality(public.member_addons('00000000-0000-0000-0000-000000006709')), cardinality(public.member_addons('00000000-0000-0000-0000-000000006710'));
update public.subscriptions set tier_slug = 'professional-society', experiences = '{business,relationships}' where user_id = '00000000-0000-0000-0000-000000006709';
select cardinality(public.member_addons('00000000-0000-0000-0000-000000006709')), cardinality(public.member_addons('00000000-0000-0000-0000-000000006710'));
select public.journey_credits_remaining('00000000-0000-0000-0000-000000006710');
select (select count(*) from relationships.couple_goals where couple_id = '00000000-0000-0000-0000-0000000067c5'), (select count(*) from relationships.couple_members where couple_id = '00000000-0000-0000-0000-0000000067c5');

\echo 'v67-10) Scenario 6, partners separate: memberships, credits and the shared goal record remain (expect left, 1,4 (Free+Couples | Dual+Couples), credits 11,12, shared goal 1):'
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000006712';
select relationships.leave_couple(false);
reset role;
reset request.jwt.claim.sub;
select cardinality(public.member_addons('00000000-0000-0000-0000-000000006711')) || ',' || cardinality(public.member_addons('00000000-0000-0000-0000-000000006712'));
select public.journey_credits_remaining('00000000-0000-0000-0000-000000006711') || ',' || public.journey_credits_remaining('00000000-0000-0000-0000-000000006712');
select count(*) from relationships.couple_goals where couple_id = '00000000-0000-0000-0000-0000000067c6';

\echo 'v67-11) Scenario 7, one partner cancels: their paid access ends; their credits stay theirs; the partner is untouched (expect 0|13|1|14|2):'
update public.subscriptions set status = 'canceled' where user_id = '00000000-0000-0000-0000-000000006713';
select cardinality(public.member_addons('00000000-0000-0000-0000-000000006713')), public.journey_credits_remaining('00000000-0000-0000-0000-000000006713'),
       cardinality(public.member_addons('00000000-0000-0000-0000-000000006714')), public.journey_credits_remaining('00000000-0000-0000-0000-000000006714'),
       (select count(*) from relationships.couple_members where couple_id = '00000000-0000-0000-0000-0000000067c7');

\echo 'v67-12) A member cannot read a partner''s entitlements, and members cannot change subscriptions (expect error, 0):'
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000006702';
select public.member_addons('00000000-0000-0000-0000-000000006701');
update public.subscriptions set tier_slug = 'elite-concierge' where user_id = '00000000-0000-0000-0000-000000006702';
select count(*) from public.subscriptions where user_id = '00000000-0000-0000-0000-000000006702';
reset role;
reset request.jwt.claim.sub;
\echo 'v67-13) Elite expedited review stays $995 and switched off (expect 99500|f):'
select expedited_fee_cents, expedited_fee_active from public.elite_settings;

-- ── Founder verification requirements for the partner scenarios (directive 52) ────────────────────────────────────────
\echo 'v67-14) Linking accounts triggers no charge and no inherited premium access: an Executive invites a Free member (expect before 1|9999|0|0|16, after t, 1|9999|0|0|16, couple 2):'
insert into relationships.couples (id, created_by) values ('00000000-0000-0000-0000-0000000067c8', '00000000-0000-0000-0000-000000006715');
insert into relationships.couple_members (couple_id, user_id) values ('00000000-0000-0000-0000-0000000067c8', '00000000-0000-0000-0000-000000006715');
insert into relationships.partner_invitations (couple_id, inviter_id, invitee_email, token_hash)
  values ('00000000-0000-0000-0000-0000000067c8', '00000000-0000-0000-0000-000000006715', 'v67-16@example.com', encode(sha256('v67-token-16'::bytea), 'hex'));
select (select count(*) from public.subscriptions where user_id in ('00000000-0000-0000-0000-000000006715', '00000000-0000-0000-0000-000000006716')),
       (select sum(amount_cents) from public.subscriptions where user_id in ('00000000-0000-0000-0000-000000006715', '00000000-0000-0000-0000-000000006716')),
       (select count(*) from public.experience_access where user_id = '00000000-0000-0000-0000-000000006716' and status = 'active'),
       cardinality(public.member_addons('00000000-0000-0000-0000-000000006716')),
       public.journey_credits_remaining('00000000-0000-0000-0000-000000006716');
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000006716';
select relationships.accept_partner_invitation('v67-token-16') is not null;
reset role;
reset request.jwt.claim.sub;
select (select count(*) from public.subscriptions where user_id in ('00000000-0000-0000-0000-000000006715', '00000000-0000-0000-0000-000000006716')),
       (select sum(amount_cents) from public.subscriptions where user_id in ('00000000-0000-0000-0000-000000006715', '00000000-0000-0000-0000-000000006716')),
       (select count(*) from public.experience_access where user_id = '00000000-0000-0000-0000-000000006716' and status = 'active'),
       cardinality(public.member_addons('00000000-0000-0000-0000-000000006716')),
       public.journey_credits_remaining('00000000-0000-0000-0000-000000006716');
select count(*) from relationships.couple_members where couple_id = '00000000-0000-0000-0000-0000000067c8';

\echo 'v67-15) An independently purchased add-on works without a membership upgrade: Couples on the Free foundation (expect free|couples-experience|t):'
select tier_slug, array_to_string(public.member_addons(user_id), ','), 'relationships' = any (experiences) from public.subscriptions where user_id = '00000000-0000-0000-0000-000000006705';

\echo 'v67-16) Separation deletes no personal record, purchased benefit or Journey minutes, for either partner (expect 11:1:1:active:11:1, 12:1:1:active:12:4):'
select right(p::text, 2) || ':' || (select count(*) from relationships.private_reflections r where r.user_id = p) || ':' || (select count(*) from public.milestones m where m.user_id = p)
       || ':' || (select status from public.subscriptions s where s.user_id = p) || ':' || public.journey_credits_remaining(p) || ':' || cardinality(public.member_addons(p))
from unnest(array['00000000-0000-0000-0000-000000006711', '00000000-0000-0000-0000-000000006712']::uuid[]) p order by 1;

\echo 'v67-17) Elite is never charged for an included service: every one of the seven add-ons is included (expect 7):'
select count(*) from public.membership_addons where is_active and public.addon_included(slug, 'elite-concierge')
  and slug in ('couples-experience','singles-experience','professional-experience','connect-360','my-intelligence-office','capital-funding','career-advancement');

\echo 'v67-18) Journey minutes stay individual: a member cannot give themselves or move a partner''s credits (Share Your Journey is not built) (expect error, error, partner still sees 0 of theirs, 1|2):'
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000006702';
insert into public.journey_message_credits (holder_id, source, messages, amount_cents, kind) values ('00000000-0000-0000-0000-000000006702', 'purchase', 50, 0, 'messages');
update public.journey_message_credits set holder_id = '00000000-0000-0000-0000-000000006702' where holder_id = '00000000-0000-0000-0000-000000006701';
select count(*) from public.journey_message_credits where holder_id = '00000000-0000-0000-0000-000000006701';
reset role;
reset request.jwt.claim.sub;
select public.journey_credits_remaining('00000000-0000-0000-0000-000000006701') || '|' || public.journey_credits_remaining('00000000-0000-0000-0000-000000006702');

\echo 'v67-19) Duplicate charges: checkout cannot start a second membership; a repeated Stripe event records one subscription; members cannot call the check (expect false|true, 1, error):'
select public.can_start_membership_checkout('00000000-0000-0000-0000-000000006701') || '|' || public.can_start_membership_checkout('00000000-0000-0000-0000-000000006702');
insert into public.subscriptions (user_id, status, kind, tier_slug, amount_cents, stripe_subscription_id) values ('00000000-0000-0000-0000-000000006702', 'active', 'member', 'free', 1999, 'sub_v67_02')
  on conflict (stripe_subscription_id) do update set status = excluded.status;
insert into public.subscriptions (user_id, status, kind, tier_slug, amount_cents, stripe_subscription_id) values ('00000000-0000-0000-0000-000000006702', 'active', 'member', 'free', 1999, 'sub_v67_02')
  on conflict (stripe_subscription_id) do update set status = excluded.status;
select count(*) from public.subscriptions where user_id = '00000000-0000-0000-0000-000000006702';
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000006702';
select public.can_start_membership_checkout('00000000-0000-0000-0000-000000006702');
reset role;
reset request.jwt.claim.sub;
