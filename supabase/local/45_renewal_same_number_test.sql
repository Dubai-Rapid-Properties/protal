-- ============================================================================
-- D|R|P PMS - A DET renewal keeps the permit number (0082)
--
-- Runs after 02. Adds its own units and permits, relative to today, and
-- removes them.
--
-- Run with: psql -v ON_ERROR_STOP=1 -f supabase/local/45_renewal_same_number_test.sql
-- ============================================================================

\set QUIET on
set client_min_messages = notice;

do $$
declare
  v_a uuid := (select id from units where unit_number = '2807');
  v_unit uuid;
  v_other uuid;
  v_old uuid;
begin
  insert into units (property_id, unit_number, reference_code, kind, bedrooms, bathrooms, size_sqft,
                     furnishing, operating_mode, base_nightly_rate_aed, max_guests)
  select property_id, '2815', 'DRP-MG1-2815', 'apartment', 1, 1, 700, 'fully_furnished', 'short_term', 600, 2
    from units where id = v_a
  returning id into v_unit;
  insert into units (property_id, unit_number, reference_code, kind, bedrooms, bathrooms, size_sqft,
                     furnishing, operating_mode, base_nightly_rate_aed, max_guests)
  select property_id, '2816', 'DRP-MG1-2816', 'apartment', 1, 1, 700, 'fully_furnished', 'short_term', 600, 2
    from units where id = v_a
  returning id into v_other;

  insert into holiday_home_permits (unit_id, permit_number, det_classification, issued_on, expires_on, status)
  values (v_unit, 'SAME-2815', 'Standard', current_date - 353, current_date + 12, 'active')
  returning id into v_old;

  -- TEST 450 - the renewal under the same number is recorded, and the old one stops being flagged.
  insert into holiday_home_permits (unit_id, permit_number, det_classification, issued_on, expires_on, status)
  values (v_unit, 'SAME-2815', 'Standard', current_date + 12, current_date + 377, 'active');
  if exists (select 1 from v_compliance_calendar where entity_id = v_old) then
    raise exception 'TEST 450 FAILED: the renewed permit is still flagged';
  end if;
  if pms.unit_permit_number(v_unit) <> 'SAME-2815' then
    raise exception 'TEST 450 FAILED: the unit lost its permit number';
  end if;
  raise notice 'TEST 450 PASS  a renewal keeps the permit number';

  -- TEST 451 - the same permit (number and expiry) twice is refused.
  begin
    insert into holiday_home_permits (unit_id, permit_number, issued_on, expires_on, status)
    values (v_unit, 'SAME-2815', current_date + 12, current_date + 377, 'active');
    raise exception 'TEST 451 FAILED: the same permit was recorded twice';
  exception when unique_violation then
    raise notice 'TEST 451 PASS  the same permit twice is refused';
  end;

  -- TEST 452 - the number on another unit is refused.
  begin
    insert into holiday_home_permits (unit_id, permit_number, issued_on, expires_on, status)
    values (v_other, 'SAME-2815', current_date, current_date + 300, 'active');
    raise exception 'TEST 452 FAILED: a number was recorded on two units';
  exception when unique_violation then
    raise notice 'TEST 452 PASS  a number on another unit is refused';
  end;

  delete from holiday_home_permits where unit_id in (v_unit, v_other);
  delete from units where id in (v_unit, v_other);
end $$;
