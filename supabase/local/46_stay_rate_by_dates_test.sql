-- ============================================================================
-- D|R|P PMS - A stay's nightly rate by dates (0083)
--
-- Runs after 02. Adds its own unit and stay, and removes them.
--
-- Run with: psql -v ON_ERROR_STOP=1 -f supabase/local/46_stay_rate_by_dates_test.sql
-- ============================================================================

\set QUIET on
set client_min_messages = notice;

do $$
declare
  v_a uuid := (select id from units where unit_number = '2807');
  v_unit uuid;
  v_b uuid;
  v_part numeric;
  v_sum numeric;
begin
  insert into units (property_id, unit_number, reference_code, kind, bedrooms, bathrooms,
                     size_sqft, furnishing, operating_mode, base_nightly_rate_aed, max_guests)
  select property_id, '2817', 'DRP-MG1-2817', 'apartment', 1, 1, 800, 'fully_furnished', 'short_term', 650, 3
    from units where id = v_a
  returning id into v_unit;
  insert into holiday_home_permits (unit_id, permit_number, issued_on, expires_on, status)
  values (v_unit, 'DET-HH-2027-2817', '2027-01-01', '2029-01-01', 'active');

  -- 4 May - 23 Dec: 233 nights, AED 31,832.
  insert into bookings (unit_id, channel, status, check_in, check_out, adults, accommodation_aed, gross_total_aed, payout_expected_aed)
  values (v_unit, 'direct', 'confirmed', '2027-05-04', '2027-12-23', 1, 31832, 31832, 31832) returning id into v_b;

  -- TEST 460 - no rates by date: each part is its share of the nights, as before.
  perform post_completed_bookings('2027-12-31');
  select amount_aed into v_part from ledger_entries where source_id = v_b and entry_date = '2027-12-15';
  if v_part <> round(31832::numeric * 30 / 233, 2) then
    raise exception 'TEST 460 FAILED: 16 Nov - 15 Dec part is %', v_part;
  end if;
  raise notice 'TEST 460 PASS  without rates by date a part is its share of the nights';

  -- TEST 461 - 16 Nov - 3 Dec at 216.67 and 4 - 15 Dec at 322.58: that part is exactly their sum,
  -- and the parts still add up to the payout.
  update bookings set rate_periods = '[{"from":"2027-11-16","to":"2027-12-03","rate":216.67},
                                       {"from":"2027-12-04","to":"2027-12-15","rate":322.58}]'
   where id = v_b;
  perform post_completed_bookings('2027-12-31');
  select amount_aed into v_part from ledger_entries where source_id = v_b and entry_date = '2027-12-15';
  select sum(amount_aed) into v_sum from ledger_entries where source_id = v_b;
  if v_part <> 7771.02 or v_sum <> 31832 then
    raise exception 'TEST 461 FAILED: part %, total %', v_part, v_sum;
  end if;
  raise notice 'TEST 461 PASS  a part with rates by date is worth those rates';

  delete from ledger_entries where source_id = v_b;
  delete from bookings where id = v_b;
  delete from holiday_home_permits where unit_id = v_unit;
  delete from units where id = v_unit;
end $$;
