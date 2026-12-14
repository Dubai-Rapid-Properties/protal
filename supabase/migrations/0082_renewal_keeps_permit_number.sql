-- ============================================================================
-- D|R|P PMS - 0082 A DET renewal keeps the permit number
--
-- DET renews a holiday home permit under the same permit number, with new
-- dates. The unique index from 0005 allowed a number only once while active
-- or pending, so a renewal recorded before the old permit ran out was refused:
-- "That permit number is already recorded as active or pending."
--
-- Now a number may be recorded again for the same unit with a different
-- validity period. Still refused:
--   * the same number and the same expiry twice (the same permit, twice);
--   * a number already active or pending on another unit.
-- ============================================================================

drop index if exists hh_permits_number_idx;

create unique index hh_permits_number_period_idx
  on holiday_home_permits(permit_number, expires_on)
  where status in ('active','pending');

create or replace function pms.permit_number_one_unit()
returns trigger
language plpgsql
security definer
set search_path = public, pms
as $$
begin
  if new.status in ('active','pending') and exists (
    select 1 from holiday_home_permits o
     where o.permit_number = new.permit_number
       and o.unit_id <> new.unit_id
       and o.status in ('active','pending')
       and o.id <> new.id
  ) then
    raise exception 'Permit number % is already recorded on another unit', new.permit_number
      using errcode = '23505', constraint = 'hh_permits_number_other_unit';
  end if;
  return new;
end;
$$;

drop trigger if exists hh_permits_number_one_unit on holiday_home_permits;
create trigger hh_permits_number_one_unit
  before insert or update of permit_number, unit_id, status on holiday_home_permits
  for each row execute function pms.permit_number_one_unit();

notify pgrst, 'reload schema';
