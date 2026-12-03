-- Directive 53 §1 (founder, December 3, 2026): billing corrections found by the Stripe Sandbox tests.
--   F1  Downgrades take effect at the next renewal; no prorated credits; paid benefits continue through the period.
--   F2  Upgrades disclose and collect the prorated difference immediately; upgraded privileges only after payment.
--   F3  Simultaneous duplicate checkouts are prevented (server + database); accidental duplicate subscriptions are
--       corrected automatically and the erroneous charge refunded (a billing correction, not a discretionary refund).
--   F4  One welcome email after the first successful activation (including recovery from a failed first payment),
--       never twice, with an email delivery record.
-- Existing member records are not rewritten: existing subscriptions are marked as already welcomed so nobody receives
-- a retroactive welcome.

-- ─── F4: welcome once ────────────────────────────────────────────────────────────────────────────────────────────────
alter table public.subscriptions add column if not exists welcomed_at timestamptz;
comment on column public.subscriptions.welcomed_at is 'When the one welcome email for this membership was claimed (directive 53 F4).';
update public.subscriptions set welcomed_at = coalesce(created_at, now())
 where welcomed_at is null and status in ('active', 'trialing', 'past_due', 'canceled');

-- Claims the welcome for a membership exactly once (concurrent webhook deliveries cannot both win).
create or replace function public.claim_membership_welcome(p_subscription text)
returns boolean language sql volatile security definer set search_path = public as $$
  with c as (
    update public.subscriptions set welcomed_at = now()
     where stripe_subscription_id = p_subscription and welcomed_at is null and status in ('active', 'trialing')
     returning 1)
  select exists (select 1 from c);
$$;
revoke all on function public.claim_membership_welcome(text) from public, anon, authenticated;
grant execute on function public.claim_membership_welcome(text) to service_role;

-- Email delivery records: what was sent, to whom (account id) and the provider's result. Never the message body.
create table if not exists public.email_deliveries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles (id) on delete cascade,
  category text not null,
  template text not null,
  idempotency_key text not null unique,
  status text not null check (status in ('sent', 'skipped', 'failed')),
  provider_message_id text,
  detail text,
  created_at timestamptz not null default now()
);
create index if not exists email_deliveries_user on public.email_deliveries (user_id, created_at desc);
alter table public.email_deliveries enable row level security;
drop policy if exists email_deliveries_staff on public.email_deliveries;
create policy email_deliveries_staff on public.email_deliveries for select
  using (public.has_staff_role(array['owner', 'admin', 'finance']::public.staff_role[]));
revoke all on public.email_deliveries from anon, authenticated;
grant select on public.email_deliveries to authenticated;

-- ─── F3: one checkout at a time, one membership per member ───────────────────────────────────────────────────────────
-- A membership awaiting its first payment (incomplete) also blocks a second checkout.
create or replace function public.can_start_membership_checkout(p uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select not exists (select 1 from public.subscriptions s
                     where s.user_id = p and s.kind = 'member' and s.status in ('active', 'trialing', 'past_due', 'incomplete'));
$$;
revoke all on function public.can_start_membership_checkout(uuid) from public, anon, authenticated;
grant execute on function public.can_start_membership_checkout(uuid) to service_role;

create table if not exists public.membership_checkouts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  status text not null default 'creating' check (status in ('creating', 'open', 'superseded', 'completed', 'expired', 'failed')),
  stripe_session_id text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- The database guarantee: at most one checkout in progress per member.
create unique index if not exists membership_checkouts_one_open on public.membership_checkouts (user_id) where status in ('creating', 'open');
alter table public.membership_checkouts enable row level security;
revoke all on public.membership_checkouts from anon, authenticated;

/**
 * Starts a membership checkout for member p. Serialized per member; refuses when the member already holds a membership.
 * Earlier unfinished checkouts are superseded (the server expires them in Stripe before opening the new one).
 * Returns {ok, claim, supersede[]} or {ok:false, reason}.
 */
create or replace function public.claim_membership_checkout(p uuid)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  old text[];
  claim uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('membership_checkout:' || p::text, 0));
  if not public.can_start_membership_checkout(p) then
    return jsonb_build_object('ok', false, 'reason', 'member');
  end if;
  with s as (
    update public.membership_checkouts set status = 'superseded', updated_at = now()
     where user_id = p and status in ('creating', 'open') returning stripe_session_id)
  select coalesce(array_agg(stripe_session_id) filter (where stripe_session_id is not null), '{}') into old from s;
  insert into public.membership_checkouts (user_id) values (p) returning id into claim;
  return jsonb_build_object('ok', true, 'claim', claim, 'supersede', to_jsonb(old));
end;
$$;
revoke all on function public.claim_membership_checkout(uuid) from public, anon, authenticated;
grant execute on function public.claim_membership_checkout(uuid) to service_role;

-- Records the Stripe session on the claim. False when a newer checkout superseded this one meanwhile.
create or replace function public.attach_membership_checkout(p_claim uuid, p_session text)
returns boolean language sql volatile security definer set search_path = public as $$
  with u as (
    update public.membership_checkouts set status = 'open', stripe_session_id = p_session, updated_at = now()
     where id = p_claim and status = 'creating' returning 1)
  select exists (select 1 from u);
$$;
revoke all on function public.attach_membership_checkout(uuid, text) from public, anon, authenticated;
grant execute on function public.attach_membership_checkout(uuid, text) to service_role;

-- Marks a claim failed (Stripe refused, or the earlier checkout had already been paid).
create or replace function public.release_membership_checkout(p_claim uuid)
returns void language sql volatile security definer set search_path = public as $$
  update public.membership_checkouts set status = 'failed', updated_at = now() where id = p_claim and status in ('creating', 'open');
$$;
revoke all on function public.release_membership_checkout(uuid) from public, anon, authenticated;
grant execute on function public.release_membership_checkout(uuid) to service_role;

-- Webhook: a checkout finished (completed or expired).
create or replace function public.finish_membership_checkout(p_session text, p_status text)
returns void language sql volatile security definer set search_path = public as $$
  update public.membership_checkouts set status = p_status, updated_at = now()
   where stripe_session_id = p_session and p_status in ('completed', 'expired') and status in ('open', 'superseded', 'creating');
$$;
revoke all on function public.finish_membership_checkout(text, text) from public, anon, authenticated;
grant execute on function public.finish_membership_checkout(text, text) to service_role;

-- Billing corrections: automatic corrections of erroneous charges (never discretionary refunds).
create table if not exists public.billing_corrections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles (id) on delete set null,
  kind text not null check (kind in ('duplicate_subscription')),
  stripe_subscription_id text not null unique,
  kept_subscription_id text,
  stripe_refund_id text,
  refunded_cents integer not null default 0,
  status text not null default 'corrected' check (status in ('corrected', 'needs_review')),
  detail text,
  created_at timestamptz not null default now()
);
alter table public.billing_corrections enable row level security;
drop policy if exists billing_corrections_staff on public.billing_corrections;
create policy billing_corrections_staff on public.billing_corrections for select
  using (public.has_staff_role(array['owner', 'admin', 'finance']::public.staff_role[]));
revoke all on public.billing_corrections from anon, authenticated;
grant select on public.billing_corrections to authenticated;

/**
 * Webhook: is this new membership subscription a duplicate of one the member already holds?
 * Returns the stripe id of the membership to keep (the earlier one), or null when it isn't a duplicate.
 */
create or replace function public.duplicate_membership_of(p uuid, p_subscription text)
returns text language sql stable security definer set search_path = public as $$
  select s.stripe_subscription_id from public.subscriptions s
   where s.user_id = p and s.kind = 'member' and s.stripe_subscription_id is not null
     and s.stripe_subscription_id <> p_subscription and s.status in ('active', 'trialing', 'past_due')
   order by s.created_at limit 1;
$$;
revoke all on function public.duplicate_membership_of(uuid, text) from public, anon, authenticated;
grant execute on function public.duplicate_membership_of(uuid, text) to service_role;

-- ─── F1: scheduled downgrade shown to the member ─────────────────────────────────────────────────────────────────────
alter table public.subscriptions add column if not exists scheduled_change jsonb;
comment on column public.subscriptions.scheduled_change is
  'A change that takes effect at the next renewal (directive 53 F1): {tier_slug, tier_name, amount_cents, interval, effective_at}. Benefits continue until then.';

-- ─── Development Tracker ─────────────────────────────────────────────────────────────────────────────────────────────
insert into public.dev_tracker (key, area, title, detail, status, next_step, sort_order, designed, built, tests_passed, merged, deployed, operational, awaiting)
values
  ('d53-billing-downgrade-upgrade', 'Membership billing', 'Downgrades at renewal; upgrades paid before activation (directive 53 F1, F2)',
   'Downgrades are scheduled for the next renewal with no prorated credit; benefits continue through the paid period. Upgrades show the prorated amount due today, collect it immediately and activate only after payment.',
   'tested', 'Founder review; Sandbox functional verification after deployment.', 530, true, true, true, false, false, false, 'owner'),
  ('d53-billing-duplicates-welcome', 'Membership billing', 'Duplicate checkout prevention and correction; one welcome email (directive 53 F3, F4)',
   'One checkout in progress per member (database index + per-member lock); earlier checkouts are expired; a duplicate membership is cancelled and its charge refunded as a billing correction. One welcome after first activation, with email delivery records.',
   'tested', 'Founder review; Sandbox functional verification after deployment.', 531, true, true, true, false, false, false, 'owner')
on conflict (key) do update set title = excluded.title, detail = excluded.detail, status = excluded.status, next_step = excluded.next_step,
  sort_order = excluded.sort_order, built = excluded.built, tests_passed = excluded.tests_passed;
