-- ============================================================================
-- D|R|P PMS - 0080 Refund alarm: claims waiting to be paid back
--
-- While any refund claim (0052) is waiting, an alarm rings for the people who
-- pay them back - company_settings.refund_alarm_ids, Jasko - in the portal
-- and on the phone: three rings, two minutes apart, every two hours, until
-- every claim is marked Refunded (or Declined).
--
--   * refund_alarm: one row; when the alarm started (the first claim of a
--     waiting run) and which rings of the current two hours have gone out.
--   * refund_alarm_pushes(): the scheduler's two-minute call claims the next
--     ring that is due and returns the phones to push it to.
--   * my_refund_alarm(): the portal banner - what is waiting and when the
--     current two hours began, for the people on the list only.
-- ============================================================================

alter table company_settings
  add column if not exists refund_alarm_ids uuid[] not null default '{}';

comment on column company_settings.refund_alarm_ids is
  'Staff the refund alarm rings for (portal and phone) while claims wait to be paid back.';

update company_settings
   set refund_alarm_ids = (
     select coalesce(array_agg(p.id order by p.created_at), '{}')
       from profiles p
      where p.is_active
        and p.role not in ('owner', 'tenant', 'guest')
        and (p.full_name ilike 'jasko%' or p.email ilike 'jasko%'))
 where id and refund_alarm_ids = '{}';

create table if not exists refund_alarm (
  id          boolean primary key default true check (id),
  -- The first claim of a waiting run; null while nothing waits.
  started_at  timestamptz,
  -- The start of the two hours whose rings have been counted.
  cycle_at    timestamptz,
  rings_sent  smallint not null default 0
);

comment on table refund_alarm is
  'Refund alarm state (0080): rings every two hours from started_at while claims wait.';

alter table refund_alarm enable row level security;
-- No policies: only the security definer functions below read or write it.

insert into refund_alarm (id, started_at)
values (true, case when exists (select 1 from refunds where status = 'pending') then now() end)
on conflict (id) do nothing;

-- A claim starts the alarm; the last one settled (or deleted) stops it.
create or replace function pms.refund_alarm_follow()
returns trigger
language plpgsql
security definer
set search_path = public, pms
as $$
begin
  if exists (select 1 from refunds where status = 'pending') then
    update refund_alarm set started_at = now(), cycle_at = null, rings_sent = 0
     where id and started_at is null;
  else
    update refund_alarm set started_at = null, cycle_at = null, rings_sent = 0
     where id and started_at is not null;
  end if;
  return null;
end;
$$;

drop trigger if exists refunds_alarm on refunds;
create trigger refunds_alarm
  after insert or delete or update of status on refunds
  for each statement execute function pms.refund_alarm_follow();

-- The start of the two hours p_at falls in, counted from when the alarm started.
create or replace function pms.refund_alarm_cycle(p_started timestamptz, p_at timestamptz)
returns timestamptz
language sql
immutable
as $$
  select p_started
         + floor(greatest(extract(epoch from p_at - p_started), 0) / 7200) * interval '2 hours';
$$;

-- What is waiting, for the banner and the phone.
create or replace function pms.refund_alarm_summary()
returns table (claims integer, total_aed numeric, owed text, oldest date)
language sql
stable
security definer
set search_path = public, pms
as $$
  with waiting as (
    select spent_by, sum(amount_aed) as amount, min(spent_on) as oldest, count(*) as n
      from refunds where status = 'pending' group by spent_by
  )
  select coalesce(sum(n), 0)::integer,
         coalesce(sum(amount), 0),
         string_agg(spent_by || ' AED ' || to_char(amount, 'FM999,999,990.00'), ', ' order by amount desc),
         min(oldest)
    from waiting;
$$;

/*
 * The scheduler, every two minutes (service role): claims the next ring of
 * the current two hours - the first at its start, then two minutes and four
 * minutes on, caught up within half an hour when a run is late - and returns
 * each phone of the people on the list, or nothing when no ring is due.
 */
create or replace function refund_alarm_pushes(p_at timestamptz default now())
returns table (
  subscription_id uuid,
  endpoint text,
  p256dh text,
  auth text,
  ring smallint,
  claims integer,
  total_aed numeric,
  owed text,
  oldest date
)
language plpgsql
security definer
set search_path = public, pms
as $$
declare
  v_state refund_alarm%rowtype;
  v_cycle timestamptz;
  v_sent  smallint;
begin
  select * into v_state from refund_alarm where id for update;
  if v_state.started_at is null or not exists (select 1 from refunds where status = 'pending') then
    return;
  end if;
  v_cycle := pms.refund_alarm_cycle(v_state.started_at, p_at);
  v_sent := case when v_state.cycle_at = v_cycle then v_state.rings_sent else 0 end;
  if v_sent >= 3
     or p_at - v_cycle < v_sent * interval '2 minutes'
     or p_at - v_cycle >= interval '30 minutes' then
    return;
  end if;
  update refund_alarm set cycle_at = v_cycle, rings_sent = v_sent + 1 where id;

  return query
    select s.id, s.endpoint, s.p256dh, s.auth, (v_sent + 1)::smallint,
           w.claims, w.total_aed, w.owed, w.oldest
      from pms.refund_alarm_summary() w
      join profiles pr on pr.is_active
       and pr.id = any (coalesce((select refund_alarm_ids from company_settings where id), '{}'))
      join push_subscriptions s on s.profile_id = pr.id;
end;
$$;

-- Is the signed-in person one the refund alarm rings for?
create or replace function hears_refund_alarm()
returns boolean
language sql
stable
security definer
set search_path = public, pms
as $$
  select exists (
    select 1 from profiles p
     where p.id = auth.uid() and p.is_active
       and p.id = any (coalesce((select refund_alarm_ids from company_settings where id), '{}'))
  );
$$;

-- The portal banner: what is waiting and when the current two hours began.
-- No row for anyone not on the list, or when nothing waits.
create or replace function my_refund_alarm(p_at timestamptz default now())
returns table (cycle_at timestamptz, claims integer, total_aed numeric, owed text, oldest date)
language sql
stable
security definer
set search_path = public, pms
as $$
  select pms.refund_alarm_cycle(a.started_at, p_at), w.claims, w.total_aed, w.owed, w.oldest
    from refund_alarm a, pms.refund_alarm_summary() w
   where a.id and a.started_at is not null and w.claims > 0
     and hears_refund_alarm();
$$;

revoke all on function refund_alarm_pushes(timestamptz) from public, anon, authenticated;
grant execute on function refund_alarm_pushes(timestamptz) to service_role;
revoke all on function hears_refund_alarm() from public, anon;
grant execute on function hears_refund_alarm() to authenticated;
revoke all on function my_refund_alarm(timestamptz) from public, anon;
grant execute on function my_refund_alarm(timestamptz) to authenticated;
revoke all on function pms.refund_alarm_summary() from public, anon, authenticated;

notify pgrst, 'reload schema';
