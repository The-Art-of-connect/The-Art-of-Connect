-- Event links: the link check works (it used an invalid regular expression before 20270210000005).
reset role;
reset request.jwt.claim.sub;
\echo 'v72-1) An event link is accepted when it is https and refused otherwise (expect ok|refused|refused):'
create temp table v72_r (n int, r text);
do $$ declare u text; i int := 0; begin
  foreach u in array array['https://example.com/event', 'http://example.com/event', 'https://has space.com'] loop
    i := i + 1;
    begin
      update public.social_events set url = u where id = '00000000-0000-0000-0000-00000000e501';
      insert into v72_r values (i, 'ok');
    exception when check_violation then insert into v72_r values (i, 'refused'); end;
  end loop;
end $$;
select string_agg(r, '|' order by n) from v72_r;
