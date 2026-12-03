-- Directive 53 §§2–3: Annual Photograph Refresh and Photograph Customization.
-- Members 01–06 hold Free, Singles, Professional, Dual Society, Executive Private and Elite Concierge; 01 and 02 are
-- also used for the photograph scenarios (both on a paid membership so they take part in Connect).
reset role;
reset request.jwt.claim.sub;
insert into public.test_signups (email) select 'v69-' || n || '@example.com' from generate_series(1, 7) n;
insert into auth.users (id, email, raw_user_meta_data)
  select ('00000000-0000-0000-0000-0000000069' || lpad(n::text, 2, '0'))::uuid, 'v69-' || n || '@example.com',
         jsonb_build_object('date_of_birth', '1980-01-01', 'display_name', 'V69 member ' || n)
  from generate_series(1, 7) n;
insert into public.subscriptions (user_id, status, kind, tier_slug, experiences, couples_upgrade, addons, amount_cents, stripe_subscription_id) values
  ('00000000-0000-0000-0000-000000006902', 'active', 'member', 'personal-society', '{relationships}', false, '{}', 3999, 'sub_v69_02'),
  ('00000000-0000-0000-0000-000000006903', 'active', 'member', 'professional-society', '{business}', false, '{}', 4999, 'sub_v69_03'),
  ('00000000-0000-0000-0000-000000006904', 'active', 'member', 'dual-society', '{business,relationships}', false, '{}', 6999, 'sub_v69_04'),
  ('00000000-0000-0000-0000-000000006905', 'active', 'member', 'executive-private', '{business,counseling,relationships}', false, '{}', 9999, 'sub_v69_05'),
  ('00000000-0000-0000-0000-000000006906', 'active', 'member', 'elite-concierge', '{business,counseling,relationships}', false, '{}', 24999, 'sub_v69_06'),
  ('00000000-0000-0000-0000-000000006907', 'active', 'member', 'professional-society', '{business}', false, '{}', 4999, 'sub_v69_07');
-- Paid access to Connect (as granted by an active membership).
insert into public.experience_access (user_id, experience, status, source) values
  ('00000000-0000-0000-0000-000000006903', 'business', 'active', 'comp'), ('00000000-0000-0000-0000-000000006907', 'business', 'active', 'comp');
update public.profiles set identity_verified_at = now() where id = '00000000-0000-0000-0000-000000006903';
-- Member 03's photograph (uploaded file + gallery entry) and member 07 as the viewer.
insert into storage.objects (bucket_id, name) values
  ('member-photos', 'u/00000000-0000-0000-0000-000000006903/aaaaaaaa-0000-0000-0000-000000006903.webp'),
  ('member-photos', 'u/00000000-0000-0000-0000-000000006903/profile/bbbbbbbb-0000-0000-0000-000000006903.webp'),
  ('member-photos', 'u/00000000-0000-0000-0000-000000006901/profile/cccccccc-0000-0000-0000-000000006901.webp');
insert into public.social_photos (user_id, path, visibility) values
  ('00000000-0000-0000-0000-000000006903', 'u/00000000-0000-0000-0000-000000006903/aaaaaaaa-0000-0000-0000-000000006903.webp', 'members');
insert into public.social_profiles (user_id, discoverable, avatar_path) values
  ('00000000-0000-0000-0000-000000006903', true, 'u/00000000-0000-0000-0000-000000006903/aaaaaaaa-0000-0000-0000-000000006903.webp'),
  ('00000000-0000-0000-0000-000000006907', true, null);

\echo 'v69-1) Choosing a profile photo records its date; a current photograph is visible to another member (expect 1|t, t|t):'
select count(*), bool_and(confirmed_at > now() - interval '1 minute') from public.profile_photos where user_id = '00000000-0000-0000-0000-000000006903';
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000006907';
select (select avatar_path is not null from public.social_directory(array['00000000-0000-0000-0000-000000006903']::uuid[], null, 10)),
       public.social_can_open_file(auth.uid(), 'u/00000000-0000-0000-0000-000000006903/aaaaaaaa-0000-0000-0000-000000006903.webp');
reset role;
reset request.jwt.claim.sub;

\echo 'v69-2) Thirteen months later the photograph is withheld from other members: directory, gallery and storage (expect t|f|f, 0):'
update public.profile_photos set confirmed_at = now() - interval '13 months' where user_id = '00000000-0000-0000-0000-000000006903';
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000006907';
select (select avatar_path is null from public.social_directory(array['00000000-0000-0000-0000-000000006903']::uuid[], null, 10)),
       public.social_can_open_file(auth.uid(), 'u/00000000-0000-0000-0000-000000006903/aaaaaaaa-0000-0000-0000-000000006903.webp'),
       public.social_can_open_file(auth.uid(), 'u/00000000-0000-0000-0000-000000006903/profile/bbbbbbbb-0000-0000-0000-000000006903.webp');
select count(*) from public.social_photos where user_id = '00000000-0000-0000-0000-000000006903';
reset role;
reset request.jwt.claim.sub;

\echo 'v69-3) The member still sees their own expired photograph and is told it needs a refresh (expect t|f|t):'
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000006903';
select public.social_can_open_file(auth.uid(), 'u/00000000-0000-0000-0000-000000006903/aaaaaaaa-0000-0000-0000-000000006903.webp'),
       (public.my_profile_photo()->>'current')::boolean, public.my_profile_photo()->>'path' is not null;
reset role;
reset request.jwt.claim.sub;

\echo 'v69-4) An expired photograph never restricts membership, matchmaking or Connect (expect t|t|t|active):'
select public.matchmaking_eligible('00000000-0000-0000-0000-000000006903'), public.has_paid_membership('00000000-0000-0000-0000-000000006903'),
       public.social_member('00000000-0000-0000-0000-000000006903'),
       (select status from public.subscriptions where user_id = '00000000-0000-0000-0000-000000006903');

\echo 'v69-5) Background choices never restart the photograph''s year: blur, then a digital background (expect t|digital|t):'
insert into public.member_photo_backgrounds (user_id, background_id)
  select '00000000-0000-0000-0000-000000006903', id from public.photo_background_catalog where slug = 'ocean-blue';
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000006903';
select public.set_photo_background('blur');
select public.set_photo_background('digital', (select id from public.member_photo_backgrounds where user_id = auth.uid()));
reset role;
reset request.jwt.claim.sub;
select confirmed_at < now() - interval '12 months', background_mode, background_changed_at is not null from public.profile_photos where user_id = '00000000-0000-0000-0000-000000006903';

\echo 'v69-6) A new photograph restarts the year and returns it to other members; members cannot set their own date (expect t, error, t, 0):'
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000006903';
select public.set_profile_photo('u/00000000-0000-0000-0000-000000006903/profile/bbbbbbbb-0000-0000-0000-000000006903.webp') > now() + interval '11 months';
update public.profile_photos set confirmed_at = now() + interval '5 years' where user_id = auth.uid();
reset role;
reset request.jwt.claim.sub;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000006907';
select public.social_can_open_file(auth.uid(), 'u/00000000-0000-0000-0000-000000006903/profile/bbbbbbbb-0000-0000-0000-000000006903.webp');
reset role;
reset request.jwt.claim.sub;
select count(*) from public.profile_photos where user_id = '00000000-0000-0000-0000-000000006903' and confirmed_at > now() + interval '1 day';

\echo 'v69-7) Enrollment: an account without a membership may store and set its own profile photograph, but not another''s (expect t, error):'
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000006901';
select public.set_profile_photo('u/00000000-0000-0000-0000-000000006901/profile/cccccccc-0000-0000-0000-000000006901.webp') is not null;
select public.set_profile_photo('u/00000000-0000-0000-0000-000000006903/profile/bbbbbbbb-0000-0000-0000-000000006903.webp');
reset role;
reset request.jwt.claim.sub;

\echo 'v69-8) Digital backgrounds per membership: Free 5, Singles 8, Professional 10, Dual Society 12, Executive Private 15, Elite Concierge 20 (expect 5,8,10,12,15,20):'
select string_agg(public.photo_background_limit(('00000000-0000-0000-0000-0000000069' || lpad(n::text, 2, '0'))::uuid)::text, ',' order by n) from generate_series(1, 6) n;

\echo 'v69-9) The numbers are owner data: members cannot change them (expect no rows changed: 8):'
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000006902';
update public.photo_background_limits set max_backgrounds = 100 where package_slug = 'personal-society';
reset role;
reset request.jwt.claim.sub;
select max_backgrounds from public.photo_background_limits where package_slug = 'personal-society';

\echo 'v69-10) A Free member may save 5 digital backgrounds and no more, and can always keep the original or blur (expect 5, error, t):'
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000006901';
insert into public.member_photo_backgrounds (user_id, background_id)
  select auth.uid(), id from public.photo_background_catalog where slug in ('ivory-studio', 'champagne-gold', 'espresso', 'evening-burgundy', 'garden-green');
select count(*) from public.member_photo_backgrounds where user_id = auth.uid();
insert into public.member_photo_backgrounds (user_id, background_id) select auth.uid(), id from public.photo_background_catalog where slug = 'ocean-blue';
select public.set_photo_background('blur');
select public.set_photo_background('original');
select background_mode = 'original' from public.profile_photos where user_id = auth.uid();
reset role;
reset request.jwt.claim.sub;

\echo 'v69-11) Downgrade keeps every saved background; those beyond the new number are kept but not selectable (expect 7, then 7|5|f|t):'
insert into public.member_photo_backgrounds (user_id, background_id, created_at)
  select '00000000-0000-0000-0000-000000006902', id, now() - make_interval(mins => 100 - sort_order) from public.photo_background_catalog;
select count(*) from public.member_photo_backgrounds where user_id = '00000000-0000-0000-0000-000000006902';
update public.subscriptions set status = 'canceled' where user_id = '00000000-0000-0000-0000-000000006902';
select (select count(*) from public.member_photo_backgrounds where user_id = '00000000-0000-0000-0000-000000006902'),
       (select count(*) from public.member_photo_backgrounds b where b.user_id = '00000000-0000-0000-0000-000000006902' and public.photo_background_selectable(b.user_id, b.id)),
       public.photo_background_selectable('00000000-0000-0000-0000-000000006902', (select b.id from public.member_photo_backgrounds b join public.photo_background_catalog c on c.id = b.background_id where b.user_id = '00000000-0000-0000-0000-000000006902' and c.slug = 'soft-gray')),
       public.photo_background_selectable('00000000-0000-0000-0000-000000006902', (select b.id from public.member_photo_backgrounds b join public.photo_background_catalog c on c.id = b.background_id where b.user_id = '00000000-0000-0000-0000-000000006902' and c.slug = 'ivory-studio'));

\echo 'v69-12) A processed photograph is refused while on-device processing is off; members cannot open the reminder list (expect error, error):'
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000006901';
select public.set_photo_background('blur', null, 'u/00000000-0000-0000-0000-000000006901/profile/cccccccc-0000-0000-0000-000000006901.webp');
select * from public.photo_refresh_reminders_due();
reset role;
reset request.jwt.claim.sub;

\echo 'v69-13) Reminders are off by default; with them on, the 30-day and then the 7-day reminder fall due once each (expect 0, 30, 7, 0):'
update public.profile_photos set confirmed_at = now() - interval '12 months' + interval '20 days' where user_id = '00000000-0000-0000-0000-000000006901';
select count(*) from public.photo_refresh_reminders_due() where user_id = '00000000-0000-0000-0000-000000006901';
update public.platform_settings set value = 'true' where key = 'photo_refresh_reminders_enabled';
select days_before from public.photo_refresh_reminders_due() where user_id = '00000000-0000-0000-0000-000000006901';
insert into public.photo_refresh_reminders (user_id, confirmed_at, days_before)
  select user_id, confirmed_at, 30 from public.profile_photos where user_id = '00000000-0000-0000-0000-000000006901';
select days_before from public.photo_refresh_reminders_due(now() + interval '15 days') where user_id = '00000000-0000-0000-0000-000000006901';
insert into public.photo_refresh_reminders (user_id, confirmed_at, days_before)
  select user_id, confirmed_at, 7 from public.profile_photos where user_id = '00000000-0000-0000-0000-000000006901';
select count(*) from public.photo_refresh_reminders_due(now() + interval '15 days') where user_id = '00000000-0000-0000-0000-000000006901';
update public.platform_settings set value = 'false' where key = 'photo_refresh_reminders_enabled';
