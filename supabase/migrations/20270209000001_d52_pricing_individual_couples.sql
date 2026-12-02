-- Directive 52 §1–2 (founder-approved): membership prices, the individual Couples Experience, and the Build Your Own
-- Membership catalog. Nothing is published or sold here: pricing_config.is_published, payments_live and Stripe keys are
-- unchanged. Annual pricing already charges 10 months via pricing_config.annual_months_charged ($399.90, $499.90,
-- $699.90, $999.90, $2,499.90).
--
-- Non-destructive: no row is deleted. Relationship records (couples, couple_members, partner_invitations, couple_goals,
-- couple_events, milestones, shared spaces), subscription history and owner/subscription grants are untouched. The only
-- access withdrawn is access a partner INHERITED from someone else's Couples upgrade (source = 'couples_upgrade'); the
-- live count before this migration was 0.

-- 1. Approved monthly prices (Singles $39.99, Executive $99.99 and Elite $249.99 were already correct).
update public.membership_packages set monthly_price_cents = 4999, updated_at = now() where slug = 'professional-society';
update public.membership_packages set monthly_price_cents = 6999, updated_at = now() where slug = 'dual-society';

-- 2. Retire the joint Couples Membership from new enrollment. The row stays (its name, price and history are kept for any
--    record that refers to it); it is simply no longer offered. No live subscription uses it.
update public.membership_packages set is_active = false, updated_at = now() where slug = 'couples-membership';

-- 3. The Build Your Own Membership catalog: the seven approved add-ons, one row each (the single source of each price).
--    included_in: packages that already include the add-on, so it is never charged twice.
--    purchasable: false until the founder confirms what the add-on contains (CONNECT 360 overlaps, Career Advancement scope).
alter table public.membership_addons add column if not exists included_in text[] not null default '{}';
alter table public.membership_addons add column if not exists purchasable boolean not null default false;
comment on column public.membership_addons.included_in is 'Membership package slugs that already include this add-on (never charged again).';
comment on column public.membership_addons.purchasable is 'Shown with its price in the catalog; sold only when true (founder confirms contents).';

insert into public.membership_addons (slug, name, description, billing, price_cents, audience, requires_experience, eligibility, is_active, sort_order, included_in, purchasable) values
  ('couples-experience', 'Couples Experience', 'Your own Couples experience, billed to you alone. Link with your partner by mutual consent; your partner does not inherit your benefits.', 'monthly', 1999, 'member', null, 'Couples 21+', true, 10,
     '{elite-concierge}', true),
  ('singles-experience', 'Singles Experience', 'In Love for singles: introductions, Discover and dating readiness.', 'monthly', 3999, 'member', null, 'Singles 30+', true, 20,
     '{personal-society,dual-society,executive-private,elite-concierge}', true),
  ('professional-experience', 'Professional Experience', 'In Business: The Professional Society, networking and business tools.', 'monthly', 4999, 'member', null, 'Business 21+', true, 30,
     '{professional-society,dual-society,executive-private,elite-concierge}', true),
  ('connect-360', 'CONNECT 360', 'Private business collaboration, deal rooms and proposals.', 'monthly', 2999, 'member', null, 'Business 21+', true, 40,
     '{executive-private,elite-concierge}', false),
  ('my-intelligence-office', 'My Intelligence Office', 'Private research and briefings with Journey.', 'monthly', 2499, 'member', null, 'Business 21+', true, 50,
     '{executive-private,elite-concierge}', false),
  ('capital-funding', 'Capital & Funding Intelligence Center', 'Funding readiness, capital scenarios and application tracking.', 'monthly', 1999, 'member', null, 'Business 21+', true, 60,
     '{executive-private,elite-concierge}', false),
  ('career-advancement', 'Career Advancement', 'Career development beyond the complimentary Professional Résumé Builder.', 'monthly', 1499, 'member', null, null, true, 70,
     '{professional-society,dual-society,executive-private,elite-concierge}', false)
on conflict (slug) do update set name = excluded.name, description = excluded.description, billing = excluded.billing,
  price_cents = excluded.price_cents, audience = excluded.audience, requires_experience = excluded.requires_experience,
  eligibility = excluded.eligibility, is_active = excluded.is_active, sort_order = excluded.sort_order,
  included_in = excluded.included_in, purchasable = excluded.purchasable, updated_at = now();

-- 4. One purchasable Couples Experience. The builder's Couples choice and the catalog add-on are the same product; the
--    legacy pricing_config fields mirror the add-on so no screen can show a second price.
update public.pricing_config set
  couples_upgrade_name = 'Couples Experience',
  couples_upgrade_description = 'Your own Couples experience, billed to you alone. Link with your partner by mutual consent; your partner does not inherit your benefits.',
  couples_upgrade_monthly_cents = 1999,
  updated_at = now();

create or replace function public.sync_couples_addon_price()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.slug = 'couples-experience' then
    update public.pricing_config set couples_upgrade_name = new.name, couples_upgrade_monthly_cents = new.price_cents, updated_at = now();
  end if;
  return new;
end $$;
drop trigger if exists sync_couples_addon_price on public.membership_addons;
create trigger sync_couples_addon_price after insert or update of name, price_cents on public.membership_addons
  for each row execute function public.sync_couples_addon_price();

-- 5. Entitlements are individual. Whether an add-on is included in a package, and which add-ons a member holds: included
--    by their OWN current membership, or purchased on their OWN current subscription. Never through a partner.
create or replace function public.addon_included(p_addon text, p_package text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.membership_addons a where a.slug = p_addon and p_package = any (a.included_in));
$$;
grant execute on function public.addon_included(text, text) to anon, authenticated, service_role;

create or replace function public.member_addons(p uuid)
returns text[] language plpgsql stable security definer set search_path = public as $$
declare r text[];
begin
  if auth.uid() is not null and auth.uid() <> p and not public.is_staff() then
    raise exception 'Not allowed';
  end if;
  select coalesce(array_agg(distinct a.slug order by a.slug), '{}') into r
  from public.membership_addons a
  where exists (
    select 1 from public.subscriptions s
    where s.user_id = p and s.kind = 'member' and s.status in ('active', 'trialing')
      and (s.tier_slug = any (a.included_in)
           or a.slug = any (coalesce(s.addons, '{}'))
           or (a.slug = 'couples-experience' and s.couples_upgrade)));
  return r;
end $$;
revoke all on function public.member_addons(uuid) from public, anon;
grant execute on function public.member_addons(uuid) to authenticated, service_role;

-- 6. No inherited partner access. Accepting an invitation links two accounts and nothing more; each partner keeps only
--    what they hold themselves. Every other step of accepting is unchanged.
create or replace function relationships.accept_partner_invitation(token text)
returns uuid language plpgsql security definer set search_path = public, relationships, extensions as $$
declare inv relationships.partner_invitations;
declare me citext;
begin
  select email into me from public.profiles where id = auth.uid();
  select * into inv from relationships.partner_invitations
    where token_hash = encode(digest(token, 'sha256'), 'hex') and status = 'pending'
    for update;
  if inv.id is null or inv.expires_at < now() then
    raise exception 'This invitation is not valid';
  end if;
  if me is null or me <> inv.invitee_email then
    raise exception 'This invitation was sent to a different email address';
  end if;
  insert into relationships.couple_members (couple_id, user_id) values (inv.couple_id, auth.uid());
  update relationships.partner_invitations set status = 'accepted' where id = inv.id;
  update relationships.profiles set track = 'couple', is_visible = false where user_id in (auth.uid(), inv.inviter_id);
  -- Directive 52 §2: no inherited Couples, Executive or Elite benefits. Each partner purchases their own.
  return inv.couple_id;
end;
$$;

-- Withdraw only access that was inherited from a partner's upgrade. Subscription and owner grants are untouched.
update public.experience_access set status = 'revoked' where source = 'couples_upgrade' and status = 'active';

-- 7. Public catalog: add-ons carry what includes them and whether they are sold yet. Professional provider prices are
--    withheld until the founder approves them (directive 52 §7); without a price, provider checkout cannot start.
create or replace function public.get_public_pricing(preview boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  cfg public.pricing_config;
  show_prices boolean;
  couples_cents integer := (select price_cents from public.membership_addons where slug = 'couples-experience' and is_active);
begin
  select * into cfg from public.pricing_config limit 1;
  show_prices := cfg.is_published or (preview and public.can_preview_pricing());
  return jsonb_build_object(
    'published', cfg.is_published,
    'preview', show_prices and not cfg.is_published,
    'currency', cfg.currency,
    'annual_months_charged', case when show_prices then cfg.annual_months_charged end,
    'minimum_member_age', public.setting_int('minimum_member_age', 40),
    'couples_upgrade', jsonb_build_object(
      'name', cfg.couples_upgrade_name,
      'description', cfg.couples_upgrade_description,
      'monthly_price_cents', case when show_prices then coalesce(couples_cents, cfg.couples_upgrade_monthly_cents) end),
    'referral_reward', cfg.referral_reward_description,
    'experiences', coalesce((select jsonb_agg(jsonb_build_object(
        'experience', e.experience, 'name', e.name, 'subtitle', e.subtitle, 'description', e.description, 'benefits', e.benefits)
        order by e.sort_order) from public.experience_offerings e where e.is_active), '[]'::jsonb),
    'packages', coalesce((select jsonb_agg(jsonb_build_object(
        'slug', p.slug, 'name', p.name, 'tagline', p.tagline, 'description', p.description, 'category', p.category,
        'experiences', p.experiences, 'love_track', p.love_track, 'benefits', p.benefits, 'highlight', p.highlight, 'all_access', p.all_access,
        'monthly_price_cents', case when show_prices then p.monthly_price_cents end,
        'annual_price_cents', case when show_prices then p.annual_price_cents end,
        'annual_months_charged', case when show_prices then p.annual_months_charged end,
        'onboarding_fee_cents', case when show_prices then p.onboarding_fee_cents end)
        order by p.sort_order) from public.membership_packages p where p.is_active), '[]'::jsonb),
    'addons', coalesce((select jsonb_agg(jsonb_build_object(
        'slug', a.slug, 'name', a.name, 'description', a.description, 'billing', a.billing, 'audience', a.audience,
        'requires_experience', a.requires_experience, 'eligibility', a.eligibility,
        'included_in', a.included_in, 'purchasable', a.purchasable,
        'price_cents', case when show_prices then a.price_cents end)
        order by a.sort_order) from public.membership_addons a where a.is_active), '[]'::jsonb),
    'professional_packages', coalesce((select jsonb_agg(jsonb_build_object(
        'slug', p.slug, 'name', p.name, 'description', p.description, 'eligible_types', p.eligible_types,
        'benefits', p.benefits, 'eligibility', p.eligibility,
        'monthly_price_cents', null,
        'onboarding_fee_cents', null)
        order by p.sort_order) from public.professional_packages p where p.is_active), '[]'::jsonb)
  );
end;
$$;
grant execute on function public.get_public_pricing(boolean) to anon, authenticated;

-- 7b. One membership subscription per member: checkout asks the database before creating a Stripe session, so a second
--     membership (which would bill the same experiences twice) can never start. Server-only.
create or replace function public.can_start_membership_checkout(p uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select not exists (select 1 from public.subscriptions s
                     where s.user_id = p and s.kind = 'member' and s.status in ('active', 'trialing', 'past_due'));
$$;
revoke all on function public.can_start_membership_checkout(uuid) from public, anon, authenticated;
grant execute on function public.can_start_membership_checkout(uuid) to service_role;

-- 8. Development Tracker (directive 52). Honest stages: built and tested in the security suite; nothing is merged,
--    deployed or operational until it is. The catalog is NOT complete until Sandbox checkout and activation are tested.
insert into public.dev_tracker (key, area, title, detail, status, next_step, sort_order, designed, built, tests_passed, merged, deployed, operational, awaiting) values
  ('d52-pricing', 'Membership', 'Directive 52 approved membership prices',
   'Singles $39.99, Professional $49.99, Dual Society $69.99, Executive Private $99.99, Elite Concierge $249.99; annual = 10 months.',
   'built', 'Apply the migration with a time-limited write credential; verify the membership page.', 520, true, true, true, false, false, false, 'owner'),
  ('d52-couples-individual', 'Membership', 'Couples Experience: individual $19.99 add-on; joint model retired',
   'Joint Couples Membership retired from enrollment; one purchasable Couples Experience; included in Elite; no inherited partner access. Relationship records untouched. Seven partner scenarios tested (v67).',
   'built', 'Journey allowance inheritance correction (ChatGPT Work); Sandbox checkout test.', 521, true, true, true, false, false, false, 'owner'),
  ('d52-addon-catalog', 'Membership', 'Build Your Own Membership catalog (seven add-ons)',
   'All seven approved add-ons listed with prices and what includes them; included add-ons never charged. CONNECT 360, My Intelligence Office, Capital & Funding and Career Advancement are shown but not sold until their contents are confirmed.',
   'awaiting_owner_approval', 'Founder: confirm CONNECT 360 overlaps and Career Advancement contents; then Sandbox checkout, activation and access tests.', 522, true, true, true, false, false, false, 'owner'),
  ('d52-provider-pricing', 'Professionals', 'Provider pricing withheld until approved',
   'Public catalog returns no provider prices; provider checkout cannot start without an approved price.',
   'built', 'Founder: approve the combined hosting and booking fee.', 523, true, true, true, false, false, false, 'owner')
on conflict (key) do update set detail = excluded.detail, status = excluded.status, next_step = excluded.next_step, built = excluded.built, tests_passed = excluded.tests_passed;
