-- ============================================================================
-- D|R|P PMS - 0087 A guest can be booked in before the DET permit is on file
--
-- Until now a confirmed, tentative or checked-in stay was refused when the
-- unit had no valid DET holiday home permit covering the check-in date (only
-- Airbnb / Booking.com stays from a feed or export got through, flagged).
-- The office books guests first and records the permit when it arrives, so
-- every stay is now recorded and flagged (imported_without_permit) instead.
-- The booking page, calendar sync page and notifications already show that
-- flag as "no valid DET permit".
--
-- When a permit is recorded or renewed, the unit's flagged stays that it
-- covers are cleared and stamped with its number.
--
-- Listing a unit on a channel (enforce_permit_before_listing) and the public
-- website's own booking (0029) still need a permit.
-- ============================================================================

create or replace function pms.enforce_permit_before_booking()
returns trigger
language plpgsql
as $$
begin
  if new.status in ('tentative','confirmed','checked_in') then
    if not pms.unit_has_valid_permit(new.unit_id, new.check_in) then
      new.imported_without_permit := true;
      return new;
    end if;
    new.imported_without_permit := false;
    if new.permit_number_at_booking is null then
      new.permit_number_at_booking := pms.unit_permit_number(new.unit_id);
    end if;
  end if;
  return new;
end;
$$;

-- A permit recorded later clears the flag on the stays it covers.
create or replace function pms.clear_flags_on_permit()
returns trigger
language plpgsql
security definer
set search_path = public, pms
as $$
begin
  if new.status = 'active' then
    update bookings b
       set imported_without_permit = false,
           permit_number_at_booking = coalesce(b.permit_number_at_booking, new.permit_number)
     where b.unit_id = new.unit_id
       and b.imported_without_permit
       and b.check_in between new.issued_on and new.expires_on;
  end if;
  return new;
end;
$$;

drop trigger if exists hh_permits_clear_booking_flags on holiday_home_permits;
create trigger hh_permits_clear_booking_flags
  after insert or update of status, issued_on, expires_on on holiday_home_permits
  for each row execute function pms.clear_flags_on_permit();
