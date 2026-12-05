-- ============================================================================
-- D|R|P PMS - Refund alarm (0080)
--
-- Runs after 02. A waiting claim rings for the people on
-- company_settings.refund_alarm_ids: three rings, two minutes apart, every
-- two hours, until it is refunded or declined. Removes what it adds.
--
-- Run with: psql -v ON_ERROR_STOP=1 -f supabase/local/43_refund_alarm_test.sql
-- ============================================================================

\set QUIET on
set client_min_messages = notice;

create or replace function pg_temp.as_user(who uuid) returns void
language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', who::text, true);
end $$;

create or replace function pg_temp.as_postgres() returns void
language plpgsql as $$ begin perform set_config('role', 'postgres', true); end $$;

do $$
declare
  admin uuid := '11111111-1111-1111-1111-111111111111';
  finance uuid := '66666666-6666-6666-6666-666666666666';
  v_old uuid[] := (select refund_alarm_ids from company_settings where id);
  v_sub uuid;
  v_id uuid;
  t0 timestamptz;
  n integer;
  r record;
begin
  delete from refunds;
  update company_settings set refund_alarm_ids = array[admin] where id;
  insert into push_subscriptions (profile_id, endpoint, p256dh, auth)
  values (admin, 'https://push.example/refund-alarm-test', 'k', 'a') returning id into v_sub;

  -- TEST 430 - nothing waiting: no alarm.
  if (select started_at from refund_alarm where id) is not null then
    raise exception 'TEST 430 FAILED: the alarm is on with nothing waiting';
  end if;
  if exists (select 1 from refund_alarm_pushes(now())) then raise exception 'TEST 430 FAILED: a ring with nothing waiting'; end if;
  raise notice 'TEST 430 PASS  nothing waiting, no alarm';

  -- TEST 431 - a claim starts it; the first ring is at once, to the people on the list.
  insert into refunds (spent_by, description, amount_aed, created_by) values ('Tara', 'Printer ink', 120, finance)
  returning id into v_id;
  t0 := (select started_at from refund_alarm where id);
  if t0 is null then raise exception 'TEST 431 FAILED: a claim did not start the alarm'; end if;
  select * into r from refund_alarm_pushes(t0 + interval '30 seconds');
  if r.subscription_id is distinct from v_sub or r.ring <> 1 or r.claims <> 1 or r.owed <> 'Tara AED 120.00' then
    raise exception 'TEST 431 FAILED: %', r;
  end if;
  raise notice 'TEST 431 PASS  a claim rings at once, for the people on the list';

  -- TEST 432 - three rings two minutes apart, then quiet until two hours on.
  if exists (select 1 from refund_alarm_pushes(t0 + interval '1 minute')) then
    raise exception 'TEST 432 FAILED: rang twice within two minutes';
  end if;
  if (select ring from refund_alarm_pushes(t0 + interval '2 minutes 10 seconds')) is distinct from 2::smallint then
    raise exception 'TEST 432 FAILED: no second ring';
  end if;
  if (select ring from refund_alarm_pushes(t0 + interval '4 minutes 10 seconds')) is distinct from 3::smallint then
    raise exception 'TEST 432 FAILED: no third ring';
  end if;
  if exists (select 1 from refund_alarm_pushes(t0 + interval '6 minutes'))
     or exists (select 1 from refund_alarm_pushes(t0 + interval '1 hour 59 minutes')) then
    raise exception 'TEST 432 FAILED: a fourth ring';
  end if;
  for n in 1..3 loop
    if (select ring from refund_alarm_pushes(t0 + interval '2 hours' + (n - 1) * interval '2 minutes' + interval '5 seconds'))
       is distinct from n::smallint then
      raise exception 'TEST 432 FAILED: ring % of the second two hours', n;
    end if;
  end loop;
  raise notice 'TEST 432 PASS  three rings, two minutes apart, every two hours';

  -- TEST 433 - the banner: only for the people on the list.
  perform pg_temp.as_user(admin);
  select * into r from my_refund_alarm(t0 + interval '2 hours 30 minutes');
  perform pg_temp.as_postgres();
  if r.cycle_at is distinct from t0 + interval '2 hours' or r.claims <> 1 or r.total_aed <> 120 then
    raise exception 'TEST 433 FAILED: %', r;
  end if;
  perform pg_temp.as_user(finance);
  select count(*) into n from my_refund_alarm();
  perform pg_temp.as_postgres();
  if n <> 0 then raise exception 'TEST 433 FAILED: finance sees the refund alarm'; end if;
  raise notice 'TEST 433 PASS  the banner shows for the people on the list only';

  -- TEST 434 - marked refunded: the alarm stops.
  perform pg_temp.as_user(admin);
  update refunds set status = 'refunded', settled_on = current_date, settled_by = admin where id = v_id;
  select count(*) into n from my_refund_alarm();
  perform pg_temp.as_postgres();
  if n <> 0 or (select started_at from refund_alarm where id) is not null
     or exists (select 1 from refund_alarm_pushes(t0 + interval '4 hours')) then
    raise exception 'TEST 434 FAILED: still ringing after it was refunded';
  end if;
  raise notice 'TEST 434 PASS  marked refunded, the alarm stops';

  -- TEST 435 - back to waiting rings again.
  update refunds set status = 'pending', settled_on = null, settled_by = null where id = v_id;
  t0 := (select started_at from refund_alarm where id);
  if t0 is null or (select ring from refund_alarm_pushes(t0)) is distinct from 1::smallint then
    raise exception 'TEST 435 FAILED: back to waiting did not ring';
  end if;
  raise notice 'TEST 435 PASS  back to waiting rings again';

  delete from refunds where id = v_id;
  if (select started_at from refund_alarm where id) is not null then raise exception 'TEST 435 FAILED: delete left it on'; end if;
  delete from push_subscriptions where id = v_sub;
  update company_settings set refund_alarm_ids = v_old where id;
  delete from notifications where kind in ('refund_new', 'refund_settled');
end $$;
