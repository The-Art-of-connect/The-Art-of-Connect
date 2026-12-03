-- Directive 53 §4: personal information protection. New detector categories, newly guarded tables, the approved public
-- business contact exemption (only in its own columns), the "private information" report reason, moderator removal,
-- and a refusal log that never holds the text. All people and details are fictional.
reset role;
reset request.jwt.claim.sub;
reset request.jwt.claims;
select value as v70_business_live from public.platform_settings where key = 'business_live' \gset
update public.platform_settings set value = 'true' where key = 'business_live';
insert into public.test_signups (email) select 'v70-' || n || '@example.com' from generate_series(1, 4) n;
insert into auth.users (id, email, raw_user_meta_data)
  select ('00000000-0000-0000-0000-0000000070' || lpad(n::text, 2, '0'))::uuid, 'v70-' || n || '@example.com',
         jsonb_build_object('date_of_birth', '1980-01-01', 'display_name', 'V70 member ' || n)
  from generate_series(1, 4) n;
-- 01 and 02: Professional Society members; 03: a moderator; 04: a member without the Professional Society.
insert into public.subscriptions (user_id, status, kind, tier_slug, experiences, stripe_subscription_id) values
  ('00000000-0000-0000-0000-000000007001', 'active', 'member', 'dual-society', '{business,relationships}', 'sub_v70_01'),
  ('00000000-0000-0000-0000-000000007002', 'active', 'member', 'dual-society', '{business,relationships}', 'sub_v70_02'),
  ('00000000-0000-0000-0000-000000007004', 'active', 'member', 'personal-society', '{relationships}', 'sub_v70_04');
insert into public.experience_access (user_id, experience, source) values
  ('00000000-0000-0000-0000-000000007001', 'business', 'subscription'), ('00000000-0000-0000-0000-000000007002', 'business', 'subscription'),
  ('00000000-0000-0000-0000-000000007001', 'relationships', 'subscription'), ('00000000-0000-0000-0000-000000007002', 'relationships', 'subscription'),
  ('00000000-0000-0000-0000-000000007004', 'relationships', 'subscription')
on conflict do nothing;
insert into public.staff_roles (user_id, role) values ('00000000-0000-0000-0000-000000007003', 'moderator');
insert into business.profiles (user_id, company, state, is_visible) values
  ('00000000-0000-0000-0000-000000007001', 'Fictional Lantern Bakery', 'GA', true), ('00000000-0000-0000-0000-000000007002', 'Fictional Ridge Advisory', 'TX', true);

\echo 'v70-1) New categories: home address, international phone, obfuscated email, precise location, social handle (expect address|phone|email|location|location|location|social|social|social):'
select array_to_string(public.shield_findings('I live at 42 Peachtree Street'), ',') || '|' || array_to_string(public.shield_findings('Reach me on +44 20 7946 0958'), ',')
  || '|' || array_to_string(public.shield_findings('jane at gmail dot com'), ',') || '|' || array_to_string(public.shield_findings('We are at 40.7128, -74.0060'), ',')
  || '|' || array_to_string(public.shield_findings('https://maps.app.goo.gl/abc123'), ',') || '|' || array_to_string(public.shield_findings('I live next to the old church'), ',')
  || '|' || array_to_string(public.shield_findings('DM me on insta'), ',') || '|' || array_to_string(public.shield_findings('instagram.com/jane.fictional'), ',')
  || '|' || array_to_string(public.shield_findings('Snap: @janefictional'), ',');
\echo 'v70-2) No false alarm on prices, dates, years, distances, websites or an ordinary @mention (expect 0):'
select count(*) from unnest(array['Tickets are $1,250.00 and doors open at 7:30 pm', 'We met on 12/05/2024 and again in 2025', 'From 2019-2024 I grew',
  'It is 5 miles down the road', 'a 20 minute drive', 'Visit theartofconnect.com', 'Thanks @maria for the insight!', 'I love Instagram for photos',
  'I live near Atlanta', 'Our revenue grew 25% to 1.5 million', 'Room 101 at the conference']) s where cardinality(public.shield_findings(s)) > 0;

\echo 'v70-3) Connect: connection notes, conversation titles, communities, profile location and photo captions are guarded (expect five SAFETY_SHIELD errors: phone, email, social, address, location):'
insert into public.social_connections (requester_id, addressee_id, intention, note) values ('00000000-0000-0000-0000-000000007001', '00000000-0000-0000-0000-000000007002', 'friendship', 'Text me at 404-555-0199');
insert into public.social_conversations (kind, title) values ('group', 'Write to jane.fictional@gmail.com');
insert into public.social_circles (slug, name, description, category, created_by) values ('v70-circle', 'V70 circle', 'Follow us on instagram.com/fictionalcircle', 'life', '00000000-0000-0000-0000-000000007001');
insert into public.social_profiles (user_id, city) values ('00000000-0000-0000-0000-000000007001', '12 Oak Lane');
insert into public.social_photos (user_id, path, caption) values ('00000000-0000-0000-0000-000000007001', 'u/00000000-0000-0000-0000-000000007001/v70.webp', 'Our porch, 33.7490, -84.3880');

\echo 'v70-4) Events: text is guarded; a public venue address is allowed only in the venue field, coordinates are not (expect SAFETY_SHIELD:address, 1, SAFETY_SHIELD:location):'
insert into public.social_events (created_by, origin, title, description, category, starts_at) values
  ('00000000-0000-0000-0000-000000007001', 'member_organized', 'V70 dinner', 'Come to my house, my home address is on the invite', 'social', now() + interval '3 days');
insert into public.social_events (created_by, origin, title, category, starts_at, venue) values
  ('00000000-0000-0000-0000-000000007001', 'shared_external', 'V70 gala', 'social', now() + interval '3 days', 'Fictional Grand Hall, 200 Peachtree Street');
select count(*) from public.social_events where title = 'V70 gala';
insert into public.social_events (created_by, origin, title, category, starts_at, venue) values
  ('00000000-0000-0000-0000-000000007001', 'member_organized', 'V70 picnic', 'social', now() + interval '3 days', 'meet at 33.7490, -84.3880');

\echo 'v70-5) In Love profiles are guarded (expect SAFETY_SHIELD:social):'
insert into relationships.profiles (user_id, about) values ('00000000-0000-0000-0000-000000007001', 'Add me on snap');

\echo 'v70-6) Professional Society: profile text, board posts, webinars, webinar questions and acknowledgements are guarded (expect five SAFETY_SHIELD errors: phone, location, email, social, address):'
update business.profiles set about = 'Call our owner on 0803 123 4567 anytime' where user_id = '00000000-0000-0000-0000-000000007001';
insert into business.posts (author_id, intent, category, title, description) values ('00000000-0000-0000-0000-000000007001', 'seeking_assistance', 'marketing', 'Need a designer', 'Find us at maps.google.com/?q=fictional');
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000007003';
insert into business.webinars (host_id, title, description) values ('00000000-0000-0000-0000-000000007001', 'V70 webinar', 'Questions to host.fictional@yahoo.com');
reset role;
reset request.jwt.claim.sub;
insert into business.webinar_questions (webinar_id, user_id, body) values (gen_random_uuid(), '00000000-0000-0000-0000-000000007002', 'Can you DM me on linkedin');
insert into business.acknowledgements (from_user, to_user, note) values ('00000000-0000-0000-0000-000000007002', '00000000-0000-0000-0000-000000007001', 'Thanks! Mail it to P.O. Box 4412');

\echo 'v70-7) Business Deal Room attachments and meetings keep the approved rule: identity and financial details refused, contact passes the Shield (expect SAFETY_SHIELD:ssn, SAFETY_SHIELD:card, then a foreign-key error, not a Shield error):'
insert into business.room_documents (room_id, uploaded_by, space, title, category) values (gen_random_uuid(), '00000000-0000-0000-0000-000000007001', 'shared', 'Owner SSN 123-45-6789', 'other');
insert into business.room_meetings (room_id, host_id, title) values (gen_random_uuid(), '00000000-0000-0000-0000-000000007001', 'Pay with 4242 4242 4242 4242');
insert into business.room_meetings (room_id, host_id, title) values (gen_random_uuid(), '00000000-0000-0000-0000-000000007001', 'Call 404-555-0199 to dial in');

\echo 'v70-8) Public business contact: the owner submits, it waits for review and other members cannot see it; self-approval is refused (expect pending|0, then error):'
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000007001';
insert into business.public_contacts (user_id, business_phone, business_email, website, business_address, declared_business, status)
  values (auth.uid(), '+1 404 555 0100', 'hello@lanternbakery.example', 'https://instagram.com/lanternbakery', '200 Peachtree Street, Atlanta, GA 30303', true, 'approved');
select status from business.public_contacts where user_id = auth.uid();
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000007002';
select count(*) from business.public_contacts where user_id = '00000000-0000-0000-0000-000000007001';
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000007001';
update business.public_contacts set status = 'approved' where user_id = auth.uid();
\echo 'v70-9) A moderator approves it; Professional Society members then see it, members outside it do not (expect approved, 1, 0):'
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000007003';
update business.public_contacts set status = 'approved' where user_id = '00000000-0000-0000-0000-000000007001';
select status from business.public_contacts where user_id = '00000000-0000-0000-0000-000000007001';
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000007002';
select count(*) from business.public_contacts where user_id = '00000000-0000-0000-0000-000000007001';
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000007004';
select count(*) from business.public_contacts where user_id = '00000000-0000-0000-0000-000000007001';
\echo 'v70-10) Editing a contact sends it back for review; a moderator cannot rewrite it (expect pending|0, then error):'
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000007001';
update business.public_contacts set business_phone = '+1 404 555 0111' where user_id = auth.uid();
select status from business.public_contacts where user_id = auth.uid();
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000007002';
select count(*) from business.public_contacts where user_id = '00000000-0000-0000-0000-000000007001';
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000007003';
update business.public_contacts set business_phone = '+1 404 555 0122' where user_id = '00000000-0000-0000-0000-000000007001';
\echo 'v70-11) The exemption is limited to each designated column: a handle in the address, an SSN beside the phone and a map link as the website are refused, and the same phone in the profile text stays refused (expect SAFETY_SHIELD:social, SAFETY_SHIELD:ssn, SAFETY_SHIELD:location, SAFETY_SHIELD:phone):'
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000007001';
update business.public_contacts set business_address = '200 Peachtree Street, DM me on insta' where user_id = auth.uid();
update business.public_contacts set business_address = '200 Peachtree Street, SSN 123-45-6789' where user_id = auth.uid();
update business.public_contacts set website = 'https://maps.app.goo.gl/fictional' where user_id = auth.uid();
update business.profiles set headline = 'Bakery, call +1 404 555 0111' where user_id = auth.uid();

\echo 'v70-12) Members can report private information in Connect and the Professional Society (expect 1|1):'
reset role;
reset request.jwt.claim.sub;
insert into public.social_conversations (id, kind) values ('00000000-0000-0000-0000-0000000070c1', 'direct');
insert into public.social_conversation_members (conversation_id, user_id) values
  ('00000000-0000-0000-0000-0000000070c1', '00000000-0000-0000-0000-000000007001'), ('00000000-0000-0000-0000-0000000070c1', '00000000-0000-0000-0000-000000007002');
insert into public.social_messages (id, conversation_id, sender_id, body) values
  ('00000000-0000-0000-0000-0000000070e1', '00000000-0000-0000-0000-0000000070c1', '00000000-0000-0000-0000-000000007001', 'My friend lives on the corner by the fictional park');
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000007002';
insert into public.social_reports (id, reporter_id, target_type, target_id, reason, details) values
  ('00000000-0000-0000-0000-0000000070a1', auth.uid(), 'message', '00000000-0000-0000-0000-0000000070e1', 'private_information', 'Shares where someone lives');
insert into business.reports (reporter_id, reported_user_id, reason) values (auth.uid(), '00000000-0000-0000-0000-000000007001', 'private_information');
select (select count(*) from public.social_reports where reason = 'private_information' and reporter_id = auth.uid()) || '|' || (select count(*) from business.reports where reason = 'private_information' and reporter_id = auth.uid());
\echo 'v70-13) Only moderators read and remove a reported private message; it is replaced by a notice (expect error, error, then the message, message, and the notice|actioned):'
select public.privacy_report_target('00000000-0000-0000-0000-0000000070a1');
select public.privacy_remove_reported('00000000-0000-0000-0000-0000000070a1');
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000007003';
select public.privacy_report_target('00000000-0000-0000-0000-0000000070a1');
select public.privacy_remove_reported('00000000-0000-0000-0000-0000000070a1');
reset role;
select (select body from public.social_messages where id = '00000000-0000-0000-0000-0000000070e1') || '|' || (select status from public.social_reports where id = '00000000-0000-0000-0000-0000000070a1');

\echo 'v70-14) Refusals are logged as a place and categories only; private text cannot be logged as the place, unknown categories are dropped (expect t, error, f, then members see 0 and moderators 1):'
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000007001';
select public.record_privacy_refusal('social.message', array['phone', 'address', 'phone']);
select public.record_privacy_refusal('call me 404-555-0199', array['phone']);
select public.record_privacy_refusal('social.post', array['404-555-0199']);
select count(*) from public.privacy_refusals;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000007003';
select count(*) from public.privacy_refusals;
\echo 'v70-15) The refusal log has no column that can hold the text (expect categories,created_at,id,source,surface,user_id|address,phone|0):'
reset role;
reset request.jwt.claim.sub;
select (select string_agg(column_name, ',' order by column_name) from information_schema.columns where table_schema = 'public' and table_name = 'privacy_refusals')
  || '|' || (select array_to_string(categories, ',') from public.privacy_refusals where user_id = '00000000-0000-0000-0000-000000007001')
  || '|' || (select count(*) from public.privacy_refusals where cardinality(public.shield_findings(surface)) > 0);

update public.platform_settings set value = :'v70_business_live' where key = 'business_live';
