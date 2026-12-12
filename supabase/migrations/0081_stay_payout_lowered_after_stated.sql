-- ============================================================================
-- D|R|P PMS - 0081 A stay's payout lowered after part of it was stated
--
-- A stay over two statement periods is posted in parts (0059). A part that is
-- on a statement is frozen, and the last part is the payout less the parts
-- before it. When the payout is lowered after an earlier part was stated
-- (a price corrected, a refund), the last part comes out below 0, and the
-- ledger's "amount_aed >= 0" check stopped every statement for that owner
-- with: new row for relation "ledger_entries" violates check constraint
-- "ledger_entries_amount_aed_check".
--
-- That negative part is right: the owner was paid too much for the stay on
-- the earlier statement, and the next statement takes it back. As an income
-- line below 0 it lowers the statement's income, and the management fee on
-- it is below 0 too, so the fee charged on the overstated part is given back.
--
-- Only a stay's own income line (posted by post_completed_bookings) may be
-- below 0. Everything else keeps the check.
-- ============================================================================

alter table ledger_entries drop constraint if exists ledger_entries_amount_aed_check;
alter table ledger_entries add constraint ledger_entries_amount_aed_check
  check (amount_aed >= 0 or (coalesce(source_table, '') = 'bookings' and direction = 'income'));
