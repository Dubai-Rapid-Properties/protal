-- ============================================================================
-- D|R|P PMS - Split a stay over several units (0084)
--
-- Runs after 02. Adds its own units and stay, and removes them.
--
-- Run with: psql -v ON_ERROR_STOP=1 -f supabase/local/47_split_stay_test.sql
-- ============================================================================

\set QUIET on
set client_min_messages = notice;

-- Splits as the super admin from 02, as staff do.
create or replace function pg_temp.split_as(booking uuid, parts jsonb) returns uuid[]
language plpgsql as $$
declare r uuid[];
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);
  r := split_booking(booking, parts);
  perform set_config('role', 'postgres', true);
  return r;
exception when others then
  perform set_config('role', 'postgres', true);
  raise;
end $$;

do $$
declare
  v_a uuid := (select id from units where unit_number = '2807');
  v_booked uuid; v_u1 uuid; v_u2 uuid; v_u3 uuid;
  v_b uuid;
  v_ids uuid[];
  v_failed boolean;
begin
  insert into units (property_id, unit_number, reference_code, kind, bedrooms, bathrooms, size_sqft, furnishing, operating_mode, base_nightly_rate_aed, max_guests)
  select property_id, '2820', 'DRP-MG1-2820', 'apartment', 1, 1, 700, 'fully_furnished', 'short_term', 600, 2 from units where id = v_a returning id into v_booked;
  insert into units (property_id, unit_number, reference_code, kind, bedrooms, bathrooms, size_sqft, furnishing, operating_mode, base_nightly_rate_aed, max_guests)
  select property_id, '2821', 'DRP-MG1-2821', 'apartment', 1, 1, 700, 'fully_furnished', 'short_term', 600, 2 from units where id = v_a returning id into v_u1;
  insert into units (property_id, unit_number, reference_code, kind, bedrooms, bathrooms, size_sqft, furnishing, operating_mode, base_nightly_rate_aed, max_guests)
  select property_id, '2822', 'DRP-MG1-2822', 'apartment', 1, 1, 700, 'fully_furnished', 'short_term', 600, 2 from units where id = v_a returning id into v_u2;
  insert into units (property_id, unit_number, reference_code, kind, bedrooms, bathrooms, size_sqft, furnishing, operating_mode, base_nightly_rate_aed, max_guests)
  select property_id, '2823', 'DRP-MG1-2823', 'apartment', 1, 1, 700, 'fully_furnished', 'short_term', 600, 2 from units where id = v_a returning id into v_u3;
  insert into holiday_home_permits (unit_id, permit_number, issued_on, expires_on, status)
  select u, 'P-' || u::text, '2027-01-01', '2029-01-01', 'active' from unnest(array[v_booked, v_u1, v_u2, v_u3]) u;

  -- Booked on the first unit's Airbnb calendar: 24 Dec - 7 Jan, 14 nights.
  insert into bookings (unit_id, channel, status, check_in, check_out, adults, ical_uid, external_booking_id,
                        accommodation_aed, channel_commission_aed, gross_total_aed, payout_expected_aed)
  values (v_booked, 'airbnb', 'confirmed', '2027-12-24', '2028-01-07', 1, 'uid-split-1', 'HMSPLIT01',
          5629.50, 177.33, 5629.50, 5452.17)
  returning id into v_b;

  -- TEST 470 - a gap between the parts is refused.
  begin
    perform pg_temp.split_as(v_b, jsonb_build_array(
      jsonb_build_object('unit_id', v_u1, 'check_in', '2027-12-24', 'check_out', '2027-12-28'),
      jsonb_build_object('unit_id', v_u2, 'check_in', '2027-12-29', 'check_out', '2028-01-07')));
    v_failed := false;
  exception when check_violation then
    v_failed := true;
  end;
  if not v_failed then raise exception 'TEST 470 FAILED: a gap was accepted'; end if;
  raise notice 'TEST 470 PASS  parts must run back to back';

  -- TEST 470b - a part on a unit booked in those nights names that booking (0088).
  declare v_other uuid; v_msg text;
  begin
    insert into bookings (unit_id, channel, status, check_in, check_out, adults)
    values (v_u2, 'direct', 'confirmed', '2027-12-30', '2028-01-02', 1) returning id into v_other;
    begin
      perform pg_temp.split_as(v_b, jsonb_build_array(
        jsonb_build_object('unit_id', v_u1, 'check_in', '2027-12-24', 'check_out', '2027-12-29'),
        jsonb_build_object('unit_id', v_u2, 'check_in', '2027-12-29', 'check_out', '2027-12-31'),
        jsonb_build_object('unit_id', v_u3, 'check_in', '2027-12-31', 'check_out', '2028-01-07')));
    exception when check_violation then
      get stacked diagnostics v_msg = message_text;
    end;
    if v_msg is null or v_msg not like 'Part 2: % 2822 is already booked from 30 Dec 2027 to 02 Jan 2028 (%'
       || (select booking_number from bookings where id = v_other) || ': confirmed%' then
      raise exception 'TEST 470b FAILED: %', v_msg;
    end if;
    delete from housekeeping_tasks where booking_id = v_other;
    delete from bookings where id = v_other;
    raise notice 'TEST 470b PASS  a clash names the part, unit, dates and booking: %', v_msg;
  end;

  -- TEST 471 - 24-29 Dec, 29-31 Dec, 31 Dec - 7 Jan on three units.
  v_ids := pg_temp.split_as(v_b, jsonb_build_array(
    jsonb_build_object('unit_id', v_u1, 'check_in', '2027-12-24', 'check_out', '2027-12-29'),
    jsonb_build_object('unit_id', v_u2, 'check_in', '2027-12-29', 'check_out', '2027-12-31'),
    jsonb_build_object('unit_id', v_u3, 'check_in', '2027-12-31', 'check_out', '2028-01-07')));
  if array_length(v_ids, 1) <> 3 or v_ids[1] <> v_b
     or (select count(*) from bookings where id = any (v_ids)
           and external_booking_id = 'HMSPLIT01' and status = 'confirmed') <> 3
     or (select unit_id from bookings where id = v_ids[1]) <> v_u1
     or (select check_out from bookings where id = v_ids[1]) <> '2027-12-29'
     or (select unit_id || ' ' || check_in || ' ' || check_out from bookings where id = v_ids[3])
          <> v_u3 || ' 2027-12-31 2028-01-07' then
    raise exception 'TEST 471 FAILED: %', (select json_agg(row_to_json(x)) from (
      select unit_id, check_in, check_out, status from bookings where id = any (v_ids)) x);
  end if;
  raise notice 'TEST 471 PASS  the stay is cut into its three parts, each on its unit';

  -- TEST 472 - the price is shared by nights (5, 2, 7) and adds up to the whole.
  if (select sum(payout_expected_aed) from bookings where id = any (v_ids)) <> 5452.17
     or (select sum(accommodation_aed) from bookings where id = any (v_ids)) <> 5629.50
     or (select sum(channel_commission_aed) from bookings where id = any (v_ids)) <> 177.33
     or (select payout_expected_aed from bookings where id = v_ids[1]) <> round(5452.17 * 5 / 14, 2)
     or (select payout_expected_aed from bookings where id = v_ids[2]) <> round(5452.17 * 2 / 14, 2) then
    raise exception 'TEST 472 FAILED: %', (select json_agg(payout_expected_aed) from bookings where id = any (v_ids));
  end if;
  raise notice 'TEST 472 PASS  the price is shared by the nights and adds up';

  -- TEST 473 - the booked unit's calendar skips the reservation; each unit holds its part.
  if not exists (select 1 from channel_stay_links where unit_id = v_booked and ical_uid = 'uid-split-1' and booking_id = v_b)
     or (select ical_uid from bookings where id = v_b) is not null
     or (select count(*) from availability_blocks where booking_id = any (v_ids) and reason = 'booking') <> 3
     or exists (select 1 from availability_blocks where unit_id = v_booked and booking_id = any (v_ids)) then
    raise exception 'TEST 473 FAILED';
  end if;
  raise notice 'TEST 473 PASS  the booked unit''s calendar skips it and each unit holds its part';

  delete from housekeeping_tasks where booking_id = any (v_ids);
  delete from channel_stay_links where unit_id = v_booked;
  delete from bookings where id = any (v_ids);
  delete from holiday_home_permits where unit_id in (v_booked, v_u1, v_u2, v_u3);
  delete from units where id in (v_booked, v_u1, v_u2, v_u3);
end $$;
