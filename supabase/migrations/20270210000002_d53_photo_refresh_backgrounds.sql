-- Directive 53 §2 (Annual Photograph Refresh) and §3 (Photograph Customization), completing directive 52 §5.
--
-- §2  A member's current photograph is recorded with the date they confirmed it (profile_photos.confirmed_at). It expires
--     12 months later (platform setting photo_refresh_months). An expired photograph is withheld from every OTHER member
--     by the database itself — the member directory (social_directory, used by profiles, cards, messages, circles, events
--     and the feed) and the storage rule that decides who may open a file — and the site shows the branded question mark.
--     The member always still sees their own photograph, with a gentle refresh prompt. Nothing here touches memberships,
--     matchmaking eligibility, paid privileges or identity verification: an expired photograph only changes what is shown.
--
-- §3  Owner-editable numbers of digital backgrounds per membership, an owner-managed background catalog, the member's
--     saved backgrounds, and the background choice (original, blur or a labeled digital background). Only the background
--     changes: there is structurally no filter, retouching or appearance option. Changing the background never changes
--     confirmed_at (a trigger enforces it). A downgrade deletes nothing: saved backgrounds beyond the new number are kept
--     but cannot be newly selected until the member removes others or the number rises again.
--
-- Existing photographs (safe default): each existing profile photograph is dated from its upload (or the profile's last
-- update), but never earlier than 11 months before this migration, so nobody's photograph is hidden on day one and every
-- member has at least a month to refresh.

-- ─── Settings (owner-editable) ────────────────────────────────────────────────────────────────────────────────────
insert into public.platform_settings (key, value, description) values
  ('photo_refresh_months', '12', 'Directive 52/53: a profile photograph is current for this many months after the member confirms it.'),
  ('photo_refresh_reminder_days', '[30, 7]', 'PROPOSED reminder timing (days before a photograph expires). Awaiting founder approval.'),
  ('photo_refresh_reminders_enabled', 'false', 'Send photograph refresh reminder emails. Off until the founder approves the reminder timing.'),
  ('photo_background_on_device', 'false', 'On-device background processing (blur / digital background). Off until the founder approves the on-device proposal.')
on conflict (key) do nothing;

-- ─── The current photograph ───────────────────────────────────────────────────────────────────────────────────────
create table public.photo_background_catalog (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]{2,40}$'),
  name text not null check (char_length(name) between 2 and 80),
  -- Backgrounds are simple branded gradients (no stock imagery, no storage, no third party).
  color_from text not null check (color_from ~ '^#[0-9a-fA-F]{6}$'),
  color_to text not null check (color_to ~ '^#[0-9a-fA-F]{6}$'),
  is_active boolean not null default true,
  sort_order integer not null default 100,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
insert into public.photo_background_catalog (slug, name, color_from, color_to, sort_order) values
  ('ivory-studio', 'Ivory Studio', '#F8F3E9', '#E8D9C5', 10),
  ('champagne-gold', 'Champagne Gold', '#E9D8B4', '#C5A572', 20),
  ('espresso', 'Espresso', '#4A4038', '#211C18', 30),
  ('evening-burgundy', 'Evening Burgundy', '#9B3A52', '#781F35', 40),
  ('garden-green', 'Garden Green', '#A8BFA0', '#5E7A57', 50),
  ('ocean-blue', 'Ocean Blue', '#A9C4D8', '#3F6E8C', 60),
  ('soft-gray', 'Soft Gray', '#E4E2DF', '#A9A6A1', 70);

create table public.member_photo_backgrounds (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  background_id uuid not null references public.photo_background_catalog (id),
  created_at timestamptz not null default now(),
  unique (user_id, background_id)
);

create table public.profile_photos (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  path text not null check (path ~ '^u/[0-9a-f-]{36}/(profile/)?[0-9a-f-]{36}\.(webp|jpg|jpeg|png)$'),
  -- When the member confirmed this as a current photograph. Set only when a NEW photograph is chosen.
  confirmed_at timestamptz not null default now(),
  background_mode text not null default 'original' check (background_mode in ('original', 'blur', 'digital')),
  background_id uuid references public.member_photo_backgrounds (id) on delete set null,
  -- The on-device processed version (only the background changed). Null: the original is shown.
  display_path text check (display_path is null or display_path ~ '^u/[0-9a-f-]{36}/profile/[0-9a-f-]{36}\.(webp|jpg|jpeg|png)$'),
  background_changed_at timestamptz,
  updated_at timestamptz not null default now(),
  check (split_part(path, '/', 2) = user_id::text),
  check (display_path is null or split_part(display_path, '/', 2) = user_id::text)
);
create index profile_photos_path on public.profile_photos (path);
create index profile_photos_display_path on public.profile_photos (display_path) where display_path is not null;

-- Changing the background, or anything else a member does, never changes the photograph's date; only a new photograph
-- does. (Only maintenance run without a member session, such as these migrations and the security tests, may adjust it.)
create or replace function public.guard_profile_photo_date()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and new.path is not distinct from old.path then new.confirmed_at := old.confirmed_at; end if;
  new.updated_at := now();
  return new;
end $$;
create trigger guard_profile_photo_date before update on public.profile_photos for each row execute function public.guard_profile_photo_date();

create or replace function public.photo_expires_at(confirmed timestamptz)
returns timestamptz language sql stable security definer set search_path = public as $$
  select confirmed + make_interval(months => greatest(1, public.setting_int('photo_refresh_months', 12)));
$$;

-- The photograph another person may see: the owner always sees their own; others only a current one.
create or replace function public.profile_photo_for(viewer uuid, target uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce(pp.display_path, pp.path) from public.profile_photos pp
  where pp.user_id = target and viewer is not null and (viewer = target or public.photo_expires_at(pp.confirmed_at) > now());
$$;
revoke all on function public.profile_photo_for(uuid, uuid) from public, anon, authenticated;
revoke all on function public.photo_expires_at(timestamptz) from public, anon;
grant execute on function public.photo_expires_at(timestamptz) to authenticated, service_role;

-- Keep the record in step with the profile photo chosen in My Story (existing upload and "Profile" buttons).
-- Choosing an earlier gallery photograph keeps that photograph's own upload date: an old photo cannot restart the year.
create or replace function public.sync_profile_photo()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.avatar_path is not distinct from old.avatar_path then return new; end if;
  if new.avatar_path is null then
    if tg_op = 'UPDATE' then delete from public.profile_photos where user_id = new.user_id and path = old.avatar_path; end if;
    return new;
  end if;
  if exists (select 1 from public.profile_photos where user_id = new.user_id and path = new.avatar_path) then return new; end if;
  insert into public.profile_photos (user_id, path, confirmed_at)
  values (new.user_id, new.avatar_path,
          coalesce((select ph.created_at from public.social_photos ph where ph.user_id = new.user_id and ph.path = new.avatar_path), now()))
  on conflict (user_id) do update set path = excluded.path, confirmed_at = excluded.confirmed_at, background_mode = 'original',
    background_id = null, display_path = null, background_changed_at = null;
  return new;
end $$;
create trigger sync_profile_photo after insert or update of avatar_path on public.social_profiles
  for each row execute function public.sync_profile_photo();

-- Existing photographs: dated from upload, but never hidden on day one (at least a month remains).
insert into public.profile_photos (user_id, path, confirmed_at)
select sp.user_id, sp.avatar_path, greatest(coalesce(ph.created_at, sp.updated_at), now() - interval '11 months')
from public.social_profiles sp
left join public.social_photos ph on ph.user_id = sp.user_id and ph.path = sp.avatar_path
where sp.avatar_path ~ '^u/[0-9a-f-]{36}/(profile/)?[0-9a-f-]{36}\.(webp|jpg|jpeg|png)$' and split_part(sp.avatar_path, '/', 2) = sp.user_id::text
on conflict (user_id) do nothing;

-- Set a NEW current photograph (enrollment and voluntary updates). The file must already be in the member's own folder.
-- Never calls or requires identity verification.
create or replace function public.set_profile_photo(p_path text)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Please sign in.'; end if;
  if p_path is null or split_part(p_path, '/', 2) <> uid::text
     or not exists (select 1 from storage.objects o where o.bucket_id = 'member-photos' and o.name = p_path) then
    raise exception 'Photograph not found.';
  end if;
  insert into public.profile_photos (user_id, path, confirmed_at) values (uid, p_path, now())
  on conflict (user_id) do update set path = excluded.path, confirmed_at = now(), background_mode = 'original',
    background_id = null, display_path = null, background_changed_at = null;
  -- A new photograph is a new date even when the path matches (the date guard keeps dates only for unchanged paths).
  update public.social_profiles set avatar_path = p_path where user_id = uid and avatar_path is distinct from p_path;
  return public.photo_expires_at(now());
end $$;
revoke all on function public.set_profile_photo(text) from public, anon;
grant execute on function public.set_profile_photo(text) to authenticated;

-- The member's own photograph status (for the refresh prompt and the background choice).
create or replace function public.my_profile_photo()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('path', pp.path, 'display_path', pp.display_path, 'confirmed_at', pp.confirmed_at,
    'expires_at', public.photo_expires_at(pp.confirmed_at), 'current', public.photo_expires_at(pp.confirmed_at) > now(),
    'background_mode', pp.background_mode, 'background_id', pp.background_id)
  from public.profile_photos pp where pp.user_id = auth.uid();
$$;
revoke all on function public.my_profile_photo() from public, anon;
grant execute on function public.my_profile_photo() to authenticated;

-- ─── Withhold expired photographs from other members (server-side) ──────────────────────────────────────────────────
-- 1. The directory every member-facing list and card uses.
create or replace function public.social_directory(p_ids uuid[] DEFAULT NULL::uuid[], p_seeking text DEFAULT NULL::text, p_limit integer DEFAULT 60)
 RETURNS TABLE(user_id uuid, display_name text, headline text, bio text, city text, region text, country text, interests text[], seeking text[], avatar_path text, elite boolean, connection_status text, connection_direction text, shared_interests integer, shared_circles integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with me as (select auth.uid() id)
  select p.id, p.display_name, sp.headline, sp.bio,
    case when sp.show_location then sp.city end, case when sp.show_location then sp.region end, case when sp.show_location then sp.country end,
    sp.interests, sp.seeking, public.profile_photo_for((select id from me), p.id),
    public.social_is_elite(p.id),
    (select c.status from public.social_connections c where least(c.requester_id, c.addressee_id) = least(p.id, (select id from me)) and greatest(c.requester_id, c.addressee_id) = greatest(p.id, (select id from me))),
    (select case when c.requester_id = (select id from me) then 'sent' else 'received' end from public.social_connections c where least(c.requester_id, c.addressee_id) = least(p.id, (select id from me)) and greatest(c.requester_id, c.addressee_id) = greatest(p.id, (select id from me))),
    (select count(*)::int from unnest(sp.interests) x where x = any(coalesce((select s2.interests from public.social_profiles s2 where s2.user_id = auth.uid()), '{}'::text[]))),
    (select count(*)::int from public.social_circle_members a join public.social_circle_members b on a.circle_id = b.circle_id where a.user_id = p.id and b.user_id = (select id from me))
  from public.profiles p join public.social_profiles sp on sp.user_id = p.id
  where public.social_member((select id from me)) and p.status = 'active' and p.id <> (select id from me)
    and not public.is_blocked_between((select id from me), p.id)
    and public.social_profile_visible((select id from me), p.id, sp.profile_visibility)
    and (p_ids is not null and p.id = any(p_ids)
         or p_ids is null and sp.discoverable and (p_seeking is null or p_seeking = any(sp.seeking))
            -- Couples friendship is between couples only.
            and (p_seeking is distinct from 'couples_friendship' or (
                 exists (select 1 from relationships.couple_members m where m.user_id = p.id)
                 and exists (select 1 from relationships.couple_members m where m.user_id = (select id from me)))))
  order by 14 desc, 15 desc, p.display_name
  limit least(coalesce(p_limit, 60), 200);
$function$;

-- 2. Gallery: an expired profile photograph is not shown in the member's gallery to others either.
create or replace function public.social_can_see_photo(p uuid, ph public.social_photos)
returns boolean language sql stable security definer set search_path = public as $$
  select p is not null and (ph.user_id = p or (
    ph.status = 'active' and public.social_member(p) and not public.is_blocked_between(p, ph.user_id)
    and case ph.visibility when 'members' then true when 'connections' then public.social_connected(p, ph.user_id) else false end
    and not exists (select 1 from public.profile_photos pp where pp.user_id = ph.user_id and pp.path = ph.path
                    and public.photo_expires_at(pp.confirmed_at) <= now())));
$$;

-- 3. Storage: a profile photograph file opens for others only while it is current (signed links depend on this).
create or replace function public.social_can_open_file(p uuid, file_path text)
returns boolean language sql stable security definer set search_path = public as $$
  select split_part(file_path, '/', 2) = p::text
    or exists (select 1 from public.social_photos ph where ph.path = file_path and public.social_can_see_photo(p, ph))
    or exists (select 1 from public.profile_photos pp where (pp.path = file_path or pp.display_path = file_path)
               and public.profile_photo_for(p, pp.user_id) = file_path and public.social_member(p) and not public.is_blocked_between(p, pp.user_id))
    or exists (select 1 from public.social_posts x where x.photo_path = file_path and public.social_can_see_post(p, x))
    or exists (select 1 from public.social_events e where e.photo_path = file_path and public.social_can_see_event(p, e));
$$;

-- Enrollment: every account may store its own profile photograph (u/<own id>/profile/...) before a membership starts.
-- Other photographs still need a paid membership or trial.
drop policy "member photos need paid membership or trial" on storage.objects;
create policy "member photos need paid membership or trial" on storage.objects as restrictive for insert to authenticated
  with check (bucket_id <> 'member-photos' or public.social_member(auth.uid())
              or ((storage.foldername(name))[2] = auth.uid()::text and (storage.foldername(name))[3] = 'profile'));

-- ─── Photograph Customization: numbers per membership (owner-editable) ──────────────────────────────────────────────
create table public.photo_background_limits (
  package_slug text primary key check (package_slug ~ '^[a-z0-9-]{2,40}$'),
  label text not null,
  max_backgrounds integer not null check (max_backgrounds between 0 and 100),
  sort_order integer not null default 100,
  updated_at timestamptz not null default now()
);
-- Free 5 and Elite 20 are approved; Singles 8, Professional 10, Dual Society 12, Executive Private 15 are proposed (directive 53 §3).
insert into public.photo_background_limits (package_slug, label, max_backgrounds, sort_order) values
  ('free', 'Free', 5, 10), ('personal-society', 'Singles', 8, 20), ('professional-society', 'Professional', 10, 30),
  ('dual-society', 'Dual Society', 12, 40), ('executive-private', 'Executive Private', 15, 50), ('elite-concierge', 'Elite Concierge', 20, 60);

-- The member's number: the highest of every active membership they hold (never lower than Free).
create or replace function public.photo_background_limit(p uuid)
returns integer language sql stable security definer set search_path = public as $$
  select coalesce(max(l.max_backgrounds), 5) from public.photo_background_limits l
  where l.package_slug = 'free'
     or (l.package_slug = 'elite-concierge' and public.social_is_elite(p))
     or exists (select 1 from public.subscriptions s where s.user_id = p and s.kind = 'member'
                and s.status in ('active', 'trialing') and s.tier_slug = l.package_slug);
$$;
revoke all on function public.photo_background_limit(uuid) from public, anon;
grant execute on function public.photo_background_limit(uuid) to authenticated, service_role;

-- Saving more backgrounds than the membership includes is refused; nothing already saved is ever removed by a downgrade.
create or replace function public.guard_member_photo_background()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.photo_background_catalog c where c.id = new.background_id and c.is_active) then
    raise exception 'That background is not available.';
  end if;
  if (select count(*) from public.member_photo_backgrounds where user_id = new.user_id) >= public.photo_background_limit(new.user_id) then
    raise exception 'You have saved the number of digital backgrounds included with your membership.';
  end if;
  return new;
end $$;
create trigger guard_member_photo_background before insert on public.member_photo_backgrounds for each row execute function public.guard_member_photo_background();

-- After a downgrade, the earliest saved backgrounds up to the new number stay selectable; later ones are kept, not deleted.
create or replace function public.photo_background_selectable(p uuid, p_saved uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select r.n <= public.photo_background_limit(p) and c.is_active
    from (select b.id, b.background_id, row_number() over (order by b.created_at, b.id) n from public.member_photo_backgrounds b where b.user_id = p) r
    join public.photo_background_catalog c on c.id = r.background_id where r.id = p_saved), false);
$$;
revoke all on function public.photo_background_selectable(uuid, uuid) from public, anon;
grant execute on function public.photo_background_selectable(uuid, uuid) to authenticated, service_role;

-- Choose the background: original, blur or a saved digital background. Never changes the photograph's date.
-- A processed version is accepted only from the member's own folder, and only when on-device processing is switched on.
create or replace function public.set_photo_background(p_mode text, p_saved uuid default null, p_display_path text default null)
returns void language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Please sign in.'; end if;
  if p_mode not in ('original', 'blur', 'digital') then raise exception 'Choose original, blur or a digital background.'; end if;
  if not exists (select 1 from public.profile_photos where user_id = uid) then raise exception 'Add your current photograph first.'; end if;
  if p_mode = 'digital' and (p_saved is null or not public.photo_background_selectable(uid, p_saved)) then
    raise exception 'That background is not available with your membership.';
  end if;
  if p_display_path is not null and (p_mode = 'original'
       or not coalesce((select value = 'true'::jsonb from public.platform_settings where key = 'photo_background_on_device'), false)
       or split_part(p_display_path, '/', 2) <> uid::text
       or not exists (select 1 from storage.objects o where o.bucket_id = 'member-photos' and o.name = p_display_path)) then
    raise exception 'That processed photograph cannot be used.';
  end if;
  update public.profile_photos set background_mode = p_mode, background_id = case when p_mode = 'digital' then p_saved end,
    display_path = case when p_mode = 'original' then null else p_display_path end, background_changed_at = now()
  where user_id = uid;
end $$;
revoke all on function public.set_photo_background(text, uuid, text) from public, anon;
grant execute on function public.set_photo_background(text, uuid, text) to authenticated;

-- Labels: which of these members are shown with a digital background (so it is labeled wherever it appears).
create or replace function public.photo_digital_labels(p_ids uuid[])
returns setof uuid language sql stable security definer set search_path = public as $$
  select pp.user_id from public.profile_photos pp
  where pp.user_id = any (coalesce(p_ids, '{}'::uuid[])) and pp.background_mode = 'digital' and pp.display_path is not null
    and public.profile_photo_for(auth.uid(), pp.user_id) = pp.display_path and public.member_visible_to(auth.uid(), pp.user_id)
  limit 200;
$$;
revoke all on function public.photo_digital_labels(uuid[]) from public, anon;
grant execute on function public.photo_digital_labels(uuid[]) to authenticated;

-- ─── Refresh reminders (timing PROPOSED, off until the founder approves) ────────────────────────────────────────────
-- One row per reminder sent; append-only history.
create table public.photo_refresh_reminders (
  user_id uuid not null references public.profiles (id) on delete cascade,
  confirmed_at timestamptz not null,
  days_before integer not null check (days_before between 0 and 365),
  sent_at timestamptz not null default now(),
  primary key (user_id, confirmed_at, days_before)
);

-- Reminders due now: for each photograph, the nearest configured reminder whose window has opened, once per photograph.
create or replace function public.photo_refresh_reminders_due(p_now timestamptz default now())
returns table (user_id uuid, confirmed_at timestamptz, days_before integer, expires_at timestamptz)
language sql stable security definer set search_path = public as $$
  with days as (
    select d::int d from public.platform_settings s, jsonb_array_elements_text(case when jsonb_typeof(s.value) = 'array' then s.value else '[]'::jsonb end) d
    where s.key = 'photo_refresh_reminder_days'
  )
  select pp.user_id, pp.confirmed_at, x.d, public.photo_expires_at(pp.confirmed_at)
  from public.profile_photos pp
  join public.profiles p on p.id = pp.user_id and p.status = 'active'
  cross join lateral (select min(days.d) d from days
                      where public.photo_expires_at(pp.confirmed_at) - make_interval(days => days.d) <= p_now) x
  where coalesce((select value = 'true'::jsonb from public.platform_settings where key = 'photo_refresh_reminders_enabled'), false)
    and x.d is not null and public.photo_expires_at(pp.confirmed_at) > p_now
    and not exists (select 1 from public.photo_refresh_reminders r where r.user_id = pp.user_id and r.confirmed_at = pp.confirmed_at and r.days_before <= x.d);
$$;
revoke all on function public.photo_refresh_reminders_due(timestamptz) from public, anon, authenticated;
grant execute on function public.photo_refresh_reminders_due(timestamptz) to service_role;

-- ─── Access ─────────────────────────────────────────────────────────────────────────────────────────────────────────
alter table public.profile_photos enable row level security;
alter table public.photo_background_catalog enable row level security;
alter table public.photo_background_limits enable row level security;
alter table public.member_photo_backgrounds enable row level security;
alter table public.photo_refresh_reminders enable row level security;

create policy "own photograph" on public.profile_photos for select to authenticated using (user_id = auth.uid());
create policy "staff read photographs" on public.profile_photos for select to authenticated
  using (public.has_staff_role(array['owner', 'admin', 'moderator']::public.staff_role[]));
create policy "members read active backgrounds" on public.photo_background_catalog for select to authenticated using (is_active);
create policy "owner manages backgrounds" on public.photo_background_catalog for all to authenticated
  using (public.has_staff_role(array['owner']::public.staff_role[])) with check (public.has_staff_role(array['owner']::public.staff_role[]));
create policy "members read background numbers" on public.photo_background_limits for select to authenticated using (true);
create policy "owner edits background numbers" on public.photo_background_limits for update to authenticated
  using (public.has_staff_role(array['owner']::public.staff_role[])) with check (public.has_staff_role(array['owner']::public.staff_role[]));
create policy "own saved backgrounds" on public.member_photo_backgrounds for select to authenticated using (user_id = auth.uid());
create policy "save own backgrounds" on public.member_photo_backgrounds for insert to authenticated with check (user_id = auth.uid());
create policy "remove own backgrounds" on public.member_photo_backgrounds for delete to authenticated using (user_id = auth.uid());
create policy "own reminders" on public.photo_refresh_reminders for select to authenticated using (user_id = auth.uid());

revoke all on public.profile_photos, public.photo_background_catalog, public.photo_background_limits,
  public.member_photo_backgrounds, public.photo_refresh_reminders from anon, authenticated;
grant select on public.profile_photos, public.photo_background_catalog, public.photo_background_limits, public.photo_refresh_reminders to authenticated;
grant insert, update, delete on public.photo_background_catalog to authenticated;
grant update (max_backgrounds, updated_at) on public.photo_background_limits to authenticated;
grant select, insert, delete on public.member_photo_backgrounds to authenticated;
grant all on public.profile_photos, public.photo_background_catalog, public.photo_background_limits,
  public.member_photo_backgrounds, public.photo_refresh_reminders to service_role;

-- ─── Development tracker ────────────────────────────────────────────────────────────────────────────────────────────
insert into public.dev_tracker (key, area, title, detail, status, next_step, sort_order, designed, built, tests_passed, merged, deployed, operational, awaiting) values
  ('d53-photo-refresh', 'Profiles', 'Annual Photograph Refresh (directive 53 §2)',
   'Current photograph required at enrollment; expires 12 months after the member confirms a new one; expired photographs withheld from other members by the directory and storage rules and shown as the branded question mark; never restricts membership, matchmaking or paid privileges; separate from identity verification. Reminders 30/7 days built but off.',
   'awaiting_owner_approval', 'Founder: approve reminder timing (30 and 7 days proposed) and the feature name; then QA in Sandbox.', 532, true, true, true, false, false, false, 'owner'),
  ('d53-photo-backgrounds', 'Profiles', 'Photograph Customization (directive 53 §3)',
   'Owner-editable background numbers (Free 5, Singles 8, Professional 10, Dual Society 12, Executive Private 15, Elite Concierge 20), owner-managed catalog, original/blur always available, labeled digital backgrounds, downgrade keeps saved backgrounds. On-device processing proposed and switched off.',
   'awaiting_owner_approval', 'Founder: approve intermediate numbers, downgrade behavior, feature name and the on-device processing proposal.', 533, true, true, true, false, false, false, 'owner')
on conflict (key) do nothing;
