-- ============================================================================
-- D|R|P PMS - 0085 Owner stays on the owner statement
--
-- An owner stay (an availability block with reason 'owner_stay', e.g. "Mato.
-- Owner's friend") earns no rent, so it is no booking line. The owner still
-- wants to see it on the statement, with its dates.
--
-- owner_statements.owner_stays keeps them: each owner stay on the
-- statement's units that falls in its period, cut to the period, with the
-- note it was recorded with. It is filled while the statement is a draft
-- (made, or made again by Edit), and kept as it is once the statement leaves
-- draft, like the rest of the statement.
--
-- The statement's occupancy already counts these nights as empty: nights
-- booked over every night of the period (0058).
-- ============================================================================

alter table owner_statements add column if not exists owner_stays jsonb not null default '[]'::jsonb;

create or replace function pms.statement_owner_stays(
  p_owner_id uuid, p_unit_id uuid, p_period_start date, p_period_end date
)
returns jsonb
language sql
stable
security definer
set search_path = public, pms
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'unit_id',    x.unit_id,
           'unit_label', x.unit_label,
           'note',       x.note,
           'start_date', x.start_date,
           'end_date',   x.end_date,
           'nights',     x.end_date - x.start_date
         ) order by x.start_date, x.unit_label), '[]'::jsonb)
    from (
      select ab.unit_id,
             coalesce(p.name || ' - ' || u.unit_number, u.unit_number) as unit_label,
             nullif(trim(ab.note), '') as note,
             greatest(ab.start_date, p_period_start) as start_date,
             -- end_date is the day the stay ends (no night that day).
             least(ab.end_date, p_period_end + 1) as end_date
        from availability_blocks ab
        join units u on u.id = ab.unit_id
        left join properties p on p.id = u.property_id
       where ab.reason = 'owner_stay'
         and ab.start_date <= p_period_end
         and ab.end_date > p_period_start
         and (p_unit_id is null or ab.unit_id = p_unit_id)
         and exists (select 1 from unit_ownerships uo
                      where uo.unit_id = ab.unit_id and uo.owner_id = p_owner_id
                        and (uo.end_date is null or uo.end_date >= p_period_start))
    ) x
   where x.end_date > x.start_date;
$$;

revoke all on function pms.statement_owner_stays(uuid, uuid, date, date) from public, anon, authenticated;

create or replace function pms.fill_statement_owner_stays()
returns trigger
language plpgsql
security definer
set search_path = public, pms
as $$
begin
  if new.status = 'draft' then
    new.owner_stays := pms.statement_owner_stays(new.owner_id, new.unit_id, new.period_start, new.period_end);
  end if;
  return new;
end;
$$;

drop trigger if exists owner_statements_owner_stays on owner_statements;
create trigger owner_statements_owner_stays
  before insert or update on owner_statements
  for each row execute function pms.fill_statement_owner_stays();

-- Drafts made before this pick theirs up now.
update owner_statements set owner_stays = owner_stays where status = 'draft';

notify pgrst, 'reload schema';
