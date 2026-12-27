-- KES MoMo collections settle converted to USD (balances hold USD/NGN only).
-- Record the settled amounts so share releases transfer in settlement currency.
alter table public.payment_transactions
  add column if not exists settlement_amount numeric(12,2),
  add column if not exists settlement_currency text,
  add column if not exists settlement_share_amount numeric(12,2);
