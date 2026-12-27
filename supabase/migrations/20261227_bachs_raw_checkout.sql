-- bachs-checkout PATCHes raw_checkout after creating a session; the column
-- was referenced in code but missing from 20261225_bachs_payments.sql, so
-- the update silently failed (checkout still worked via reference matching).
alter table public.payment_transactions
  add column if not exists raw_checkout jsonb;
