-- Directive 53 §1: billing corrections. One checkout at a time per member, one membership per member, a duplicate
-- membership detected for correction, one welcome email per membership, and records only staff can read.
reset role;
reset request.jwt.claim.sub;
insert into public.test_signups (email) select 'v68-' || n || '@example.com' from generate_series(1, 6) n;
insert into auth.users (id, email, raw_user_meta_data)
  select ('00000000-0000-0000-0000-0000000068' || lpad(n::text, 2, '0'))::uuid, 'v68-' || n || '@example.com',
         jsonb_build_object('date_of_birth', '1980-01-01', 'display_name', 'V68 member ' || n)
  from generate_series(1, 6) n;
-- 01: no membership yet. 02: active member. 03: first payment still incomplete. 04: active, then a second (duplicate)
-- membership. 05: owner. 06: member with a trial.
insert into public.subscriptions (user_id, status, kind, tier_slug, experiences, amount_cents, stripe_subscription_id, created_at) values
  ('00000000-0000-0000-0000-000000006802', 'active', 'member', 'personal-society', '{relationships}', 3999, 'sub_v68_02', now() - interval '2 days'),
  ('00000000-0000-0000-0000-000000006803', 'incomplete', 'member', 'professional-society', '{business}', 4999, 'sub_v68_03', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-000000006804', 'active', 'member', 'dual-society', '{business,relationships}', 6999, 'sub_v68_04a', now() - interval '3 days'),
  ('00000000-0000-0000-0000-000000006804', 'active', 'member', 'dual-society', '{business,relationships}', 6999, 'sub_v68_04b', now()),
  ('00000000-0000-0000-0000-000000006806', 'trialing', 'member', 'dual-society', '{business,relationships}', 6999, 'sub_v68_06', now());
insert into public.staff_roles (user_id, role) values ('00000000-0000-0000-0000-000000006805', 'owner');

\echo 'v68-1) Checkout gate: no membership may start; active, incomplete and trialing members may not (expect t|f|f|f):'
select public.can_start_membership_checkout('00000000-0000-0000-0000-000000006801'),
       public.can_start_membership_checkout('00000000-0000-0000-0000-000000006802'),
       public.can_start_membership_checkout('00000000-0000-0000-0000-000000006803'),
       public.can_start_membership_checkout('00000000-0000-0000-0000-000000006806');

\echo 'v68-2) A member who already holds a membership cannot claim a checkout (expect f|member):'
select (c ->> 'ok')::boolean, c ->> 'reason' from public.claim_membership_checkout('00000000-0000-0000-0000-000000006802') c;

\echo 'v68-3) Two simultaneous checkouts: the first is superseded (its Stripe session returned for expiry), only one stays in progress, and the superseded one can no longer open (expect t|cs_v68_first|1|f|t):'
create temp table v68_claims as select public.claim_membership_checkout('00000000-0000-0000-0000-000000006801') c1;
select public.attach_membership_checkout((select (c1 ->> 'claim')::uuid from v68_claims), 'cs_v68_first');
alter table v68_claims add column c2 jsonb;
update v68_claims set c2 = public.claim_membership_checkout('00000000-0000-0000-0000-000000006801');
select (c2 ->> 'ok')::boolean, c2 -> 'supersede' ->> 0,
       (select count(*) from public.membership_checkouts where user_id = '00000000-0000-0000-0000-000000006801' and status in ('creating', 'open')),
       public.attach_membership_checkout((select (c1 ->> 'claim')::uuid from v68_claims), 'cs_v68_late'),
       public.attach_membership_checkout((select (c2 ->> 'claim')::uuid from v68_claims), 'cs_v68_second')
  from v68_claims;

\echo 'v68-4) The database itself refuses a second checkout in progress for the same member (expect refused):'
create temp table v68_r (r text);
do $$ begin
  insert into public.membership_checkouts (user_id, status) values ('00000000-0000-0000-0000-000000006801', 'creating');
  insert into v68_r values ('allowed');
exception when unique_violation then insert into v68_r values ('refused'); end $$;
select r from v68_r;

\echo 'v68-5) Webhook records the outcome: completed and expired checkouts (expect completed|superseded):'
select public.finish_membership_checkout('cs_v68_second', 'completed');
select (select status from public.membership_checkouts where stripe_session_id = 'cs_v68_second'),
       (select status from public.membership_checkouts where stripe_session_id = 'cs_v68_first');

\echo 'v68-6) Duplicate membership: the newer subscription is identified for correction and the earlier one kept; a single membership is not a duplicate (expect sub_v68_04a||):'
select public.duplicate_membership_of('00000000-0000-0000-0000-000000006804', 'sub_v68_04b'),
       public.duplicate_membership_of('00000000-0000-0000-0000-000000006802', 'sub_v68_02'),
       public.duplicate_membership_of('00000000-0000-0000-0000-000000006801', 'sub_v68_none');

\echo 'v68-7) Welcome email claimed exactly once per membership, never for an incomplete payment; it can be claimed once that payment recovers (expect t|f|f|t|f):'
select public.claim_membership_welcome('sub_v68_04b'), public.claim_membership_welcome('sub_v68_04b'),
       public.claim_membership_welcome('sub_v68_03');
update public.subscriptions set status = 'active' where stripe_subscription_id = 'sub_v68_03';
select public.claim_membership_welcome('sub_v68_03'), public.claim_membership_welcome('sub_v68_03');

\echo 'v68-8) Members cannot run the billing functions or read billing records; the owner can read corrections and email delivery records (expect denied|0|0|1|1):'
grant insert, select on v68_r to authenticated;
delete from v68_r;
insert into public.billing_corrections (user_id, kind, stripe_subscription_id, kept_subscription_id)
  values ('00000000-0000-0000-0000-000000006804', 'duplicate_subscription', 'sub_v68_04b', 'sub_v68_04a');
insert into public.email_deliveries (user_id, category, template, idempotency_key, status)
  values ('00000000-0000-0000-0000-000000006804', 'membership', 'membership_confirmed', 'welcome:sub_v68_04a', 'sent');
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000006804';
do $$ begin
  perform public.claim_membership_checkout('00000000-0000-0000-0000-000000006804');
  insert into v68_r values ('allowed');
exception when insufficient_privilege then insert into v68_r values ('denied'); end $$;
create temp table v68_member_view as
  select (select r from v68_r) a, (select count(*) from public.billing_corrections) b, (select count(*) from public.email_deliveries) c;
reset role;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000006805';
create temp table v68_owner_view as select (select count(*) from public.billing_corrections) d, (select count(*) from public.email_deliveries) e;
reset role;
reset request.jwt.claim.sub;
select a, b, c, d, e from v68_member_view, v68_owner_view;

\echo 'v68-9) A delivery is recorded once per key (expect 1):'
insert into public.email_deliveries (user_id, category, template, idempotency_key, status)
  values ('00000000-0000-0000-0000-000000006804', 'membership', 'membership_confirmed', 'welcome:sub_v68_04a', 'sent')
  on conflict (idempotency_key) do nothing;
select count(*) from public.email_deliveries where idempotency_key = 'welcome:sub_v68_04a';

\echo 'v68-10) A membership already welcomed (as every existing membership is marked by the migration) never receives another welcome (expect f):'
update public.subscriptions set welcomed_at = now() - interval '30 days' where stripe_subscription_id = 'sub_v68_02';
select public.claim_membership_welcome('sub_v68_02');
