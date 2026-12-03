-- Fix: the event link check written in 20270111000001_social_core.sql used the regular expression bound {3,500}, which
-- is above PostgreSQL's repetition limit (255). Every event saved with a link therefore failed with "invalid regular
-- expression". Same rule, expressed without the oversized bound: https, no spaces, 11 to 508 characters in total.
alter table public.social_events drop constraint if exists social_events_url_check;
alter table public.social_events add constraint social_events_url_check
  check (url is null or (url ~ '^https://\S+$' and char_length(url) between 11 and 508));
