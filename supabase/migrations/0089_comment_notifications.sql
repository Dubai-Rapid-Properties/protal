-- ============================================================================
-- D|R|P PMS - 0089 Comments notify the team
--
-- A comment on a repair, a complaint or a guest incident is a portal
-- notification (the bell, and pushed to phones, 0051) for the other staff on
-- it: super admins, the assignee or reporter, staff assigned to the unit or
-- its property, and staff who commented on it before. The portal writes them
-- (src/lib/notify/comments.ts); this adds their kinds, and ties an incident's
-- to it so they go when the incident is deleted (as 0063 does for the rest).
-- ============================================================================

alter table notifications drop constraint if exists notifications_kind_check;
alter table notifications add constraint notifications_kind_check
  check (kind in ('booking_new', 'booking_changed', 'booking_cancelled',
                  'ticket_new', 'ticket_status', 'ticket_owner_contact', 'ticket_comment',
                  'incident_comment',
                  'refund_new', 'refund_settled',
                  'statement_review', 'statement_done'));

alter table notifications
  add column if not exists incident_id uuid references guest_incidents(id) on delete cascade;
create index if not exists notifications_incident_idx on notifications(incident_id) where incident_id is not null;
