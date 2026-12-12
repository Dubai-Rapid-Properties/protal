-- ============================================================================
-- D|R|P PMS - A stay's payout lowered after part of it was stated (0081)
--
-- Runs after 02. Adds its own unit, owner and stay, and removes them.
--
-- Run with: psql -v ON_ERROR_STOP=1 -f supabase/local/44_payout_lowered_after_stated_test.sql
-- ============================================================================

\set QUIET on
set client_min_messages = notice;

do $$
declare
  v_a uuid := (select id from units where unit_number = '2807');
  v_inc uuid := (select id from gl_categories where code = 'INC-BOOKING');
  v_exp uuid := (select id from gl_categories where code = 'EXP-OTHER');
  v_unit uuid;
  v_owner uuid;
  v_b uuid;
  v_first uuid;
  v_second uuid;
  s owner_statements%rowtype;
  l owner_statement_lines%rowtype;
  v_failed boolean;
begin
  insert into units (property_id, unit_number, reference_code, kind, bedrooms, bathrooms,
                     size_sqft, furnishing, operating_mode, base_nightly_rate_aed, max_guests)
  select property_id, '2813', 'DRP-MG1-2813', 'apartment', 1, 1, 800, 'fully_furnished', 'short_term', 650, 3
    from units where id = v_a
  returning id into v_unit;
  insert into owners (full_name, email) values ('Owner H', 'owner.h@example.com') returning id into v_owner;
  insert into unit_ownerships (unit_id, owner_id, ownership_pct, start_date) values (v_unit, v_owner, 100, '2026-01-01');
  insert into holiday_home_permits (unit_id, permit_number, operator_name, det_classification,
                                    issued_on, expires_on, status)
  values (v_unit, 'DET-HH-2026-24813', 'D|R|P Holiday Homes', 'Deluxe', '2026-01-01', '2029-01-01', 'active');

  -- 12 - 20 Aug: 4 nights in the first half of the month, 4 in the second.
  insert into bookings (unit_id, channel, status, check_in, check_out, adults, payout_expected_aed)
  values (v_unit, 'direct', 'confirmed', '2027-08-12', '2027-08-20', 2, 8000) returning id into v_b;
  perform post_completed_bookings('2027-08-15');
  v_first := generate_owner_statement(v_owner, '2027-08-01', '2027-08-15', 20, false);
  if (select gross_income_aed from owner_statements where id = v_first) <> 4000 then
    raise exception 'TEST 440 SETUP FAILED: %', (select row_to_json(x) from owner_statements x where id = v_first);
  end if;

  -- TEST 440 - the payout is lowered after the first half was stated: the
  -- second half is the 1,000 overpaid, taken back, with its fee given back.
  update bookings set payout_expected_aed = 3000 where id = v_b;
  perform post_completed_bookings('2027-08-31');
  v_second := generate_owner_statement(v_owner, '2027-08-16', '2027-08-31', 20, false);
  select * into s from owner_statements where id = v_second;
  select * into l from owner_statement_lines where statement_id = v_second and booking_id = v_b;
  if l.amount_aed <> -1000 or l.mgmt_fee_aed <> -200
     or s.gross_income_aed <> -1000 or s.management_fee_aed <> -200 or s.net_payout_aed <> -800 then
    raise exception 'TEST 440 FAILED: % / %', row_to_json(s), row_to_json(l);
  end if;
  raise notice 'TEST 440 PASS  a payout lowered after part was stated is taken back on the next statement';

  -- TEST 441 - the payout put back up before that statement is sent: the line follows.
  delete from owner_statement_lines where statement_id = v_second;
  update ledger_entries set statement_id = null where statement_id = v_second;
  delete from owner_statements where id = v_second;
  update bookings set payout_expected_aed = 9000 where id = v_b;
  perform post_completed_bookings('2027-08-31');
  if (select amount_aed from ledger_entries where source_id = v_b and entry_date = '2027-08-20') <> 5000 then
    raise exception 'TEST 441 FAILED: %',
      (select row_to_json(le) from ledger_entries le where source_id = v_b and entry_date = '2027-08-20');
  end if;
  raise notice 'TEST 441 PASS  the second half follows the payout back up';

  -- TEST 442 - any other ledger line still may not be below 0.
  begin
    insert into ledger_entries (entry_date, unit_id, owner_id, category_id, direction, description, amount_aed)
    values ('2027-08-20', v_unit, v_owner, v_exp, 'expense', 'Negative expense', -10);
    v_failed := false;
  exception when check_violation then
    v_failed := true;
  end;
  begin
    insert into ledger_entries (entry_date, unit_id, owner_id, category_id, direction, description, amount_aed)
    values ('2027-08-20', v_unit, v_owner, v_inc, 'income', 'Negative income by hand', -10);
    v_failed := v_failed and false;
  exception when check_violation then
    null;
  end;
  if not v_failed then
    raise exception 'TEST 442 FAILED: a negative line that is not a stay''s was taken';
  end if;
  raise notice 'TEST 442 PASS  other ledger lines below 0 are still refused';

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
