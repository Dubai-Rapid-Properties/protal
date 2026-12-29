-- ============================================================================
-- D|R|P PMS - 0088 Airbnb guest counts from Airbnb's reservation emails
--
-- The calendar feed gives an Airbnb stay its dates and confirmation code but
-- never how many guests come. Airbnb's reservation email to the host has the
-- count; forwarded to the portal (src/app/api/cron/airbnb-email), it is kept
-- here by confirmation code and written to the stay. The email usually
-- arrives before the next feed sync brings the stay in, so a new stay (or one
-- that gets its code) takes a waiting count as it is saved.
-- ============================================================================

create table if not exists airbnb_guest_counts (
  code         text primary key check (code ~ '^HM[A-Z0-9]{8}$'),
  adults       smallint not null check (adults between 1 and 30),
  children     smallint not null default 0 check (children between 0 and 30),
  infants      smallint not null default 0 check (infants between 0 and 10),
  -- The email's subject, to see which email gave the count.
  subject      text,
  received_at  timestamptz not null default now(),
  -- When a stay took it; null while no stay has this code yet.
  applied_at   timestamptz
);

comment on table airbnb_guest_counts is
  'Guest counts from Airbnb reservation emails, by confirmation code (0088).';

alter table airbnb_guest_counts enable row level security;

-- Staff may look; only the email endpoint (service role) writes.
drop policy if exists airbnb_guest_counts_staff_read on airbnb_guest_counts;
create policy airbnb_guest_counts_staff_read on airbnb_guest_counts
  for select to authenticated
  using (pms.is_staff());

revoke insert, update, delete on airbnb_guest_counts from authenticated;

-- A stay saved with a code that has a waiting count takes it, unless its
-- count is already known (entered by staff, or taken before).
create or replace function pms.take_airbnb_guest_count()
returns trigger
language plpgsql
security definer
set search_path = public, pms
as $$
declare
  v airbnb_guest_counts%rowtype;
begin
  if new.channel = 'airbnb' and new.external_booking_id is not null and not new.guest_count_known then
    select * into v from airbnb_guest_counts where code = new.external_booking_id;
    if found then
      new.adults := v.adults;
      new.children := v.children;
      new.infants := v.infants;
      new.guest_count_known := true;
      update airbnb_guest_counts set applied_at = now() where code = v.code and applied_at is null;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists bookings_take_airbnb_guest_count on bookings;
create trigger bookings_take_airbnb_guest_count
  before insert or update of external_booking_id on bookings
  for each row execute function pms.take_airbnb_guest_count();

notify pgrst, 'reload schema';
