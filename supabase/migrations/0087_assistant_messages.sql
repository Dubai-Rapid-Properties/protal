-- ============================================================================
-- D|R|P PMS - 0087 Ask Claude: what was asked, proposed and confirmed
--
-- Staff describe a booking, a date change, a cancellation, a ticket, a refund
-- claim or an incident in a message; Claude proposes, staff confirm, and the
-- usual server action saves it (with its own audit trail). This keeps the
-- message beside it: who wrote what, what Claude proposed, and what each
-- Confirm did. Everyone sees their own; super admins see all.
-- ============================================================================

create table if not exists assistant_messages (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references profiles(id) on delete cascade,
  message     text not null check (length(message) between 1 and 4000),
  reply       text,
  proposals   jsonb not null default '[]'::jsonb,
  -- One entry per Confirm: {kind, ok, result, at}.
  outcomes    jsonb not null default '[]'::jsonb,
  created_at  timestamptz not null default now()
);

create index if not exists assistant_messages_user_idx on assistant_messages (user_id, created_at desc);

comment on table assistant_messages is
  'Ask Claude (0087): a staff message, what Claude proposed, and what was confirmed.';

alter table assistant_messages enable row level security;

drop policy if exists assistant_messages_read on assistant_messages;
create policy assistant_messages_read on assistant_messages
  for select to authenticated
  using (user_id = auth.uid() or pms.is_admin());

drop policy if exists assistant_messages_add on assistant_messages;
create policy assistant_messages_add on assistant_messages
  for insert to authenticated
  with check (pms.is_staff() and user_id = auth.uid());

-- Only to record what a Confirm did, on one's own message.
drop policy if exists assistant_messages_outcome on assistant_messages;
create policy assistant_messages_outcome on assistant_messages
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

notify pgrst, 'reload schema';
