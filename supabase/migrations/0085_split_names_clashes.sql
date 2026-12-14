-- ============================================================================
-- D|R|P PMS - 0085 A split stay names the bookings in its way
--
-- split_booking (0084) stopped at the database's no-double-booking rule with
-- "These dates overlap another booking for this unit", without saying which
-- unit or stay. It now checks every part first and names each stay in the
-- way: "Already booked: Zumurud 1201 is booked 22 Dec - 27 Dec 2026 by
-- DRP-BKG-2026-0123 (Guest, Airbnb)". Same function as 0084 otherwise.
-- ============================================================================

create or replace function split_booking(p_booking_id uuid, p_parts jsonb)
returns uuid[]
language plpgsql
security definer
set search_path = public, pms
as $$
declare
  b        bookings%rowtype;
  v_count  integer;
  v_part   jsonb;
  v_unit   uuid;
  v_in     date;
  v_out    date;
  v_prev   date;
  v_prev_unit uuid;
  v_units  uuid[] := '{}';
  v_ins    date[] := '{}';
  v_outs   date[] := '{}';
  v_ids    uuid[] := '{}';
  v_id     uuid;
  v_share  numeric;
  v_hold   record;
  v_from   text;
  v_plan   text := '';
  v_note   text;
  v_periods jsonb;
  v_clash  record;
  v_clashes text := '';
  -- Amounts given out so far, so the last part takes the rounding.
  s_acc numeric := 0; s_cln numeric := 0; s_ext numeric := 0; s_tdh numeric := 0;
  s_com numeric := 0; s_grs numeric := 0; s_pay numeric := 0;
  a_acc numeric; a_cln numeric; a_ext numeric; a_tdh numeric;
  a_com numeric; a_grs numeric; a_pay numeric;
  i integer;
begin
  select * into b from bookings where id = p_booking_id for update;
  if not found then
    raise exception 'Booking not found' using errcode = 'no_data_found';
  end if;
  if b.status not in ('inquiry','tentative','confirmed','checked_in') then
    raise exception 'Only an upcoming or current stay can be split' using errcode = 'check_violation';
  end if;
  if not pms.can_write_unit(b.unit_id) then
    raise exception 'You do not have access to this unit' using errcode = 'insufficient_privilege';
  end if;
  if jsonb_typeof(p_parts) <> 'array' or jsonb_array_length(p_parts) < 2 then
    raise exception 'A split needs at least two parts' using errcode = 'check_violation';
  end if;
  v_count := jsonb_array_length(p_parts);

  -- The parts: back to back, from check-in to check-out, each on a unit.
  v_prev := b.check_in;
  for v_part in select * from jsonb_array_elements(p_parts) loop
    v_unit := (v_part->>'unit_id')::uuid;
    v_in   := (v_part->>'check_in')::date;
    v_out  := (v_part->>'check_out')::date;
    if v_unit is null or v_in is null or v_out is null then
      raise exception 'Each part needs a unit and its dates' using errcode = 'check_violation';
    end if;
    if v_in <> v_prev then
      raise exception 'Each part must start on the day the one before ends (% expected, % given)',
        to_char(v_prev, 'DD Mon YYYY'), to_char(v_in, 'DD Mon YYYY') using errcode = 'check_violation';
    end if;
    if v_out <= v_in then
      raise exception 'Each part needs at least one night' using errcode = 'check_violation';
    end if;
    if v_unit = v_prev_unit then
      raise exception 'Two parts in a row are on the same unit: make them one part' using errcode = 'check_violation';
    end if;
    if not exists (select 1 from units where id = v_unit) then
      raise exception 'Unit not found' using errcode = 'no_data_found';
    end if;
    if not pms.can_write_unit(v_unit) then
      raise exception 'You do not have access to every unit' using errcode = 'insufficient_privilege';
    end if;
    select reason, start_date, end_date into v_hold
      from availability_blocks
     where unit_id = v_unit
       and reason not in ('booking','channel_sync')
       and daterange(start_date, end_date, '[)') && daterange(v_in, v_out, '[)')
     order by start_date
     limit 1;
    if found then
      raise exception 'The unit is blocked from % to % (%)', v_hold.start_date, v_hold.end_date,
        replace(v_hold.reason::text, '_', ' ') using errcode = 'check_violation';
    end if;
    -- Another stay on this unit in these nights: named, so staff know which.
    for v_clash in
      select n.booking_number, n.check_in, n.check_out, n.channel,
             coalesce(g.full_name, 'no guest name') as guest,
             (select p.name || ' ' || u.unit_number from units u
                join properties p on p.id = u.property_id where u.id = n.unit_id) as unit
        from bookings n
        left join guests g on g.id = n.guest_id
       where n.unit_id = v_unit
         and n.id <> b.id
         and n.status in ('tentative','confirmed','checked_in')
         and daterange(n.check_in, n.check_out, '[)') && daterange(v_in, v_out, '[)')
       order by n.check_in
    loop
      v_clashes := v_clashes || format('%s%s is booked %s - %s by %s (%s, %s)',
        case when v_clashes = '' then '' else '; ' end,
        v_clash.unit, to_char(v_clash.check_in, 'DD Mon'), to_char(v_clash.check_out, 'DD Mon YYYY'),
        v_clash.booking_number, v_clash.guest,
        case v_clash.channel when 'airbnb' then 'Airbnb' when 'booking_com' then 'Booking.com'
                             else initcap(replace(v_clash.channel::text, '_', ' ')) end);
    end loop;
    v_units := v_units || v_unit;
    v_ins   := v_ins || v_in;
    v_outs  := v_outs || v_out;
    v_plan  := v_plan || format('%s%s - %s %s', case when v_plan = '' then '' else '; ' end,
                                to_char(v_in, 'DD Mon'), to_char(v_out, 'DD Mon'),
                                (select p.name || ' ' || u.unit_number from units u
                                   join properties p on p.id = u.property_id where u.id = v_unit));
    v_prev := v_out;
    v_prev_unit := v_unit;
  end loop;
  if v_clashes <> '' then
    raise exception 'Already booked: %. Move or shorten that stay, or choose another unit.', v_clashes
      using errcode = 'check_violation';
  end if;
  if v_prev <> b.check_out then
    raise exception 'The last part must end on the check-out day (%)', to_char(b.check_out, 'DD Mon YYYY')
      using errcode = 'check_violation';
  end if;

  select p.name || ' ' || u.unit_number into v_from
    from units u join properties p on p.id = u.property_id where u.id = b.unit_id;
  v_note := format('Split on %s from %s, %s - %s: %s.',
                   to_char((now() at time zone 'Asia/Dubai')::date, 'DD Mon YYYY'), v_from,
                   to_char(b.check_in, 'DD Mon'), to_char(b.check_out, 'DD Mon YYYY'), v_plan);
  if b.ical_uid is not null then
    v_note := v_note || format(
      ' The %s reservation%s stays on %s''s listing; that calendar''s sync no longer changes these bookings.',
      case b.channel when 'airbnb' then 'Airbnb' when 'booking_com' then 'Booking.com'
                     else initcap(replace(b.channel::text, '_', ' ')) end,
      coalesce(' ' || b.external_booking_id, ''), v_from);
    -- The reservation on the booked unit's calendar is this stay: its sync skips it.
    insert into channel_stay_links (unit_id, channel, ical_uid, code, start_date, end_date, booking_id)
    values (b.unit_id, b.channel, b.ical_uid, b.external_booking_id, b.check_in, b.check_out, b.id)
    on conflict (unit_id, channel, ical_uid) do update
      set booking_id = excluded.booking_id, code = excluded.code,
          start_date = excluded.start_date, end_date = excluded.end_date,
          linked_by = auth.uid(), linked_at = now();
  end if;

  for i in 1 .. v_count loop
    v_share := coalesce(pms.stay_share(b.rate_periods, b.accommodation_aed, b.check_in, b.check_out,
                                       v_ins[i], v_outs[i]), 0);
    if i < v_count then
      a_acc := round(coalesce(b.accommodation_aed, 0) * v_share, 2);
      a_cln := round(coalesce(b.cleaning_fee_aed, 0) * v_share, 2);
      a_ext := round(coalesce(b.extra_fees_aed, 0) * v_share, 2);
      a_tdh := round(coalesce(b.tourism_dirham_aed, 0) * v_share, 2);
      a_com := round(coalesce(b.channel_commission_aed, 0) * v_share, 2);
      a_grs := round(coalesce(b.gross_total_aed, 0) * v_share, 2);
      a_pay := round(b.payout_expected_aed * v_share, 2);
    else
      a_acc := coalesce(b.accommodation_aed, 0) - s_acc;
      a_cln := coalesce(b.cleaning_fee_aed, 0) - s_cln;
      a_ext := coalesce(b.extra_fees_aed, 0) - s_ext;
      a_tdh := coalesce(b.tourism_dirham_aed, 0) - s_tdh;
      a_com := coalesce(b.channel_commission_aed, 0) - s_com;
      a_grs := coalesce(b.gross_total_aed, 0) - s_grs;
      a_pay := b.payout_expected_aed - s_pay;
    end if;
    s_acc := s_acc + a_acc; s_cln := s_cln + a_cln; s_ext := s_ext + a_ext; s_tdh := s_tdh + a_tdh;
    s_com := s_com + a_com; s_grs := s_grs + a_grs; s_pay := s_pay + coalesce(a_pay, 0);

    -- The rates by date that fall in this part, cut to its nights.
    select jsonb_agg(jsonb_build_object(
             'from', greatest((r->>'from')::date, v_ins[i]),
             'to',   least((r->>'to')::date, v_outs[i] - 1),
             'rate', (r->>'rate')::numeric) order by (r->>'from')::date)
      into v_periods
      from jsonb_array_elements(coalesce(b.rate_periods, '[]'::jsonb)) r
     where (r->>'from')::date <= v_outs[i] - 1 and (r->>'to')::date >= v_ins[i];

    if i = 1 then
      update bookings
         set unit_id = v_units[1],
             check_out = v_outs[1],
             check_out_time = null,
             ical_uid = null,
             accommodation_aed = a_acc, cleaning_fee_aed = a_cln, extra_fees_aed = a_ext,
             tourism_dirham_aed = a_tdh, channel_commission_aed = a_com, gross_total_aed = a_grs,
             payout_expected_aed = a_pay,
             rate_periods = v_periods,
             internal_notes = nullif(concat_ws(E'\n', nullif(internal_notes, ''),
                                     v_note || format(' Part 1 of %s.', v_count)), '')
       where id = b.id;
      v_ids := v_ids || b.id;
    else
      insert into bookings (
        unit_id, guest_id, channel, external_booking_id, status, check_in, check_out,
        check_out_time, adults, children, infants, guest_count_known, nightly_rate_aed,
        accommodation_aed, cleaning_fee_aed, extra_fees_aed, tourism_dirham_aed,
        channel_commission_aed, gross_total_aed, payout_expected_aed, quoted_currency,
        fx_rate_to_aed, guest_message, internal_notes, created_by, rate_periods,
        moved_from_unit_id, imported_without_permit
      ) values (
        v_units[i], b.guest_id, b.channel, b.external_booking_id,
        case when b.status = 'checked_in' then 'confirmed' else b.status end,
        v_ins[i], v_outs[i],
        case when i = v_count then b.check_out_time end,
        b.adults, b.children, b.infants, b.guest_count_known, b.nightly_rate_aed,
        a_acc, a_cln, a_ext, a_tdh, a_com, a_grs, a_pay, b.quoted_currency,
        b.fx_rate_to_aed, b.guest_message,
        v_note || format(' Part %s of %s; part 1 is %s.', i, v_count, b.booking_number),
        auth.uid(), v_periods,
        b.moved_from_unit_id, b.imported_without_permit
      )
      returning id into v_id;
      v_ids := v_ids || v_id;
    end if;
  end loop;

  -- The first part's turnover clean, if not started, goes with it.
  update housekeeping_tasks
     set unit_id = v_units[1]
   where booking_id = b.id and status in ('pending','assigned');

  -- Every unfinished turnover on the units involved points at the next arrival on its own unit.
  update housekeeping_tasks t
     set next_booking_id = (
           select n.id from bookings n
            where n.unit_id = t.unit_id
              and n.check_in >= s.check_out
              and n.status in ('tentative','confirmed','checked_in')
              and n.id <> s.id
            order by n.check_in
            limit 1)
    from bookings s
   where s.id = t.booking_id
     and t.kind = 'turnover'
     and t.status in ('pending','assigned')
     and t.unit_id = any (v_units || b.unit_id);

  return v_ids;
end;
$$;

grant execute on function split_booking(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';
