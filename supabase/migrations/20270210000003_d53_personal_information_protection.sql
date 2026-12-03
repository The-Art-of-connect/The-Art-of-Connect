-- Directive 53 §4 (December 3, 2026), completing directive 52 §5 and directive 19 §17: personal information protection.
-- 1. One detector: public.shield_findings() now also finds home and street addresses, international telephone numbers,
--    obfuscated email addresses, precise locations (coordinates, map links, plus codes, what3words, "I live next to")
--    and social media handles and contact links. src/lib/privacy-shield.ts mirrors these patterns for friendly
--    messages before submission; tests/privacy-shield.test.ts checks that every pattern there appears here verbatim.
-- 2. The Shield now covers every member-written text that other members can read: profiles (Connect, In Love and the
--    Professional Society), posts, comments, messages, connection notes, conversation titles, communities (circles),
--    business board posts, webinars and webinar questions, acknowledgements, event text, photo captions and the
--    titles, file names and notes of Business Deal Room documents and meetings.
-- 3. Public business contact information: a structured, opt-in field set (business telephone, email, website and
--    address) reviewed by the owner or a moderator, shown only in the Professional Society. Only those designated
--    columns may hold that kind of contact; free text everywhere else stays guarded.
-- 4. Reporting and moderation: "private information" report reason, moderator review and removal (including private
--    messages and profile text), and a refusal log that keeps only where and which categories, never the text.
-- 5. The Shield keeps refusing (no silent redaction): the member is told what was found and why, and can correct it.
--    Refusing keeps the member in control of their own words and stores nothing; redaction would publish an altered message
--    the member never approved and would still require keeping the original to review mistakes.
-- Not covered: text inside images (OCR) is not scanned. It would need new image-processing infrastructure, which needs
-- founder approval. Interim safeguards: photographs are re-encoded without location metadata on upload, captions and file
-- names are guarded, every photo, post, message, event and profile can be reported as "private information", and
-- moderators remove it from the Owner Portal. Journey (ChatGPT Work) applies its own protections; see
-- docs/audits/directive-52-journey-handoff-for-work.md §5.

-- ─── 1. The detector ──────────────────────────────────────────────────────────────────────────────────────────────
create or replace function public.shield_findings(t text)
returns text[] language sql immutable parallel safe set search_path = public as $$
  select case when t is null or t = '' then '{}'::text[] else array_remove(array[
    -- Email addresses, including "name at gmail dot com".
    case when t ~* '[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}'
           or t ~* '\y[a-z0-9._%+-]+\s*[\[(]?\s*at\s*[\])]?\s*(?:gmail|googlemail|yahoo|ymail|hotmail|outlook|icloud|aol|protonmail|proton|live|msn)\s*[\[(]?\s*(?:dot|\.)\s*[\])]?\s*(?:com|net|me|co)\y'
         then 'email' end,
    -- Telephone numbers: North American, international (+ or 00), national trunk formats, and numbers introduced as such.
    case when t ~ '(\+?1[\s.-]?)?\(?\y\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\y'
           or t ~ '(?:\+|\y00)\d{1,3}[\s.-]?\(?\d{1,4}\)?(?:[\s.-]?\d{2,4}){2,4}'
           or t ~ '(?:^|[^0-9.,/:$])0\d{2,4}[\s.-]?\d{3,4}[\s.-]?\d{3,4}\y'
           or t ~* '\y(?:call|text|phone|cell|mobile|tel|whatsapp|number)\y[^0-9]{0,20}\+?\d(?:[\s().-]?\d){6,}'
         then 'phone' end,
    case when t ~ '\y\d{3}-\d{2}-\d{4}\y' then 'ssn' end,
    case when t ~ '\y(?:\d[ -]?){13,19}\y' then 'card' end,
    case when t ~* '(routing|account|acct)\s*(number|no\.?|#)?\s*[:#]?\s*\d{6,}' then 'bank' end,
    case when t ~* '\y(password|passcode|pin|login)\s*(is|:|=)\s*\S+' then 'credentials' end,
    -- Residential and street addresses.
    case when t ~* '\y\d{1,6}[a-z]?\s+(?:(?!(?:miles?|mi|mins?|minutes?|hours?|hrs?|km|kilometers?|kilometres?|blocks?|steps?|times?|years?|yrs?|days?|weeks?|months?|people|wheel|the|my|our|your|this|that|a|an|of|and|or|down|up|along|across|on|in|at|to|from|more|other|great|best|new)\y)[a-z0-9.''-]+\s+){1,3}(?:street|st|avenue|ave|road|rd|boulevard|blvd|drive|dr|lane|ln|terrace|parkway|pkwy|highway|hwy|crescent|court|ct|trail|trl)\y'
           or t ~* '\y(?:i|we)\s+(?:live|reside|stay|am\s+staying|are\s+staying)\s+(?:at|on)\s+(?:number\s+|no\.?\s*)?\d'
           or t ~* '\y(?:my|our)\s+(?:home\s+|house\s+|residential\s+|mailing\s+|street\s+|apartment\s+)?address\s*(?:is|:)'
           or t ~* '\yp\.?\s*o\.?\s*box\s+\d+'
           or t ~ ',\s*[A-Z]{2}\s+\d{5}(?:-\d{4})?\y'
           or t ~ '\y[A-Z]{1,2}\d[A-Z\d]?\s+\d[A-Z]{2}\y'
         then 'address' end,
    -- Precise locations: coordinates, map links, plus codes, what3words and "where I live" descriptions.
    case when t ~ '-?\y\d{1,2}\.\d{4,}\s*,\s*-?\d{1,3}\.\d{4,}'
           or t ~ '\d{1,3}\s*°\s*\d{1,2}\s*[''′]'
           or t ~* '(?:google\.[a-z.]{2,6}/maps|maps\.google\.|goo\.gl/maps|maps\.app\.goo\.gl|maps\.apple\.com|waze\.com/|openstreetmap\.org|bing\.com/maps|what3words\.com|w3w\.co/)'
           or t ~ '\y(?=[23456789CFGHJMPQRVWX]*[CFGHJMPQRVWX])[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,3}\y'
           or t ~* '///[a-z]+\.[a-z]+\.[a-z]+'
           or t ~* '\y(?:i|we)\s+live\s+(?:right\s+)?(?:next\s+door\s+to|next\s+to|across\s+(?:the\s+street\s+)?from|around\s+the\s+corner\s+from|down\s+the\s+(?:street|road|block)\s+from|on\s+the\s+corner\s+of|at\s+the\s+corner\s+of)\y'
           or t ~* '\ymy\s+(?:exact|precise|live|current)\s+location\y'
         then 'location' end,
    -- Social media handles and contact links ("@name" alone is an ordinary mention and is allowed).
    case when t ~* '\y(?:instagram|tiktok|facebook|snapchat|whatsapp|telegram|linkedin|twitter|threads|onlyfans|discord)\.(?:com|net|me|gg|org)\y'
           or t ~* '(?:^|[^a-z0-9.-])(?:www\.)?(?:x\.com|fb\.com|fb\.me|m\.me|wa\.me|t\.me|lnkd\.in|instagr\.am|kik\.me|signal\.me|discord\.gg)/'
           or t ~* '\y(?:dm|message|msg|text|add|follow|find|reach|contact|hit|ping)\s+(?:me|us)\s+(?:up\s+)?(?:on|at|via|over|through)\s+(?:ig|insta|instagram|tiktok|tik\s*tok|snap|snapchat|twitter|x|telegram|tg|whatsapp|wa|kik|threads|fb|facebook|messenger|discord|signal|wechat|linkedin|onlyfans)\y'
           or t ~* '\y(?:my|our)\s+(?:ig|insta|instagram|tiktok|tik\s*tok|snap|snapchat|twitter|telegram|whatsapp|kik|threads|fb|facebook|messenger|discord|signal|wechat|linkedin|onlyfans)\s*(?:handle|username|user\s*name|account|id|name)?\s*(?:is|:|-)\s*(?:@[a-z0-9._]{2,30}|[a-z][a-z0-9]*[._][a-z0-9._]*[a-z0-9]|[a-z]+[0-9]+[a-z0-9._]*)'
           or t ~* '\y(?:ig|insta|instagram|tiktok|tik\s*tok|snap|snapchat|twitter|telegram|whatsapp|kik|threads|fb|facebook|messenger|discord|signal|wechat|linkedin|onlyfans)\s*(?:handle|username|id)?\s*[:=]\s*(?:@[a-z0-9._]{2,30}|[a-z][a-z0-9]*[._][a-z0-9._]*[a-z0-9]|[a-z]+[0-9]+[a-z0-9._]*)'
           or t ~* '\y(?:ig|insta|instagram|tiktok|tik\s*tok|snap|snapchat|twitter|telegram|whatsapp|kik|threads|fb|facebook|messenger|discord|signal|wechat|linkedin|onlyfans)\s*@[a-z0-9._]{2,30}'
           or t ~* '@[a-z0-9._]{2,30}\s*(?:(?:on|at|via|in)\s+(?:ig|insta|instagram|tiktok|tik\s*tok|snap|snapchat|twitter|x|telegram|tg|whatsapp|wa|kik|threads|fb|facebook|messenger|discord|signal|wechat|linkedin|onlyfans)\y|\(\s*(?:ig|insta|instagram|tiktok|tik\s*tok|snap|snapchat|twitter|x|telegram|tg|whatsapp|wa|kik|threads|fb|facebook|messenger|discord|signal|wechat|linkedin|onlyfans)\s*\))'
         then 'social' end
  ], null) end;
$$;
grant execute on function public.shield_findings(text) to authenticated, service_role;

-- Findings except the categories a designated column may legitimately hold.
create or replace function public.shield_findings_allowing(t text, allowed text[])
returns text[] language sql immutable parallel safe set search_path = public as $$
  select array(select x from unnest(public.shield_findings(t)) x where not x = any (coalesce(allowed, '{}')));
$$;
grant execute on function public.shield_findings_allowing(text, text[]) to authenticated, service_role;

-- The guard. Without arguments it reads the original columns (body, title, note, headline, bio, objective, detail).
-- Argument 1: the columns to check (comma separated; empty for the original set). Argument 2: categories those columns
-- may hold (for example 'address' for an event venue). Each column is checked separately.
create or replace function public.shield_guard()
returns trigger language plpgsql set search_path = public as $$
declare j jsonb := to_jsonb(new); cols text[]; allowed text[] := '{}'; f text[];
begin
  cols := case when tg_nargs >= 1 and tg_argv[0] <> '' then string_to_array(tg_argv[0], ',')
               else array['body', 'title', 'note', 'headline', 'bio', 'objective', 'detail'] end;
  if tg_nargs >= 2 and tg_argv[1] <> '' then allowed := string_to_array(tg_argv[1], ','); end if;
  select coalesce(array_agg(distinct x order by x), '{}') into f
    from unnest(cols) c, unnest(public.shield_findings_allowing(j ->> c, allowed)) x;
  if cardinality(f) > 0 then
    raise exception 'SAFETY_SHIELD:%', array_to_string(f, ',') using errcode = 'P0001';
  end if;
  return new;
end $$;

-- Research in My Intelligence Office concerns public companies and people in public roles, so public profile links and
-- map links there stay allowed (as before); every other category is still refused.
drop trigger shield_intel_assignments on public.intel_assignments;
create trigger shield_intel_assignments before insert or update of title, objective on public.intel_assignments
  for each row execute function public.shield_guard('', 'social,location');
drop trigger shield_intel_watchlist on public.intel_watchlist;
create trigger shield_intel_watchlist before insert or update of objective on public.intel_watchlist
  for each row execute function public.shield_guard('', 'social,location');
drop trigger shield_intel_events on public.intel_events;
create trigger shield_intel_events before insert on public.intel_events for each row execute function public.shield_guard('', 'social,location');

-- ─── 2. Every member-written text that other members can read ──────────────────────────────────────────────────────
-- Connect (social): location fields on profiles, connection notes, group conversation titles, communities, photo captions.
create trigger privacy_social_profile_location before insert or update of city, region, country on public.social_profiles
  for each row execute function public.shield_guard('city,region,country');
create trigger privacy_social_connections before insert or update of note on public.social_connections
  for each row execute function public.shield_guard('note');
create trigger privacy_social_conversations before insert or update of title on public.social_conversations
  for each row execute function public.shield_guard('title');
create trigger privacy_social_circles before insert or update of name, tagline, description on public.social_circles
  for each row execute function public.shield_guard('name,tagline,description');
create trigger privacy_social_photos before insert or update of caption on public.social_photos
  for each row execute function public.shield_guard('caption');
-- Events (The Connect Calendar). The venue may name a public venue's street address (official event information,
-- directive 19 §17); coordinates, telephone numbers and "I live next to" stay refused there. The event link may be the
-- event's own page on a social platform. Everything else on an event is fully guarded.
create trigger privacy_social_events before insert or update of title, description, organizer_name, cost_text, city, region, country on public.social_events
  for each row execute function public.shield_guard('title,description,organizer_name,cost_text,city,region,country');
create trigger privacy_social_events_venue before insert or update of venue on public.social_events
  for each row execute function public.shield_guard('venue', 'address');
create trigger privacy_social_events_link before insert or update of url on public.social_events
  for each row execute function public.shield_guard('url', 'social');
-- In Love profiles seen by other singles.
create trigger privacy_relationship_profiles before insert or update of headline, about, city on relationships.profiles
  for each row execute function public.shield_guard('headline,about,city');
-- The Professional Society: profiles, board posts, webinars, webinar questions and acknowledgements.
create trigger privacy_business_profiles before insert or update of headline, company, display_name, about, offerings, leadership_role, challenges, goals_short, goals_long, city on business.profiles
  for each row execute function public.shield_guard('headline,company,display_name,about,offerings,leadership_role,challenges,goals_short,goals_long,city');
create trigger privacy_business_posts before insert or update of title, description, city on business.posts
  for each row execute function public.shield_guard('title,description,city');
create trigger privacy_business_webinars before insert or update of title, description, host_display_name, host_bio, learning_objectives on business.webinars
  for each row execute function public.shield_guard('title,description,host_display_name,host_bio,learning_objectives');
create trigger privacy_webinar_questions before insert or update of body on business.webinar_questions
  for each row execute function public.shield_guard('body');
create trigger privacy_business_acknowledgements before insert or update of note on business.acknowledgements
  for each row execute function public.shield_guard('note');
-- Business Deal Rooms keep their approved rule (directive 27): participants have accepted each other, so contact details
-- may be exchanged there, while identity and financial details stay refused. That rule now also covers attachment
-- titles, file names and notes, and meeting titles and purposes.
create trigger privacy_room_documents before insert or update of title on business.room_documents
  for each row execute function public.shield_guard('title', 'email,phone,address,location,social');
create trigger privacy_document_versions before insert on business.document_versions
  for each row execute function public.shield_guard('file_name,note', 'email,phone,address,location,social');
create trigger privacy_room_meetings before insert or update of title, purpose on business.room_meetings
  for each row execute function public.shield_guard('title,purpose', 'email,phone,address,location,social');

-- ─── 3. Public business contact information (opt-in, reviewed, shown only in the Professional Society) ─────────────
create table business.public_contacts (
  user_id uuid primary key references business.profiles (user_id) on delete cascade,
  business_phone text check (business_phone ~ '^\+?[0-9 ().-]{7,25}$' and length(regexp_replace(business_phone, '\D', '', 'g')) between 7 and 15),
  business_email text check (char_length(business_email) <= 200 and business_email ~* '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$'),
  website text check (char_length(website) <= 300 and website ~ '^https://[^\s]+$'),
  business_address text check (char_length(business_address) between 5 and 300),
  declared_business boolean not null check (declared_business),
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined', 'withdrawn')),
  review_note text check (char_length(review_note) <= 500),
  reviewed_by uuid references public.profiles (id),
  reviewed_at timestamptz,
  submitted_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (coalesce(business_phone, business_email, website, business_address) is not null)
);
comment on table business.public_contacts is 'Directive 53 §4: approved public business contact details. The only place contact details are exempt from the Safety Shield, each column only for its own kind.';

create or replace function business.guard_public_contact()
returns trigger language plpgsql set search_path = business, public as $$
declare reviewer boolean := public.has_staff_role(array['owner', 'admin', 'moderator']::public.staff_role[]);
  f text[]; changed boolean;
begin
  -- Each designated column may hold only its own kind of contact; anything else (and every identity, financial or
  -- precise-location detail) is refused.
  f := public.shield_findings_allowing(new.business_phone, '{phone,card}') || public.shield_findings_allowing(new.business_email, '{email}')
    || public.shield_findings_allowing(new.website, '{social}') || public.shield_findings_allowing(new.business_address, '{address}');
  if cardinality(f) > 0 then
    raise exception 'SAFETY_SHIELD:%', array_to_string(array(select distinct x from unnest(f) x order by x), ',') using errcode = 'P0001';
  end if;
  if auth.uid() is null then return new; end if; -- service and maintenance processes
  changed := tg_op = 'INSERT' or (new.business_phone, new.business_email, new.website, new.business_address)
    is distinct from (old.business_phone, old.business_email, old.website, old.business_address);
  if auth.uid() = new.user_id then
    -- The business owner submits and edits; every change waits for review again. Labelling information as business
    -- information never publishes it by itself (directive 19 §17).
    if tg_op = 'INSERT' or changed then
      new.status := 'pending'; new.reviewed_by := null; new.reviewed_at := null; new.review_note := null; new.submitted_at := now();
    elsif new.status is distinct from old.status and new.status not in ('pending', 'withdrawn') then
      raise exception 'Public business contact details are approved by our review team.';
    end if;
  elsif reviewer then
    if changed or new.user_id is distinct from old.user_id then raise exception 'Only the business owner edits its contact details.'; end if;
    if new.status is distinct from old.status then
      if new.status not in ('approved', 'declined') then raise exception 'Choose approve or decline.'; end if;
      new.reviewed_by := auth.uid(); new.reviewed_at := now();
    end if;
  else
    raise exception 'Not permitted';
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger guard_public_contact before insert or update on business.public_contacts for each row execute function business.guard_public_contact();

alter table business.public_contacts enable row level security;
create policy "own business contact" on business.public_contacts for all to authenticated
  using (user_id = auth.uid() and public.has_experience('business'))
  with check (user_id = auth.uid() and public.has_experience('business'));
create policy "members see approved business contacts" on business.public_contacts for select to authenticated
  using (status = 'approved' and public.has_experience('business') and not public.is_blocked_between(auth.uid(), user_id)
    and exists (select 1 from business.profiles p where p.user_id = public_contacts.user_id and p.is_visible));
create policy "review team reads business contacts" on business.public_contacts for select to authenticated
  using (public.has_staff_role(array['owner', 'admin', 'moderator']::public.staff_role[]));
create policy "review team decides business contacts" on business.public_contacts for update to authenticated
  using (public.has_staff_role(array['owner', 'admin', 'moderator']::public.staff_role[]))
  with check (public.has_staff_role(array['owner', 'admin', 'moderator']::public.staff_role[]));
grant select, insert, update, delete on business.public_contacts to authenticated;
grant all on business.public_contacts to service_role;

-- ─── 4. Reporting and moderation ─────────────────────────────────────────────────────────────────────────────────
alter table public.social_reports drop constraint social_reports_reason_check;
alter table public.social_reports add constraint social_reports_reason_check
  check (reason in ('harassment', 'spam', 'fraud', 'inappropriate', 'misleading', 'safety', 'private_information', 'other'));
alter table business.reports drop constraint reports_reason_check;
alter table business.reports add constraint reports_reason_check
  check (reason in ('spam', 'solicitation', 'fraud', 'harassment', 'impersonation', 'inappropriate', 'private_information', 'other'));
-- (public.moderation_reports.reason is free of a fixed list; the circle already has 'personal-information'.)

-- Moderators read the reported item itself (a private message can be read only once a participant has reported it).
create or replace function public.privacy_report_target(p_report uuid)
returns text language plpgsql stable security definer set search_path = public as $$
declare r public.social_reports;
begin
  if not public.has_staff_role(array['owner', 'admin', 'moderator']::public.staff_role[]) then raise exception 'Not permitted'; end if;
  select * into r from public.social_reports where id = p_report;
  if r.id is null then return null; end if;
  return case r.target_type
    when 'message' then (select body from public.social_messages where id = r.target_id)
    when 'post' then (select body from public.social_posts where id = r.target_id)
    when 'comment' then (select body from public.social_comments where id = r.target_id)
    when 'photo' then (select caption from public.social_photos where id = r.target_id)
    when 'event' then (select concat_ws(' · ', title, description, venue, organizer_name) from public.social_events where id = r.target_id)
    when 'circle' then (select concat_ws(' · ', name, tagline, description) from public.social_circles where id = r.target_id)
    when 'member' then (select concat_ws(' · ', headline, bio, city) from public.social_profiles where user_id = r.target_id)
  end;
end $$;
revoke all on function public.privacy_report_target(uuid) from public, anon;
grant execute on function public.privacy_report_target(uuid) to authenticated;

-- Removes reported content, including private messages (replaced by a notice) and profile text (cleared), which
-- moderators cannot otherwise change. The report is resolved; nothing else about the member changes.
create or replace function public.privacy_remove_reported(p_report uuid)
returns text language plpgsql security definer set search_path = public as $$
declare r public.social_reports;
begin
  if not public.has_staff_role(array['owner', 'admin', 'moderator']::public.staff_role[]) then raise exception 'Not permitted'; end if;
  select * into r from public.social_reports where id = p_report;
  if r.id is null then raise exception 'Not found'; end if;
  case r.target_type
    when 'message' then update public.social_messages set body = '[Removed by a moderator to protect private information]' where id = r.target_id;
    when 'member' then update public.social_profiles set headline = null, bio = null, updated_at = now() where user_id = r.target_id;
    when 'post' then update public.social_posts set status = 'removed' where id = r.target_id;
    when 'comment' then update public.social_comments set status = 'removed' where id = r.target_id;
    when 'event' then update public.social_events set status = 'removed' where id = r.target_id;
    when 'photo' then update public.social_photos set status = 'removed' where id = r.target_id;
    when 'circle' then update public.social_circles set status = 'archived' where id = r.target_id;
  end case;
  update public.social_reports set status = 'actioned', resolved_by = auth.uid(), resolved_at = now() where id = p_report;
  return r.target_type;
end $$;
revoke all on function public.privacy_remove_reported(uuid) from public, anon;
grant execute on function public.privacy_remove_reported(uuid) to authenticated;

-- Attempted disclosures: where and which categories only. The text a member tried to share is never stored.
create table public.privacy_refusals (
  id bigint generated always as identity primary key,
  user_id uuid references public.profiles (id) on delete set null,
  surface text not null check (surface ~ '^[a-z0-9_.-]{2,60}$'),
  categories text[] not null check (cardinality(categories) between 1 and 9
    and categories <@ array['email', 'phone', 'ssn', 'card', 'bank', 'credentials', 'address', 'location', 'social']),
  source text not null default 'app' check (source in ('app', 'database')),
  created_at timestamptz not null default now()
);
create index privacy_refusals_recent on public.privacy_refusals (created_at desc);
create index privacy_refusals_member on public.privacy_refusals (user_id, created_at desc);
alter table public.privacy_refusals enable row level security;
create policy "review team reads refusals" on public.privacy_refusals for select to authenticated
  using (public.has_staff_role(array['owner', 'executive', 'admin', 'moderator']::public.staff_role[]));
grant select on public.privacy_refusals to authenticated;
grant all on public.privacy_refusals to service_role;

create or replace function public.record_privacy_refusal(p_surface text, p_categories text[], p_source text default 'app')
returns boolean language plpgsql security definer set search_path = public as $$
declare cats text[];
begin
  if auth.uid() is null then return false; end if;
  if p_surface is null or p_surface !~ '^[a-z0-9_.-]{2,60}$' then raise exception 'Invalid surface'; end if;
  cats := array(select distinct c from unnest(p_categories) c
                where c = any (array['email', 'phone', 'ssn', 'card', 'bank', 'credentials', 'address', 'location', 'social']) order by c);
  if cardinality(cats) = 0 then return false; end if;
  if (select count(*) from public.privacy_refusals where user_id = auth.uid() and created_at > now() - interval '1 hour') >= 60 then return false; end if;
  insert into public.privacy_refusals (user_id, surface, categories, source)
    values (auth.uid(), p_surface, cats, case when p_source = 'database' then 'database' else 'app' end);
  return true;
end $$;
revoke all on function public.record_privacy_refusal(text, text[], text) from public, anon;
grant execute on function public.record_privacy_refusal(text, text[], text) to authenticated;

-- ─── Development tracker ─────────────────────────────────────────────────────────────────────────────────────────
insert into public.dev_tracker (key, area, title, detail, status, next_step, sort_order, designed, built, tests_passed, merged, deployed, operational, awaiting) values
  ('d53-personal-information', 'Safety', 'Personal information protection across the platform',
   'Safety Shield detects addresses, international phone numbers, private emails, precise locations and social media handles; guards profiles, posts, comments, messages, communities, business areas, events, photo captions and attachment names. Refusal, not redaction. Image text (OCR) is not scanned; reporting and moderation cover it. Journey protections handed to ChatGPT Work.',
   'built', 'Founder: confirm the refuse-not-redact approach and the event venue and Business Deal Room rules; Journey protections by ChatGPT Work.', 534, true, true, true, false, false, false, 'owner'),
  ('d53-business-contact', 'Safety', 'Approved public business contact and private-information moderation',
   'Opt-in business telephone, email, website and address, reviewed by the owner or a moderator and shown only in the Professional Society. "Private information" report reason, moderator review and removal, and a refusal log without the text.',
   'awaiting_owner_approval', 'Founder: approve the business contact rules (who qualifies, what verification, where it is shown).', 535, true, true, true, false, false, false, 'owner')
on conflict (key) do nothing;
