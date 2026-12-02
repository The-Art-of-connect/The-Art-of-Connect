-- Directive 52 rollback, generated from the pre-migration backup taken 2026-12-02T21:42:54.466539+00:00.
-- Restores every value the migration changed. Run as one transaction only if a rollback is decided.
begin;
update public.membership_packages set monthly_price_cents = 2999 where slug = 'professional-society';
update public.membership_packages set monthly_price_cents = 5999 where slug = 'dual-society';
update public.membership_packages set is_active = true where slug = 'couples-membership';
drop trigger if exists sync_couples_addon_price on public.membership_addons;
drop function if exists public.sync_couples_addon_price();
drop function if exists public.member_addons(uuid);
drop function if exists public.addon_included(text, text);
drop function if exists public.can_start_membership_checkout(uuid);  -- deploy the pre-#119 code first
delete from public.membership_addons where slug in ('couples-experience','singles-experience','professional-experience','connect-360','my-intelligence-office','capital-funding','career-advancement');
alter table public.membership_addons drop column if exists included_in, drop column if exists purchasable;
update public.pricing_config set couples_upgrade_name = 'Couples upgrade', couples_upgrade_description = 'Adds a second, secure login for your partner and your shared relationship space.', couples_upgrade_monthly_cents = null;
delete from public.dev_tracker where key in ('d52-pricing','d52-couples-individual','d52-addon-catalog','d52-provider-pricing');
-- Original function bodies, exactly as they were:
CREATE OR REPLACE FUNCTION relationships.accept_partner_invitation(token text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'relationships', 'extensions'
AS $function$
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

  -- If the inviter's membership includes the couples upgrade, the partner
  -- receives In Love access through it (no second subscription needed).
  if exists (select 1 from public.subscriptions s
             where s.user_id = inv.inviter_id and s.couples_upgrade
               and s.status in ('active', 'trialing', 'past_due')) then
    insert into public.experience_access (user_id, experience, status, source)
    values (auth.uid(), 'relationships', 'active', 'couples_upgrade')
    on conflict (user_id, experience) do update set status = 'active', source = 'couples_upgrade';
  end if;
  return inv.couple_id;
end;
$function$;
CREATE OR REPLACE FUNCTION public.get_public_pricing(preview boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  cfg public.pricing_config;
  show_prices boolean;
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
      'monthly_price_cents', case when show_prices then cfg.couples_upgrade_monthly_cents end),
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
        'price_cents', case when show_prices then a.price_cents end)
        order by a.sort_order) from public.membership_addons a where a.is_active), '[]'::jsonb),
    'professional_packages', coalesce((select jsonb_agg(jsonb_build_object(
        'slug', p.slug, 'name', p.name, 'description', p.description, 'eligible_types', p.eligible_types,
        'benefits', p.benefits, 'eligibility', p.eligibility,
        'monthly_price_cents', case when show_prices then p.monthly_price_cents end,
        'onboarding_fee_cents', case when show_prices then p.onboarding_fee_cents end)
        order by p.sort_order) from public.professional_packages p where p.is_active), '[]'::jsonb)
  );
end;
$function$;
delete from supabase_migrations.schema_migrations where version = '20270209000001';
commit;
