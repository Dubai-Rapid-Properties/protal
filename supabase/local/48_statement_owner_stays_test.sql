-- ============================================================================
-- D|R|P PMS - Owner stays on the owner statement (0085)
--
-- Runs after 02. Adds its own unit, owner and stays, and removes them.
--
-- Run with: psql -v ON_ERROR_STOP=1 -f supabase/local/48_statement_owner_stays_test.sql
-- ============================================================================

\set QUIET on
set client_min_messages = notice;

do $$
declare
  v_a uuid := (select id from units where unit_number = '2807');
  v_unit uuid;
  v_owner uuid;
  v_stmt uuid;
  s owner_statements%rowtype;
begin
  insert into units (property_id, unit_number, reference_code, kind, bedrooms, bathrooms,
                     size_sqft, furnishing, operating_mode, base_nightly_rate_aed, max_guests)
  select property_id, '2814', 'DRP-MG1-2814', 'apartment', 1, 1, 800, 'fully_furnished', 'short_term', 650, 3
    from units where id = v_a
  returning id into v_unit;
  insert into owners (full_name, email) values ('Owner I', 'owner.i@example.com') returning id into v_owner;
  insert into unit_ownerships (unit_id, owner_id, ownership_pct, start_date) values (v_unit, v_owner, 100, '2026-01-01');
  insert into holiday_home_permits (unit_id, permit_number, operator_name, det_classification,
                                    issued_on, expires_on, status)
  values (v_unit, 'DET-HH-2026-24814', 'D|R|P Holiday Homes', 'Deluxe', '2026-01-01', '2029-01-01', 'active');

  -- A guest 16 - 21 Aug, the owner's friend 21 - 30 Aug, a stay running past the period, and maintenance.
  insert into bookings (unit_id, channel, status, check_in, check_out, adults, payout_expected_aed)
  values (v_unit, 'direct', 'confirmed', '2027-08-16', '2027-08-21', 2, 1500);
  insert into availability_blocks (unit_id, start_date, end_date, reason, note) values
    (v_unit, '2027-08-21', '2027-08-30', 'owner_stay', 'Mato. Owner''s friend'),
    (v_unit, '2027-09-13', '2027-09-20', 'owner_stay', null),
    (v_unit, '2027-09-01', '2027-09-03', 'maintenance', 'Repaint');
  perform post_completed_bookings('2027-09-15');

  -- TEST 480 - the owner stays in the period are on the draft, cut to it; maintenance is not.
  v_stmt := generate_owner_statement(v_owner, '2027-08-16', '2027-09-15', 20, false);
  select * into s from owner_statements where id = v_stmt;
  if jsonb_array_length(s.owner_stays) <> 2
     or s.owner_stays->0->>'note' <> 'Mato. Owner''s friend'
     or (s.owner_stays->0->>'nights')::int <> 9
     or s.owner_stays->1->>'end_date' <> '2027-09-16'
     or (s.owner_stays->1->>'nights')::int <> 3 then
    raise exception 'TEST 480 FAILED: %', s.owner_stays;
  end if;
  raise notice 'TEST 480 PASS  owner stays are on the statement, cut to its period';

  -- TEST 481 - they are not rented nights; occupancy counts them as empty: 5 of 31 nights.
  if s.rented_nights <> 5 or s.occupancy_pct <> 16.1 then
    raise exception 'TEST 481 FAILED: nights=% occupancy=%', s.rented_nights, s.occupancy_pct;
  end if;
  raise notice 'TEST 481 PASS  owner stay nights are not rented and lower occupancy';

  -- TEST 482 - an owner stay recorded later is picked up when the draft is edited.
  insert into availability_blocks (unit_id, start_date, end_date, reason, note)
  values (v_unit, '2027-09-05', '2027-09-07', 'owner_stay', 'The owner');
  v_stmt := revise_owner_statement(v_stmt, '2027-08-16', '2027-09-15', 20, false);
  if jsonb_array_length((select owner_stays from owner_statements where id = v_stmt)) <> 3 then
    raise exception 'TEST 482 FAILED: %', (select owner_stays from owner_statements where id = v_stmt);
  end if;
  raise notice 'TEST 482 PASS  an edited draft picks up owner stays recorded since';

  -- TEST 483 - out of draft, the statement keeps what it showed.
  update owner_statements set status = 'void' where id = v_stmt;
  delete from availability_blocks where unit_id = v_unit and reason = 'owner_stay';
  update owner_statements set notes = 'touched' where id = v_stmt;
  if jsonb_array_length((select owner_stays from owner_statements where id = v_stmt)) <> 3 then
    raise exception 'TEST 483 FAILED: %', (select owner_stays from owner_statements where id = v_stmt);
  end if;
  raise notice 'TEST 483 PASS  a statement out of draft keeps its owner stays';

  delete from owner_statement_lines where statement_id in (select id from owner_statements where owner_id = v_owner);
  delete from owner_statements where owner_id = v_owner;
  delete from ledger_entries where owner_id = v_owner;
  delete from housekeeping_tasks where unit_id = v_unit;
  delete from availability_blocks where unit_id = v_unit;
  delete from bookings where unit_id = v_unit;
  delete from holiday_home_permits where unit_id = v_unit;
  delete from unit_ownerships where unit_id = v_unit;
  delete from units where id = v_unit;
  delete from owners where id = v_owner;
end $$;
